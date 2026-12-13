#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use anyhow::{Context, Result};
use chrono::{Local, Utc};
use fs2::statvfs;
use librqbit::{
    api::TorrentIdOrHash, limits::LimitsConfig, AddTorrent, AddTorrentOptions, Api, ManagedTorrent,
    Session, SessionOptions, SessionPersistenceConfig, TorrentStatsState,
};
use parking_lot::RwLock;
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    fs,
    num::NonZeroU32,
    path::{Path, PathBuf},
    sync::Arc,
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager, State};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_notification::NotificationExt;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Settings {
    download_path: String,
    download_limit: u32,
    upload_limit: u32,
    port: u16,
    dht: bool,
    upnp: bool,
    auto_start: bool,
    notifications: bool,
    language: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            download_path: String::new(),
            download_limit: 0,
            upload_limit: 0,
            port: 51413,
            dht: true,
            upnp: true,
            auto_start: true,
            notifications: true,
            language: "en".into(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TorrentFile {
    name: String,
    size: u64,
    progress: f64,
    included: bool,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Peer {
    address: String,
    client: String,
    down: f64,
    up: f64,
    progress: f64,
    country: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Tracker {
    url: String,
    status: String,
    peers: usize,
    seeds: usize,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Torrent {
    id: String,
    name: String,
    category: String,
    size: u64,
    downloaded: u64,
    down: f64,
    up: f64,
    eta: Option<u64>,
    status: String,
    added: String,
    hash: String,
    save_path: String,
    files: Vec<TorrentFile>,
    peers: Vec<Peer>,
    trackers: Vec<Tracker>,
    ratio: f64,
    uploaded: u64,
    piece_count: usize,
    seeds: usize,
    leeches: usize,
    error: Option<String>,
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Snapshot {
    torrents: Vec<Torrent>,
    download: f64,
    upload: f64,
    dht_nodes: usize,
    downloaded_today: u64,
    port: u16,
    connected: bool,
    disk_free: u64,
    disk_total: u64,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TorrentInput {
    source: String,
    destination: String,
    paused: bool,
    bytes: Option<Vec<u8>>,
}

#[derive(Default, Serialize, Deserialize)]
struct LibraryMeta {
    added: HashMap<usize, String>,
    paths: HashMap<usize, String>,
    trackers: HashMap<usize, Vec<String>>,
}
#[derive(Default, Serialize, Deserialize)]
struct DailyDisk {
    date: String,
    bytes: u64,
}
struct Daily {
    date: String,
    bytes: u64,
    last_session: u64,
    persisted: Instant,
}
struct AppState {
    session: Arc<Session>,
    settings: RwLock<Settings>,
    meta: RwLock<LibraryMeta>,
    daily: RwLock<Daily>,
    config: PathBuf,
}

fn atomic_json(path: &Path, value: &impl Serialize) -> Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, serde_json::to_vec_pretty(value)?)?;
    fs::rename(tmp, path)?;
    Ok(())
}
fn read_json<T: for<'de> Deserialize<'de>>(path: &Path) -> Option<T> {
    fs::read(path)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
}
fn resolve_path(path: &str) -> PathBuf {
    if let Some(rest) = path.strip_prefix("~/").or_else(|| path.strip_prefix("~\\")) {
        if let Some(home) = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")) {
            return PathBuf::from(home).join(rest);
        }
    }
    PathBuf::from(path)
}
fn category(name: &str) -> &'static str {
    let name = name.to_ascii_lowercase();
    if [".mkv", ".mp4", ".avi", ".mov", ".webm"]
        .iter()
        .any(|ext| name.ends_with(ext))
    {
        "Movies"
    } else if [".mp3", ".flac", ".wav", ".aac", ".ogg"]
        .iter()
        .any(|ext| name.ends_with(ext))
    {
        "Music"
    } else if [
        ".iso",
        ".msi",
        ".exe",
        ".zip",
        ".dmg",
        ".deb",
        ".rpm",
        ".tar",
        ".gz",
        ".appimage",
    ]
    .iter()
    .any(|ext| name.ends_with(ext))
    {
        "Software"
    } else {
        "Other"
    }
}
fn limits(settings: &Settings) -> LimitsConfig {
    LimitsConfig {
        download_bps: NonZeroU32::new(settings.download_limit.saturating_mul(1024 * 1024)),
        upload_bps: NonZeroU32::new(settings.upload_limit.saturating_mul(1024 * 1024)),
    }
}
fn save_meta(state: &AppState) -> Result<()> {
    atomic_json(&state.config.join("library.json"), &*state.meta.read())
}
fn save_daily(state: &AppState) {
    let mut daily = state.daily.write();
    let _ = atomic_json(
        &state.config.join("daily.json"),
        &DailyDisk {
            date: daily.date.clone(),
            bytes: daily.bytes,
        },
    );
    daily.persisted = Instant::now();
}

fn torrent_view(state: &AppState, id: usize, handle: &Arc<ManagedTorrent>) -> Torrent {
    let stats = handle.stats();
    let down = stats
        .live
        .as_ref()
        .map(|l| l.download_speed.mbps * 1024.0 * 1024.0)
        .unwrap_or(0.0);
    let up = stats
        .live
        .as_ref()
        .map(|l| l.upload_speed.mbps * 1024.0 * 1024.0)
        .unwrap_or(0.0);
    let eta = if down > 0.0 && stats.total_bytes > stats.progress_bytes {
        Some(((stats.total_bytes - stats.progress_bytes) as f64 / down).ceil() as u64)
    } else {
        None
    };
    let status = match stats.state {
        TorrentStatsState::Error => "error",
        TorrentStatsState::Paused => "paused",
        TorrentStatsState::Initializing => "checking",
        TorrentStatsState::Live if stats.finished => "seeding",
        TorrentStatsState::Live => "downloading",
    };
    let name = handle
        .name()
        .unwrap_or_else(|| format!("Magnet {}", &handle.info_hash().as_string()[..8]));
    let only = handle.only_files();
    let files = handle
        .with_metadata(|m| {
            m.file_infos
                .iter()
                .enumerate()
                .map(|(index, file)| {
                    let done = stats.file_progress.get(index).copied().unwrap_or(0);
                    TorrentFile {
                        name: file.relative_filename.to_string_lossy().into_owned(),
                        size: file.len,
                        progress: if file.len > 0 {
                            (done as f64 / file.len as f64 * 100.0).min(100.0)
                        } else {
                            100.0
                        },
                        included: only
                            .as_ref()
                            .map(|ids| ids.contains(&index))
                            .unwrap_or(true),
                    }
                })
                .collect()
        })
        .unwrap_or_default();
    let peers = handle
        .live()
        .map(|live| {
            live.per_peer_stats_snapshot(Default::default())
                .peers
                .into_iter()
                .map(|(address, _)| Peer {
                    address,
                    client: "BitTorrent peer".into(),
                    down: 0.0,
                    up: 0.0,
                    progress: 0.0,
                    country: "—".into(),
                })
                .collect()
        })
        .unwrap_or_default();
    let mut trackers = handle
        .shared()
        .trackers
        .iter()
        .map(|url| url.to_string())
        .collect::<Vec<_>>();
    trackers.sort();
    let meta = state.meta.read();
    if let Some(extra) = meta.trackers.get(&id) {
        for url in extra {
            if !trackers.contains(url) {
                trackers.push(url.clone());
            }
        }
    }
    let trackers = trackers
        .into_iter()
        .map(|url| Tracker {
            url,
            status: "Configured".into(),
            peers: 0,
            seeds: 0,
        })
        .collect();
    let path = meta
        .paths
        .get(&id)
        .cloned()
        .unwrap_or_else(|| state.settings.read().download_path.clone());
    let added = meta
        .added
        .get(&id)
        .cloned()
        .unwrap_or_else(|| Utc::now().to_rfc3339());
    let ratio = if stats.progress_bytes > 0 {
        stats.uploaded_bytes as f64 / stats.progress_bytes as f64
    } else {
        0.0
    };
    let leeches = stats
        .live
        .as_ref()
        .map(|l| l.snapshot.peer_stats.seen)
        .unwrap_or(0);
    Torrent {
        id: id.to_string(),
        name: name.clone(),
        category: category(&name).into(),
        size: stats.total_bytes,
        downloaded: stats.progress_bytes,
        down,
        up,
        eta,
        status: status.into(),
        added,
        hash: handle.info_hash().as_string(),
        save_path: path,
        files,
        peers,
        trackers,
        ratio,
        uploaded: stats.uploaded_bytes,
        piece_count: handle
            .with_metadata(|m| m.info.pieces.as_ref().len() / 20)
            .unwrap_or(0),
        seeds: 0,
        leeches,
        error: stats.error,
    }
}

#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> Settings {
    state.settings.read().clone()
}

#[tauri::command]
fn get_snapshot(state: State<'_, AppState>) -> Snapshot {
    let stats = state.session.stats_snapshot();
    let torrents = state.session.with_torrents(|iter| {
        iter.map(|(id, handle)| torrent_view(&state, id, handle))
            .collect::<Vec<_>>()
    });
    let today = Local::now().format("%Y-%m-%d").to_string();
    let mut daily = state.daily.write();
    if daily.date != today {
        daily.date = today;
        daily.bytes = 0;
    }
    daily.bytes = daily
        .bytes
        .saturating_add(stats.fetched_bytes.saturating_sub(daily.last_session));
    daily.last_session = stats.fetched_bytes;
    let should_persist = daily.persisted.elapsed() > Duration::from_secs(30);
    let downloaded_today = daily.bytes;
    drop(daily);
    if should_persist {
        save_daily(&state);
    }
    let path = resolve_path(&state.settings.read().download_path);
    let disk = statvfs(&path).or_else(|_| statvfs(path.parent().unwrap_or(Path::new("."))));
    let (disk_free, disk_total) = disk
        .map(|stats| (stats.available_space(), stats.total_space()))
        .unwrap_or((0, 0));
    Snapshot {
        torrents,
        download: stats.download_speed.mbps * 1024.0 * 1024.0,
        upload: stats.upload_speed.mbps * 1024.0 * 1024.0,
        dht_nodes: state
            .session
            .get_dht()
            .map(|dht| dht.stats().routing_table_size)
            .unwrap_or(0),
        downloaded_today,
        port: state
            .session
            .tcp_listen_port()
            .unwrap_or(state.settings.read().port),
        connected: true,
        disk_free,
        disk_total,
    }
}

#[tauri::command]
fn save_settings(state: State<'_, AppState>, settings: Settings) -> Result<(), String> {
    if !(1024..=65534).contains(&settings.port) {
        return Err("Port must be between 1024 and 65534".into());
    }
    if settings.download_limit > 4095 || settings.upload_limit > 4095 {
        return Err("Speed limit must be at most 4095 MB/s".into());
    }
    if settings.language != "en" && settings.language != "ru" {
        return Err("Unsupported language".into());
    }
    if settings.download_path.trim().is_empty() {
        return Err("Download folder cannot be empty".into());
    }
    fs::create_dir_all(resolve_path(&settings.download_path)).map_err(|e| e.to_string())?;
    let limits = limits(&settings);
    state
        .session
        .ratelimits
        .set_download_bps(limits.download_bps);
    state.session.ratelimits.set_upload_bps(limits.upload_bps);
    *state.settings.write() = settings.clone();
    atomic_json(&state.config.join("settings.json"), &settings).map_err(|e| e.to_string())
}

#[tauri::command]
async fn add_torrent(state: State<'_, AppState>, input: TorrentInput) -> Result<Torrent, String> {
    let source = input.source.trim();
    let source = if source
        .get(..7)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("magnet:"))
    {
        format!("magnet:{}", &source[7..])
    } else {
        source.to_string()
    };
    let source = source.as_str();
    let path = if input.destination.trim().is_empty() {
        state.settings.read().download_path.clone()
    } else {
        input.destination.clone()
    };
    let output = resolve_path(&path);
    fs::create_dir_all(&output).map_err(|e| format!("Cannot create download folder: {e}"))?;
    let add = if let Some(bytes) = input.bytes {
        if bytes.len() > flux_core::MAX_TORRENT_BYTES {
            return Err("Torrent file exceeds 16 MiB".into());
        }
        flux_core::parse_torrent(&bytes).map_err(|e| e.to_string())?;
        AddTorrent::from_bytes(bytes)
    } else if source.starts_with("magnet:")
        || (source.len() == 40 && source.bytes().all(|b| b.is_ascii_hexdigit()))
    {
        flux_core::parse_magnet(source).map_err(|e| e.to_string())?;
        AddTorrent::from_url(source.to_string())
    } else if source.starts_with("http://") || source.starts_with("https://") {
        AddTorrent::from_url(source.to_string())
    } else {
        let file = Path::new(source);
        if !file.is_file() {
            return Err("Choose a valid .torrent file".into());
        }
        if fs::metadata(file).map_err(|e| e.to_string())?.len()
            > flux_core::MAX_TORRENT_BYTES as u64
        {
            return Err("Torrent file exceeds 16 MiB".into());
        }
        let bytes = fs::read(file).map_err(|e| e.to_string())?;
        flux_core::parse_torrent(&bytes).map_err(|e| e.to_string())?;
        AddTorrent::from_bytes(bytes)
    };
    let opts = AddTorrentOptions {
        paused: input.paused,
        overwrite: true,
        output_folder: Some(output.to_string_lossy().into_owned()),
        ..Default::default()
    };
    let result = tokio::time::timeout(
        Duration::from_secs(60),
        state.session.add_torrent(add, Some(opts)),
    )
    .await
    .map_err(|_| {
        "Timed out while resolving torrent metadata. Check your connection and try again."
            .to_string()
    })?
    .map_err(|e| format!("{e:#}"))?;
    match result {
        librqbit::AddTorrentResponse::AlreadyManaged(_, _) => {
            Err("This torrent is already in your library".into())
        }
        librqbit::AddTorrentResponse::ListOnly(_) => Err("Unexpected list-only response".into()),
        librqbit::AddTorrentResponse::Added(id, handle) => {
            {
                let mut meta = state.meta.write();
                meta.added.insert(id, Utc::now().to_rfc3339());
                meta.paths.insert(id, output.to_string_lossy().into_owned());
            }
            let _ = save_meta(&state);
            Ok(torrent_view(&state, id, &handle))
        }
    }
}

#[tauri::command]
async fn torrent_action(
    state: State<'_, AppState>,
    id: usize,
    action: String,
    delete_files: bool,
) -> Result<(), String> {
    let handle = state
        .session
        .get(TorrentIdOrHash::Id(id))
        .ok_or("Torrent not found")?;
    match action.as_str() {
        "pause" => state
            .session
            .pause(&handle)
            .await
            .map_err(|e| format!("{e:#}"))?,
        "start" => state
            .session
            .unpause(&handle)
            .await
            .map_err(|e| format!("{e:#}"))?,
        "remove" => {
            state
                .session
                .delete(TorrentIdOrHash::Id(id), delete_files)
                .await
                .map_err(|e| format!("{e:#}"))?;
            {
                let mut meta = state.meta.write();
                meta.added.remove(&id);
                meta.paths.remove(&id);
                meta.trackers.remove(&id);
            }
            let _ = save_meta(&state);
        }
        _ => return Err("Unknown torrent action".into()),
    }
    Ok(())
}

#[tauri::command]
async fn set_files(state: State<'_, AppState>, id: usize, files: Vec<usize>) -> Result<(), String> {
    let handle = state
        .session
        .get(TorrentIdOrHash::Id(id))
        .ok_or("Torrent not found")?;
    if files.is_empty() {
        return Err("Select at least one file".into());
    }
    state
        .session
        .update_only_files(&handle, &files.into_iter().collect::<HashSet<_>>())
        .await
        .map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn add_tracker(state: State<'_, AppState>, id: usize, url: String) -> Result<(), String> {
    let parsed = url::Url::parse(&url).map_err(|_| "Invalid tracker URL")?;
    if !matches!(parsed.scheme(), "udp" | "http" | "https") || parsed.host_str().is_none() {
        return Err("Tracker URL must use UDP, HTTP or HTTPS and include a host".into());
    }
    let url = parsed.to_string();
    let handle = state
        .session
        .get(TorrentIdOrHash::Id(id))
        .ok_or("Torrent not found")?;
    if handle
        .shared()
        .trackers
        .iter()
        .any(|value| value.as_str() == url)
    {
        return Err("This tracker is already added".into());
    }
    let metadata = handle
        .metadata
        .load_full()
        .ok_or("Wait for torrent metadata before adding trackers")?;
    let original_trackers = handle
        .shared()
        .trackers
        .iter()
        .map(|value| value.to_string())
        .collect::<Vec<_>>();
    let mut trackers = original_trackers.clone();
    trackers.push(url.clone());
    let paused = matches!(handle.stats().state, TorrentStatsState::Paused);
    let only_files = handle.only_files();
    let output = Api::new(state.session.clone(), None)
        .api_torrent_details(TorrentIdOrHash::Id(id))
        .map_err(|e| e.to_string())?
        .output_folder;
    state
        .session
        .delete(TorrentIdOrHash::Id(id), false)
        .await
        .map_err(|e| format!("{e:#}"))?;
    let opts = AddTorrentOptions {
        paused,
        overwrite: true,
        output_folder: Some(output.clone()),
        only_files: only_files.clone(),
        preferred_id: Some(id),
        trackers: Some(trackers),
        ..Default::default()
    };
    if let Err(error) = state
        .session
        .add_torrent(
            AddTorrent::from_bytes(metadata.torrent_bytes.clone()),
            Some(opts),
        )
        .await
    {
        let rollback = AddTorrentOptions {
            paused,
            overwrite: true,
            output_folder: Some(output),
            only_files,
            preferred_id: Some(id),
            trackers: Some(original_trackers),
            ..Default::default()
        };
        let _ = state
            .session
            .add_torrent(
                AddTorrent::from_bytes(metadata.torrent_bytes.clone()),
                Some(rollback),
            )
            .await;
        return Err(format!("{error:#}"));
    }
    state.meta.write().trackers.entry(id).or_default().push(url);
    let _ = save_meta(&state);
    Ok(())
}

fn input_path(value: &str) -> Option<String> {
    if value
        .get(..7)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("magnet:"))
        || value
            .get(..7)
            .is_some_and(|prefix| prefix.eq_ignore_ascii_case("http://"))
        || value
            .get(..8)
            .is_some_and(|prefix| prefix.eq_ignore_ascii_case("https://"))
    {
        return Some(value.to_string());
    }
    if value
        .get(..7)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("file://"))
    {
        return url::Url::parse(value)
            .ok()?
            .to_file_path()
            .ok()
            .map(|path| path.to_string_lossy().into_owned());
    }
    if value.to_ascii_lowercase().ends_with(".torrent") {
        return Some(value.to_string());
    }
    None
}

