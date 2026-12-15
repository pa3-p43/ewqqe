#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use anyhow::{Context, Result};
use chrono::{Local, Utc};
use fs2::statvfs;
use librqbit::{
    api::TorrentIdOrHash, limits::LimitsConfig, AddTorrent, AddTorrentOptions, Api, ManagedTorrent,
    ManagedTorrentState, PeerConnectionOptions, Session, SessionOptions, SessionPersistenceConfig,
    TorrentMetadata,
};
use parking_lot::RwLock;
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    fs,
    net::SocketAddr,
    num::NonZeroU32,
    ops::Deref,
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
    client: Option<String>,
    down: f64,
    up: Option<f64>,
    progress: Option<f64>,
    country: Option<String>,
    received: u64,
    state: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Tracker {
    url: String,
    status: String,
    peers: Option<usize>,
    seeds: Option<usize>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Torrent {
    id: String,
    name: String,
    category: String,
    size: u64,
    downloaded: u64,
    selected_size: u64,
    verified_bytes: Option<u64>,
    checked_bytes: Option<u64>,
    received_bytes: u64,
    checking_paused: bool,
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
    file_count: usize,
    selected_count: usize,
    peer_count: usize,
    tracker_count: usize,
    discovered_peers: usize,
    connecting_peers: usize,
    queued_peers: usize,
    dead_peers: usize,
    ratio: f64,
    uploaded: u64,
    piece_count: usize,
    seeds: Option<usize>,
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
    #[serde(skip_serializing_if = "Option::is_none")]
    disk_free: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    disk_total: Option<u64>,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TorrentInput {
    source: String,
    destination: String,
    paused: bool,
    bytes: Option<Vec<u8>>,
    create_subfolder: Option<bool>,
    folder_name: Option<String>,
    selected_files: Option<Vec<usize>>,
    initial_peers: Option<Vec<String>>,
}

#[derive(Debug, Deserialize)]
struct PreviewInput {
    source: String,
    bytes: Option<Vec<u8>>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct TorrentPreview {
    name: String,
    hash: String,
    size: u64,
    piece_count: usize,
    files: Vec<TorrentFile>,
    trackers: Vec<String>,
    multi_file: bool,
    folder_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    bytes: Option<Vec<u8>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    peers: Option<Vec<String>>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct TorrentDetails {
    #[serde(skip_serializing_if = "Option::is_none")]
    files: Option<Vec<TorrentFile>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    file_progress: Option<Vec<u64>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    file_progress_changes: Option<Vec<(usize, u64)>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    peers: Option<Vec<Peer>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    trackers: Option<Vec<Tracker>>,
}

#[derive(Clone, Default, Serialize, Deserialize)]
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
#[derive(Default)]
struct TransferCounter {
    total: u64,
    last: u64,
}
impl TransferCounter {
    fn observe(&mut self, current: Option<u64>) {
        if let Some(current) = current {
            if current >= self.last {
                self.total = self.total.saturating_add(current - self.last);
            } else {
                self.total = self.total.saturating_add(current);
            }
            self.last = current;
        } else {
            self.last = 0;
        }
    }
}
#[derive(Default)]
struct TransferCounters {
    received: TransferCounter,
    uploaded: TransferCounter,
}
struct Catalog {
    metadata: Option<Arc<TorrentMetadata>>,
    selection: Option<HashSet<usize>>,
    size: u64,
    selected_size: u64,
    file_count: usize,
    selected_count: usize,
    piece_count: usize,
}

#[derive(Default)]
struct DiskCache {
    path: String,
    checked: Option<Instant>,
    free: u64,
    total: u64,
}

struct PeerSample {
    bytes: u64,
    at: Instant,
}

#[derive(Clone, Copy)]
struct PausedProgress {
    verified: u64,
    selected: u64,
}

struct PausedCache {
    catalog: Arc<Catalog>,
    progress: PausedProgress,
}

struct SelectionCache {
    catalog: Arc<Catalog>,
    aggregate: u64,
    selected: u64,
    checked: Instant,
}

struct AppInner {
    session: Arc<Session>,
    settings: RwLock<Settings>,
    meta: RwLock<LibraryMeta>,
    daily: RwLock<Daily>,
    transfers: RwLock<HashMap<usize, TransferCounters>>,
    catalogs: RwLock<HashMap<usize, Arc<Catalog>>>,
    peer_samples: RwLock<HashMap<usize, HashMap<String, PeerSample>>>,
    file_progress: RwLock<HashMap<usize, Vec<u64>>>,
    paused_progress: RwLock<HashMap<usize, PausedCache>>,
    selection_progress: RwLock<HashMap<usize, SelectionCache>>,
    disk: RwLock<DiskCache>,
    config: PathBuf,
}

struct AppState(Arc<AppInner>);

impl Deref for AppState {
    type Target = AppInner;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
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
    let path = PathBuf::from(path);
    if path.is_absolute() {
        path
    } else {
        std::env::current_dir()
            .map(|cwd| cwd.join(&path))
            .unwrap_or(path)
    }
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
fn save_meta(state: &AppInner) -> Result<()> {
    let meta = state.meta.read().clone();
    atomic_json(&state.config.join("library.json"), &meta)
}
fn save_daily(state: &AppInner) {
    let data = {
        let daily = state.daily.read();
        DailyDisk {
            date: daily.date.clone(),
            bytes: daily.bytes,
        }
    };
    if atomic_json(&state.config.join("daily.json"), &data).is_ok() {
        state.daily.write().persisted = Instant::now();
    }
}

fn catalog(state: &AppInner, id: usize, handle: &ManagedTorrent) -> Arc<Catalog> {
    let metadata = handle.metadata.load_full();
    if let Some(cached) = state.catalogs.read().get(&id) {
        if match (&cached.metadata, &metadata) {
            (Some(a), Some(b)) => Arc::ptr_eq(a, b),
            (None, None) => true,
            _ => false,
        } {
            return cached.clone();
        }
    }
    let file_count = metadata.as_ref().map(|m| m.file_infos.len()).unwrap_or(0);
    let size = metadata
        .as_ref()
        .map(|m| m.lengths.total_length())
        .unwrap_or(0);
    let selection = handle.only_files().and_then(|ids| {
        let ids = ids.into_iter().collect::<HashSet<_>>();
        if ids.len() == file_count {
            None
        } else {
            Some(ids)
        }
    });
    let selected_size = match (&metadata, &selection) {
        (Some(m), Some(ids)) => m
            .file_infos
            .iter()
            .enumerate()
            .filter(|(index, _)| ids.contains(index))
            .map(|(_, file)| file.len)
            .sum(),
        _ => size,
    };
    let selected_count = selection.as_ref().map(HashSet::len).unwrap_or(file_count);
    let piece_count = metadata
        .as_ref()
        .map(|m| m.info.pieces.as_ref().len() / 20)
        .unwrap_or(0);
    let catalog = Arc::new(Catalog {
        metadata,
        selection,
        size,
        selected_size,
        file_count,
        selected_count,
        piece_count,
    });
    state.catalogs.write().insert(id, catalog.clone());
    catalog
}

fn tracker_count(state: &AppInner, id: usize, handle: &ManagedTorrent) -> usize {
    let shared = &handle.shared().trackers;
    let mut count = shared.len();
    if let Some(extra) = state.meta.read().trackers.get(&id) {
        let mut seen = HashSet::new();
        for url in extra {
            if !shared.iter().any(|known| known.as_str() == url) && seen.insert(url.as_str()) {
                count += 1;
            }
        }
    }
    count
}

fn tracker_urls(state: &AppInner, id: usize, handle: &ManagedTorrent) -> Vec<String> {
    let mut urls = handle
        .shared()
        .trackers
        .iter()
        .map(|url| url.to_string())
        .collect::<Vec<_>>();
    urls.sort();
    if let Some(extra) = state.meta.read().trackers.get(&id) {
        for url in extra {
            if !urls.contains(url) {
                urls.push(url.clone());
            }
        }
    }
    urls
}

#[derive(Default)]
struct LightStats {
    status: &'static str,
    down: f64,
    up: f64,
    fetched: Option<u64>,
    uploaded: Option<u64>,
    verified: Option<u64>,
    selected_progress: Option<u64>,
    checked: Option<u64>,
    live: usize,
    seen: usize,
    connecting: usize,
    queued: usize,
    dead: usize,
    error: Option<String>,
}

fn light_stats(handle: &ManagedTorrent) -> LightStats {
    handle.with_state(|state| match state {
        ManagedTorrentState::Initializing(init) => LightStats {
            status: "checking",
            checked: Some(init.get_checked_bytes()),
            ..Default::default()
        },
        ManagedTorrentState::Paused(_) => LightStats {
            status: "paused",
            ..Default::default()
        },
        ManagedTorrentState::Live(live) => {
            let snapshot = live.stats_snapshot();
            let hns = live.get_hns();
            LightStats {
                status: if hns.is_some_and(|hns| hns.finished()) {
                    "seeding"
                } else {
                    "downloading"
                },
                down: live.down_speed_estimator().bps() as f64,
                up: live.up_speed_estimator().bps() as f64,
                fetched: Some(snapshot.fetched_bytes),
                uploaded: Some(snapshot.uploaded_bytes),
                verified: Some(
                    hns.map(|hns| hns.have_bytes)
                        .unwrap_or_else(|| live.get_approx_have_bytes()),
                ),
                selected_progress: hns.map(|hns| hns.progress()),
                live: snapshot.peer_stats.live,
                seen: snapshot.peer_stats.seen,
                connecting: snapshot.peer_stats.connecting,
                queued: snapshot.peer_stats.queued,
                dead: snapshot.peer_stats.dead,
                ..Default::default()
            }
        }
        ManagedTorrentState::Error(error) => LightStats {
            status: "error",
            error: Some(format!("{error:#}")),
            ..Default::default()
        },
        ManagedTorrentState::None => LightStats {
            status: "error",
            error: Some("Torrent state is unavailable".into()),
            ..Default::default()
        },
    })
}

fn selected_progress(progress: &[u64], selection: &HashSet<usize>) -> u64 {
    selection
        .iter()
        .filter_map(|index| progress.get(*index))
        .sum()
}

fn paused_progress(
    state: &AppInner,
    id: usize,
    catalog: &Arc<Catalog>,
    handle: &ManagedTorrent,
) -> PausedProgress {
    if let Some(cached) = state.paused_progress.read().get(&id) {
        if Arc::ptr_eq(&cached.catalog, catalog) {
            return cached.progress;
        }
    }
    let stats = handle.stats();
    let progress = PausedProgress {
        verified: stats.file_progress.iter().sum(),
        selected: catalog
            .selection
            .as_ref()
            .map(|selection| selected_progress(&stats.file_progress, selection))
            .unwrap_or(stats.progress_bytes),
    };
    state.paused_progress.write().insert(
        id,
        PausedCache {
            catalog: catalog.clone(),
            progress,
        },
    );
    progress
}

fn live_selected_progress(
    state: &AppInner,
    id: usize,
    catalog: &Arc<Catalog>,
    handle: &ManagedTorrent,
    selection: &HashSet<usize>,
    aggregate: Option<u64>,
) -> u64 {
    if let Some(aggregate) = aggregate {
        if let Some(cached) = state.selection_progress.read().get(&id) {
            if Arc::ptr_eq(&cached.catalog, catalog)
                && (cached.aggregate == aggregate
                    || (catalog.file_count > 1000
                        && cached.checked.elapsed() < Duration::from_secs(5)
                        && aggregate < catalog.selected_size))
            {
                return cached.selected;
            }
        }
    }
    let selected = selected_progress(&handle.stats().file_progress, selection);
    if let Some(aggregate) = aggregate {
        state.selection_progress.write().insert(
            id,
            SelectionCache {
                catalog: catalog.clone(),
                aggregate,
                selected,
                checked: Instant::now(),
            },
        );
    }
    selected
}

fn torrent_view(state: &AppInner, id: usize, handle: &Arc<ManagedTorrent>) -> Torrent {
    let catalog = catalog(state, id, handle);
    let mut stats = light_stats(handle);
    if stats.status == "paused" {
        let progress = paused_progress(state, id, &catalog, handle);
        stats.verified = Some(progress.verified);
        stats.selected_progress = Some(progress.selected);
    } else {
        state.paused_progress.write().remove(&id);
    }
    if stats.status == "checking" || stats.status == "error" {
        state.selection_progress.write().remove(&id);
    }
    let checking = stats.status == "checking";
    let checking_paused = checking && handle.is_paused();
    let mut transfers = state.transfers.write();
    let transfer = transfers.entry(id).or_default();
    transfer.received.observe(stats.fetched);
    transfer.uploaded.observe(stats.uploaded);
    let received_bytes = transfer.received.total;
    let uploaded = transfer.uploaded.total;
    drop(transfers);
    let name = handle
        .name()
        .unwrap_or_else(|| format!("Magnet {}", &handle.info_hash().as_string()[..8]));
    let downloaded = if checking {
        0
    } else if let Some(selection) = &catalog.selection {
        // rqbit's aggregate selected progress is piece-based. For partial selection, use exact
        // per-file bytes (and only clone rqbit's progress vector for partial selections).
        if stats.status == "paused" || stats.status == "error" {
            stats.selected_progress.unwrap_or(0)
        } else {
            live_selected_progress(
                state,
                id,
                &catalog,
                handle,
                selection,
                stats.selected_progress,
            )
        }
    } else {
        stats.selected_progress.unwrap_or(0)
    };
    let eta = if !checking && stats.down > 0.0 && catalog.selected_size > downloaded {
        Some(((catalog.selected_size - downloaded) as f64 / stats.down).ceil() as u64)
    } else {
        None
    };
    let tracker_count = tracker_count(state, id, handle);
    let mut meta = state.meta.write();
    let path = meta
        .paths
        .get(&id)
        .cloned()
        .unwrap_or_else(|| state.settings.read().download_path.clone());
    let added = meta
        .added
        .entry(id)
        .or_insert_with(|| Utc::now().to_rfc3339())
        .clone();
    drop(meta);
    Torrent {
        id: id.to_string(),
        category: category(&name).into(),
        name,
        size: catalog.size,
        downloaded,
        selected_size: catalog.selected_size,
        verified_bytes: stats.verified,
        checked_bytes: stats.checked,
        received_bytes,
        checking_paused,
        down: stats.down,
        up: stats.up,
        eta,
        status: stats.status.into(),
        added,
        hash: handle.info_hash().as_string(),
        save_path: path,
        files: Vec::new(),
        peers: Vec::new(),
        trackers: Vec::new(),
        file_count: catalog.file_count,
        selected_count: catalog.selected_count,
        peer_count: stats.live,
        tracker_count,
        discovered_peers: stats.seen,
        connecting_peers: stats.connecting,
        queued_peers: stats.queued,
        dead_peers: stats.dead,
        ratio: if received_bytes > 0 {
            uploaded as f64 / received_bytes as f64
        } else {
            0.0
        },
        uploaded,
        piece_count: catalog.piece_count,
        seeds: None,
        leeches: stats.seen,
        error: stats.error,
    }
}

fn peer_speed(previous: Option<&PeerSample>, bytes: u64, now: Instant) -> f64 {
    previous
        .map(|sample| {
            let elapsed = now.saturating_duration_since(sample.at).as_secs_f64();
            if elapsed > 10.0 {
                return 0.0;
            }
            let elapsed = elapsed.max(0.25);
            if bytes >= sample.bytes {
                (bytes - sample.bytes) as f64 / elapsed
            } else {
                0.0
            }
        })
        .unwrap_or(0.0)
}

fn torrent_details(
    state: &AppInner,
    id: usize,
    handle: &Arc<ManagedTorrent>,
    tab: &str,
) -> TorrentDetails {
    let mut result = TorrentDetails {
        files: None,
        file_progress: None,
        file_progress_changes: None,
        peers: None,
        trackers: None,
    };
    match tab {
        "files" => {
            let progress = handle.stats().file_progress;
            let selected = handle
                .only_files()
                .map(|ids| ids.into_iter().collect::<HashSet<_>>());
            result.files = Some(
                handle
                    .with_metadata(|metadata| {
                        metadata
                            .file_infos
                            .iter()
                            .enumerate()
                            .map(|(index, file)| {
                                let done = progress.get(index).copied().unwrap_or(0);
                                TorrentFile {
                                    name: file.relative_filename.to_string_lossy().into_owned(),
                                    size: file.len,
                                    progress: if file.len > 0 {
                                        (done as f64 / file.len as f64 * 100.0).min(100.0)
                                    } else {
                                        100.0
                                    },
                                    included: selected
                                        .as_ref()
                                        .map(|ids| ids.contains(&index))
                                        .unwrap_or(true),
                                }
                            })
                            .collect()
                    })
                    .unwrap_or_default(),
            );
            let mut previous = state.file_progress.write();
            previous.retain(|key, _| *key == id);
            previous.insert(id, progress);
        }
        "file_progress" => {
            let current = handle.stats().file_progress;
            let mut previous = state.file_progress.write();
            previous.retain(|key, _| *key == id);
            if let Some(old) = previous.get(&id).filter(|old| old.len() == current.len()) {
                result.file_progress_changes = Some(
                    current
                        .iter()
                        .enumerate()
                        .filter_map(|(index, bytes)| {
                            (old.get(index) != Some(bytes)).then_some((index, *bytes))
                        })
                        .collect(),
                );
            } else {
                result.file_progress = Some(current.clone());
            }
            previous.insert(id, current);
        }
        "peers" => {
            let mut peers = Vec::new();
            let now = Instant::now();
            let live = handle.live();
            let filter = serde_json::from_str("{\"state\":\"All\"}").unwrap_or_default();
            let snapshot = live
                .as_ref()
                .map(|live| live.per_peer_stats_snapshot(filter));
            let mut samples = state.peer_samples.write();
            samples.retain(|key, _| *key == id);
            let samples = samples.entry(id).or_default();
            if let Some(snapshot) = snapshot {
                for (address, peer) in snapshot.peers {
                    let bytes = peer.counters.fetched_bytes;
                    let speed = peer_speed(samples.get(&address), bytes, now);
                    samples.insert(address.clone(), PeerSample { bytes, at: now });
                    peers.push(Peer {
                        address,
                        client: None,
                        down: speed,
                        up: None,
                        progress: None,
                        country: None,
                        received: bytes,
                        state: peer.state.into(),
                    });
                }
            }
            peers.sort_by(|a, b| {
                (b.state == "live")
                    .cmp(&(a.state == "live"))
                    .then_with(|| b.down.total_cmp(&a.down))
                    .then_with(|| b.received.cmp(&a.received))
                    .then_with(|| a.address.cmp(&b.address))
            });
            peers.truncate(256);
            let addresses = peers
                .iter()
                .map(|peer| peer.address.clone())
                .collect::<HashSet<_>>();
            samples.retain(|address, _| addresses.contains(address));
            result.peers = Some(peers);
        }
        "trackers" => {
            result.trackers = Some(
                tracker_urls(state, id, handle)
                    .into_iter()
                    .map(|url| Tracker {
                        url,
                        status: "Configured".into(),
                        peers: None,
                        seeds: None,
                    })
                    .collect(),
            )
        }
        _ => {}
    }
    result
}

fn is_finished(handle: &ManagedTorrent) -> bool {
    handle.with_state(|state| match state {
        ManagedTorrentState::Live(live) => live.get_hns().is_some_and(|hns| hns.finished()),
        _ => false,
    })
}

fn initially_finished(handle: &ManagedTorrent) -> bool {
    if handle.with_state(|state| matches!(state, ManagedTorrentState::Paused(_))) {
        handle.stats().finished
    } else {
        is_finished(handle)
    }
}

fn snapshot(state: &AppInner) -> Snapshot {
    // Clone handles under the session lock only. File creation/initialization can hold that
    // lock, and expensive per-torrent work must never prolong it.
    let mut handles = state.session.with_torrents(|iter| {
        iter.map(|(id, handle)| (id, handle.clone()))
            .collect::<Vec<_>>()
    });
    handles.sort_unstable_by_key(|(id, _)| *id);
    let stats = state.session.stats_snapshot();
    let torrents = handles
        .iter()
        .map(|(id, handle)| torrent_view(state, *id, handle))
        .collect::<Vec<_>>();
    let today = Local::now().format("%Y-%m-%d").to_string();
    let mut daily = state.daily.write();
    if daily.date != today {
        daily.date = today;
        daily.bytes = 0;
    }
    let delta = if stats.fetched_bytes >= daily.last_session {
        stats.fetched_bytes - daily.last_session
    } else {
        stats.fetched_bytes
    };
    daily.bytes = daily.bytes.saturating_add(delta);
    daily.last_session = stats.fetched_bytes;
    let downloaded_today = daily.bytes;
    drop(daily);
    let disk = state.disk.read();
    let (disk_free, disk_total) = (
        disk.checked.map(|_| disk.free),
        disk.checked.map(|_| disk.total),
    );
    drop(disk);
    Snapshot {
        torrents,
        download: stats.download_speed.mbps * 1024.0 * 1024.0,
        upload: stats.upload_speed.mbps * 1024.0 * 1024.0,
        dht_nodes: state
            .session
            .get_dht()
            .map(|dht| dht.with_routing_table(|table| table.len()))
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

fn refresh_disk(state: &AppInner) {
    let path = state.settings.read().download_path.clone();
    let should_refresh = {
        let cache = state.disk.read();
        cache.path != path
            || cache
                .checked
                .map(|at| at.elapsed() >= Duration::from_secs(30))
                .unwrap_or(true)
    };
    if !should_refresh {
        return;
    }
    let resolved = resolve_path(&path);
    let disk = statvfs(&resolved).or_else(|_| {
        let mut parent = resolved.parent();
        while let Some(path) = parent {
            if let Ok(disk) = statvfs(path) {
                return Ok(disk);
            }
            parent = path.parent();
        }
        statvfs(Path::new("."))
    });
    if let Ok(stats) = disk {
        *state.disk.write() = DiskCache {
            path,
            checked: Some(Instant::now()),
            free: stats.available_space(),
            total: stats.total_space(),
        };
    } else {
        *state.disk.write() = DiskCache {
            path,
            ..Default::default()
        };
    }
}

#[tauri::command]
async fn get_snapshot(state: State<'_, AppState>) -> Result<Snapshot, String> {
    let state = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || snapshot(&state))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn get_torrent_details(
    state: State<'_, AppState>,
    id: usize,
    tab: String,
) -> Result<TorrentDetails, String> {
    let state = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let handle = state
            .session
            .get(TorrentIdOrHash::Id(id))
            .ok_or_else(|| "Torrent not found".to_string())?;
        Ok(torrent_details(&state, id, &handle, &tab))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> Settings {
    state.settings.read().clone()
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

fn normalize_source(source: &str) -> String {
    let source = source.trim();
    if source
        .get(..7)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("magnet:"))
    {
        let normalized = format!("magnet:{}", &source[7..]);
        if let Ok(magnet) = flux_core::parse_magnet(&normalized) {
            if let Some(query) = normalized.strip_prefix("magnet:?") {
                let mut changed = false;
                let pairs = url::form_urlencoded::parse(query.as_bytes())
                    .map(|(key, value)| {
                        if key.as_ref() == "xt"
                            && value.to_ascii_lowercase().starts_with("urn:btih:")
                        {
                            changed = true;
                            (key.into_owned(), format!("urn:btih:{}", magnet.info_hash))
                        } else {
                            (key.into_owned(), value.into_owned())
                        }
                    })
                    .collect::<Vec<_>>();
                if changed {
                    return format!(
                        "magnet:?{}",
                        url::form_urlencoded::Serializer::new(String::new())
                            .extend_pairs(pairs)
                            .finish()
                    );
                }
            }
        }
        normalized
    } else if source
        .get(..7)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("http://"))
    {
        format!("http://{}", &source[7..])
    } else if source
        .get(..8)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("https://"))
    {
        format!("https://{}", &source[8..])
    } else {
        source.to_string()
    }
}

fn parse_initial_peers(peers: &[String]) -> Vec<SocketAddr> {
    let mut seen = HashSet::new();
    peers
        .iter()
        .filter_map(|peer| peer.parse::<SocketAddr>().ok())
        .filter(|peer| peer.port() != 0 && !peer.ip().is_unspecified() && seen.insert(*peer))
        .take(128)
        .collect()
}

fn magnet_peers(source: &str) -> Vec<String> {
    if !source.starts_with("magnet:") {
        return Vec::new();
    }
    flux_core::parse_magnet(source)
        .map(|magnet| magnet.peers)
        .unwrap_or_default()
}

fn validate_bytes(bytes: &[u8]) -> Result<flux_core::TorrentMetadata, String> {
    if bytes.len() > flux_core::MAX_TORRENT_BYTES {
        return Err("Torrent file exceeds 16 MiB".into());
    }
    flux_core::parse_torrent(bytes).map_err(|e| e.to_string())
}

fn read_torrent(path: &str) -> Result<Vec<u8>, String> {
    let file = Path::new(path);
    if !file.is_file() {
        return Err("Choose a valid .torrent file".into());
    }
    if fs::metadata(file).map_err(|e| e.to_string())?.len() > flux_core::MAX_TORRENT_BYTES as u64 {
        return Err("Torrent file exceeds 16 MiB".into());
    }
    fs::read(file).map_err(|e| e.to_string())
}

async fn download_torrent(url: &str) -> Result<Vec<u8>, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| e.to_string())?;
    let mut response = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("Cannot download torrent metadata: {e}"))?;
    if !response.status().is_success() {
        return Err(format!(
            "Cannot download torrent metadata: HTTP {}",
            response.status().as_u16()
        ));
    }
    if response
        .content_length()
        .is_some_and(|length| length > flux_core::MAX_TORRENT_BYTES as u64)
    {
        return Err("Torrent file exceeds 16 MiB".into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
        if bytes.len() + chunk.len() > flux_core::MAX_TORRENT_BYTES {
            return Err("Torrent file exceeds 16 MiB".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

fn preview_from_metadata(metadata: flux_core::TorrentMetadata) -> TorrentPreview {
    let folder_name = flux_core::default_folder_name(&metadata.name, metadata.multi_file);
    TorrentPreview {
        name: metadata.name,
        hash: metadata.info_hash,
        size: metadata.size,
        piece_count: metadata.pieces,
        files: metadata
            .files
            .into_iter()
            .map(|file| TorrentFile {
                name: file.name,
                size: file.size,
                progress: 0.0,
                included: true,
            })
            .collect(),
        trackers: metadata.trackers,
        multi_file: metadata.multi_file,
        folder_name,
        bytes: None,
        peers: None,
    }
}

fn select_preview_files(preview: &mut TorrentPreview, only: Option<Vec<usize>>) {
    if let Some(only) = only {
        let only = only.into_iter().collect::<HashSet<_>>();
        for (index, file) in preview.files.iter_mut().enumerate() {
            file.included = only.contains(&index);
        }
    }
}

async fn preview_source(state: &AppInner, input: PreviewInput) -> Result<TorrentPreview, String> {
    let source = normalize_source(&input.source);
    if let Some(bytes) = input.bytes {
        return Ok(preview_from_metadata(validate_bytes(&bytes)?));
    }
    if source.starts_with("magnet:")
        || (source.len() == 40 && source.bytes().all(|b| b.is_ascii_hexdigit()))
    {
        let magnet = flux_core::parse_magnet(&source).map_err(|e| e.to_string())?;
        let handles = state
            .session
            .with_torrents(|iter| iter.map(|(_, handle)| handle.clone()).collect::<Vec<_>>());
        let known = handles.into_iter().find_map(|handle| {
            if handle.info_hash().as_string() != magnet.info_hash {
                return None;
            }
            handle
                .metadata
                .load_full()
                .map(|metadata| (metadata, handle.only_files()))
        });
        if let Some((metadata, only)) = known {
            let bytes = metadata.torrent_bytes.to_vec();
            let mut preview = preview_from_metadata(validate_bytes(&bytes)?);
            select_preview_files(&mut preview, only);
            preview.bytes = Some(bytes);
            return Ok(preview);
        }
        let initial_peers = parse_initial_peers(&magnet_peers(&source));
        let opts = AddTorrentOptions {
            list_only: true,
            paused: true,
            initial_peers: if initial_peers.is_empty() {
                None
            } else {
                Some(initial_peers)
            },
            ..Default::default()
        };
        let result = tokio::time::timeout(
            Duration::from_secs(60),
            state
                .session
                .add_torrent(AddTorrent::from_url(source), Some(opts)),
        )
        .await
        .map_err(|_| {
            "Timed out while resolving torrent metadata. Check your connection and try again."
                .to_string()
        })?
        .map_err(|e| format!("{e:#}"))?;
        if let librqbit::AddTorrentResponse::ListOnly(response) = result {
            let bytes = response.torrent_bytes.to_vec();
            let mut preview = preview_from_metadata(validate_bytes(&bytes)?);
            select_preview_files(&mut preview, response.only_files);
            preview.bytes = Some(bytes);
            preview.peers = Some(
                response
                    .seen_peers
                    .into_iter()
                    .filter(|peer| peer.port() != 0 && !peer.ip().is_unspecified())
                    .take(128)
                    .map(|peer| peer.to_string())
                    .collect(),
            );
            return Ok(preview);
        }
        return Err("Unexpected torrent response".into());
    }
    let bytes = if source.starts_with("http://") || source.starts_with("https://") {
        download_torrent(&source).await?
    } else {
        read_torrent(&source)?
    };
    let mut preview = preview_from_metadata(validate_bytes(&bytes)?);
    if source.starts_with("http://") || source.starts_with("https://") {
        preview.bytes = Some(bytes);
    }
    Ok(preview)
}

#[tauri::command]
async fn preview_torrent(
    state: State<'_, AppState>,
    input: PreviewInput,
) -> Result<TorrentPreview, String> {
    preview_source(&state, input).await
}

#[tauri::command]
async fn add_torrent(state: State<'_, AppState>, input: TorrentInput) -> Result<Torrent, String> {
    let source = normalize_source(&input.source);
    let (bytes, preview) = if let Some(bytes) = input.bytes {
        let preview = preview_from_metadata(validate_bytes(&bytes)?);
        (bytes, preview)
    } else if source.starts_with("magnet:")
        || source.starts_with("http://")
        || source.starts_with("https://")
        || (source.len() == 40 && source.bytes().all(|b| b.is_ascii_hexdigit()))
    {
        let preview = preview_source(
            &state,
            PreviewInput {
                source: source.clone(),
                bytes: None,
            },
        )
        .await?;
        let bytes = preview
            .bytes
            .clone()
            .ok_or("Torrent metadata was not available")?;
        (bytes, preview)
    } else {
        let bytes = read_torrent(&source)?;
        let preview = preview_from_metadata(validate_bytes(&bytes)?);
        (bytes, preview)
    };
    let selected = if let Some(ids) = input.selected_files {
        if ids.is_empty() {
            return Err("Select at least one file".into());
        }
        if ids.iter().any(|id| *id >= preview.files.len()) {
            return Err("Invalid file selection".into());
        }
        let mut ids = ids;
        ids.sort_unstable();
        ids.dedup();
        if ids.len() == preview.files.len() {
            None
        } else {
            Some(ids)
        }
    } else {
        let ids = preview
            .files
            .iter()
            .enumerate()
            .filter_map(|(id, file)| file.included.then_some(id))
            .collect::<Vec<_>>();
        if ids.is_empty() {
            return Err("Select at least one file".into());
        }
        if ids.len() == preview.files.len() {
            None
        } else {
            Some(ids)
        }
    };
    let path = if input.destination.trim().is_empty() {
        state.settings.read().download_path.clone()
    } else {
        input.destination
    };
    let mut output = resolve_path(&path);
    if input.create_subfolder.unwrap_or(preview.multi_file) {
        let folder = input
            .folder_name
            .as_deref()
            .filter(|name| !name.is_empty())
            .unwrap_or(&preview.folder_name);
        if !flux_core::safe_folder_name(folder) {
            return Err("Enter a valid subfolder name without path separators".into());
        }
        output.push(folder);
    }
    tokio::fs::create_dir_all(&output)
        .await
        .map_err(|e| format!("Cannot create download folder: {e}"))?;
    let mut initial_peers = magnet_peers(&source);
    if let Some(peers) = &input.initial_peers {
        initial_peers.extend(peers.iter().cloned());
    }
    if let Some(peers) = &preview.peers {
        initial_peers.extend(peers.iter().cloned());
    }
    let initial_peers = parse_initial_peers(&initial_peers);
    let opts = AddTorrentOptions {
        paused: input.paused,
        overwrite: true,
        output_folder: Some(output.to_string_lossy().into_owned()),
        only_files: selected,
        initial_peers: if initial_peers.is_empty() {
            None
        } else {
            Some(initial_peers)
        },
        ..Default::default()
    };
    let result = tokio::time::timeout(
        Duration::from_secs(60),
        state
            .session
            .add_torrent(AddTorrent::from_bytes(bytes), Some(opts)),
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
    torrent_view(&state, id, &handle);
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
            state.transfers.write().remove(&id);
            state.catalogs.write().remove(&id);
            state.peer_samples.write().remove(&id);
            state.file_progress.write().remove(&id);
            state.paused_progress.write().remove(&id);
            state.selection_progress.write().remove(&id);
            let _ = save_meta(&state);
        }
        _ => return Err("Unknown torrent action".into()),
    }
    if action == "start" || action == "pause" {
        state.paused_progress.write().remove(&id);
        state.selection_progress.write().remove(&id);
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
    if handle.with_state(|state| matches!(state, ManagedTorrentState::Initializing(_))) {
        return Err("Wait for file checking to finish before changing the selection".into());
    }
    state
        .session
        .update_only_files(&handle, &files.into_iter().collect::<HashSet<_>>())
        .await
        .map_err(|e| format!("{e:#}"))?;
    state.catalogs.write().remove(&id);
    state.paused_progress.write().remove(&id);
    state.selection_progress.write().remove(&id);
    Ok(())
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
    torrent_view(&state, id, &handle);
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
    let paused = handle.is_paused();
    let only_files = handle.only_files();
    let output = if let Some(path) = state.meta.read().paths.get(&id).cloned() {
        path
    } else {
        Api::new(state.session.clone(), None)
            .api_torrent_details(TorrentIdOrHash::Id(id))
            .map_err(|e| e.to_string())?
            .output_folder
    };
    let initial_peers = handle
        .live()
        .map(|live| {
            live.per_peer_stats_snapshot(Default::default())
                .peers
                .into_keys()
                .filter_map(|addr| addr.parse().ok())
                .take(128)
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    state
        .session
        .delete(TorrentIdOrHash::Id(id), false)
        .await
        .map_err(|e| format!("{e:#}"))?;
    if let Some(transfer) = state.transfers.write().get_mut(&id) {
        transfer.received.last = 0;
        transfer.uploaded.last = 0;
    }
    let opts = AddTorrentOptions {
        paused,
        overwrite: true,
        output_folder: Some(output.clone()),
        only_files: only_files.clone(),
        initial_peers: if initial_peers.is_empty() {
            None
        } else {
            Some(initial_peers.clone())
        },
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
            initial_peers: if initial_peers.is_empty() {
                None
            } else {
                Some(initial_peers)
            },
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
    state.catalogs.write().remove(&id);
    state.paused_progress.write().remove(&id);
    state.selection_progress.write().remove(&id);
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
        defer_writes_up_to: Some(16),
        concurrent_init_limit: Some(1),
        peer_opts: Some(PeerConnectionOptions {
            connect_timeout: Some(Duration::from_secs(4)),
            read_write_timeout: Some(Duration::from_secs(30)),
            keep_alive_interval: Some(Duration::from_secs(60)),
        }),
        ratelimits: limits(&settings),
        ..Default::default()
    };
    let session = tauri::async_runtime::block_on(Session::new_with_opts(
        resolve_path(&settings.download_path),
        opts,
    ))?;
    let daily: DailyDisk = read_json(&config.join("daily.json")).unwrap_or_default();
    let today = Local::now().format("%Y-%m-%d").to_string();
    let state = AppState(Arc::new(AppInner {
        session,
        settings: RwLock::new(settings),
        meta: RwLock::new(read_json(&config.join("library.json")).unwrap_or_default()),
        transfers: RwLock::new(HashMap::new()),
        catalogs: RwLock::new(HashMap::new()),
        peer_samples: RwLock::new(HashMap::new()),
        file_progress: RwLock::new(HashMap::new()),
        paused_progress: RwLock::new(HashMap::new()),
        selection_progress: RwLock::new(HashMap::new()),
        disk: RwLock::new(DiskCache::default()),
        daily: RwLock::new(Daily {
            bytes: if daily.date == today { daily.bytes } else { 0 },
            date: today,
            last_session: 0,
            persisted: Instant::now(),
        }),
        config,
    }));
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
            get_torrent_details,
            get_settings,
            save_settings,
            preview_torrent,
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
                let maintenance = state.0.clone();
                tauri::async_runtime::spawn(async move {
                    loop {
                        let state = maintenance.clone();
                        let _ = tauri::async_runtime::spawn_blocking(move || {
                            refresh_disk(&state);
                            if state.daily.read().persisted.elapsed() >= Duration::from_secs(30) {
                                save_daily(&state);
                            }
                        })
                        .await;
                        tokio::time::sleep(Duration::from_secs(30)).await;
                    }
                });
                tauri::async_runtime::spawn(async move {
                    let handles = session.with_torrents(|iter| {
                        iter.map(|(id, handle)| (id, handle.clone()))
                            .collect::<Vec<_>>()
                    });
                    let mut known = handles
                        .into_iter()
                        .filter_map(|(id, handle)| initially_finished(&handle).then_some(id))
                        .collect::<HashSet<_>>();
                    loop {
                        tokio::time::sleep(Duration::from_secs(2)).await;
                        let handles = session.with_torrents(|iter| {
                            iter.map(|(id, handle)| (id, handle.clone()))
                                .collect::<Vec<_>>()
                        });
                        let completed = handles
                            .into_iter()
                            .filter_map(|(id, handle)| {
                                (is_finished(&handle) && !known.contains(&id))
                                    .then(|| (id, handle.name().unwrap_or_default()))
                            })
                            .collect::<Vec<_>>();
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