#[tauri::command]
fn initial_inputs() -> Vec<String> {
    std::env::args()
        .skip(1)
        .filter_map(|value| input_path(&value))
        .collect()
}

fn setup(app: &mut tauri::App) -> Result<()> {
    let config = app
        .path()
        .app_config_dir()
        .context("Cannot locate app config directory")?;
    fs::create_dir_all(&config)?;
    let mut settings: Settings = read_json(&config.join("settings.json")).unwrap_or_default();
    if settings.download_path.is_empty() {
        settings.download_path = app
            .path()
            .download_dir()
            .unwrap_or_else(|_| config.clone())
            .join("Flux")
            .to_string_lossy()
            .into_owned();
    }
    fs::create_dir_all(resolve_path(&settings.download_path))?;
    let opts = SessionOptions {
        disable_dht: !settings.dht,
        dht_config: Some(librqbit::dht::PersistentDhtConfig {
            config_filename: Some(config.join("dht.json")),
            dump_interval: Some(Duration::from_secs(60)),
        }),
        enable_upnp_port_forwarding: settings.upnp,
        fastresume: true,
        persistence: Some(SessionPersistenceConfig::Json {
            folder: Some(config.join("session")),
        }),
        listen_port_range: Some(settings.port..settings.port.saturating_add(10)),
        defer_writes_up_to: Some(32),
        concurrent_init_limit: Some(4),
        ratelimits: limits(&settings),
        ..Default::default()
    };
    let session = tauri::async_runtime::block_on(Session::new_with_opts(
        resolve_path(&settings.download_path),
        opts,
    ))?;
    let daily: DailyDisk = read_json(&config.join("daily.json")).unwrap_or_default();
    let today = Local::now().format("%Y-%m-%d").to_string();
    let state = AppState {
        session,
        settings: RwLock::new(settings),
        meta: RwLock::new(read_json(&config.join("library.json")).unwrap_or_default()),
        daily: RwLock::new(Daily {
            bytes: if daily.date == today { daily.bytes } else { 0 },
            date: today,
            last_session: 0,
            persisted: Instant::now(),
        }),
        config,
    };
    app.manage(state);
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app.deep_link().register("magnet");
    }
    let handle = app.handle().clone();
    app.deep_link().on_open_url(move |event| {
        let urls = event
            .urls()
            .into_iter()
            .filter_map(|url| {
                if url.scheme() == "file" {
                    url.to_file_path()
                        .ok()
                        .map(|path| path.to_string_lossy().into_owned())
                } else {
                    Some(url.to_string())
                }
            })
            .collect::<Vec<_>>();
        let _ = handle.emit("flux://open", urls);
        if let Some(window) = handle.get_webview_window("main") {
            let _ = window.show();
            let _ = window.set_focus();
        }
    });
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }
            let inputs = args
                .into_iter()
                .skip(1)
                .filter_map(|value| input_path(&value))
                .collect::<Vec<_>>();
            if !inputs.is_empty() {
                let _ = app.emit("flux://open", inputs);
            }
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| setup(app).map_err(|e| e.to_string().into()))
        .invoke_handler(tauri::generate_handler![
            get_snapshot,
            get_settings,
            save_settings,
            add_torrent,
            torrent_action,
            set_files,
            add_tracker,
            initial_inputs
        ])
        .build(tauri::generate_context!())
        .expect("error building Flux")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                let state = app.state::<AppState>();
                save_daily(&state);
                let session = state.session.clone();
                tauri::async_runtime::block_on(session.stop());
            }
            if let tauri::RunEvent::Ready = event {
                let state = app.state::<AppState>();
                let handle = app.clone();
                let session = state.session.clone();
                tauri::async_runtime::spawn(async move {
                    let mut known = session.with_torrents(|iter| {
                        iter.filter_map(|(id, handle)| {
                            if handle.stats().finished {
                                Some(id)
                            } else {
                                None
                            }
                        })
                        .collect::<HashSet<_>>()
                    });
                    loop {
                        tokio::time::sleep(Duration::from_secs(2)).await;
                        let completed = session.with_torrents(|iter| {
                            iter.filter_map(|(id, handle)| {
                                let stats = handle.stats();
                                if stats.finished && !known.contains(&id) {
                                    Some((id, handle.name().unwrap_or_default()))
                                } else {
                                    None
                                }
                            })
                            .collect::<Vec<_>>()
                        });
                        for (id, name) in completed {
                            if known.insert(id)
                                && handle.state::<AppState>().settings.read().notifications
                            {
                                let _ = handle
                                    .notification()
                                    .builder()
                                    .title("Flux — download complete")
                                    .body(name)
                                    .show();
                            }
                        }
                    }
                });
            }
        });
}
