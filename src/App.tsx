import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent, KeyboardEvent as ReactKeyboardEvent } from 'react';
import { ArrowDownToLine, ArrowUpToLine, Check, ChevronDown, CircleHelp, CloudUpload, File, Folder, FolderOpen, Globe2, HardDrive, LoaderCircle, Magnet, Maximize2, Minus, PanelBottom, Pause, Play, Plus, Search, Settings as SettingsIcon, ShieldCheck, Sparkles, Trash2, Wifi, X } from 'lucide-react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { addTorrent, addTracker, getSettings, getSnapshot, isNative, previewTorrent, revealFolder, saveSettings, selectFolder, selectTorrentFile, setFiles, torrentAction } from './bridge';
import { ContextMenu, Details, Dot, Filters, Help, IconButton, Logo, Modal, Toggle, TorrentTable, t } from './components';
import { FilePreviewList } from './AddFiles';
import { defaultSettings } from './types';
import type { Filter, PreviewInput, Settings, Snapshot, Torrent, TorrentPreview } from './types';
import { formatBytes, formatSpeed, isAbsolutePath, outputFile, outputFolder, parseMagnet, progress, validFolderName } from './utils';

const emptySnapshot: Snapshot = { torrents: [], download: 0, upload: 0, dhtNodes: 0, downloadedToday: 0, port: 51413, connected: false };
const filterNames: Record<string, [string, string]> = { all: ['All torrents', 'Все торренты'], downloading: ['Downloading', 'Загружаются'], completed: ['Completed', 'Завершены'], seeding: ['Seeding', 'Раздаются'], paused: ['Paused', 'На паузе'], active: ['Active torrents', 'Активные торренты'], Movies: ['Movies', 'Фильмы'], Music: ['Music', 'Музыка'], Software: ['Software', 'Программы'], Other: ['Other', 'Другое'] };
const detailMinimum = 140;
const detailMaximum = () => Math.max(detailMinimum, window.innerHeight - (window.innerWidth <= 590 ? 315 : 300));
const defaultDetailHeight = () => window.innerWidth <= 590 ? 193 : window.innerHeight <= 720 ? 187 : 230;
const savedDetailHeight = () => { try { const value = Number(localStorage.getItem('flux-details-height')); return Number.isFinite(value) && value >= detailMinimum ? value : null; } catch { return null; } };
const clampDetailHeight = (value: number) => Math.max(detailMinimum, Math.min(detailMaximum(), value));

export default function App() {
  const [snapshot, setSnapshot] = useState<Snapshot>(emptySnapshot);
  const [settings, setSettings] = useState<Settings>(defaultSettings);
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('added');
  const [selected, setSelected] = useState<string | null>(null);
  const [checked, setChecked] = useState<string[]>([]);
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [savedHeight] = useState(savedDetailHeight);
  const [detailsHeight, setDetailsHeight] = useState(() => clampDetailHeight(savedHeight ?? defaultDetailHeight()));
  const detailsManual = useRef(savedHeight !== null);
  const resizeDrag = useRef<{ y: number; height: number } | null>(null);
  const [resizing, setResizing] = useState(false);
  const [modal, setModal] = useState<'add' | 'settings' | 'help' | 'remove' | null>(null);
  const [addTab, setAddTab] = useState<'file' | 'magnet' | 'url'>('file');
  const [toast, setToast] = useState<{ message: string; kind: 'success' | 'error' | 'info' } | null>(null);
  const [context, setContext] = useState<{ id: string; x: number; y: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [removeIds, setRemoveIds] = useState<string[]>([]);
  const [deleteFiles, setDeleteFiles] = useState(false);
  const [file, setFile] = useState<{ name: string; path?: string; bytes?: number[]; size?: number } | null>(null);
  const [link, setLink] = useState('');
  const [destination, setDestination] = useState(defaultSettings.downloadPath);
  const [autoStart, setAutoStart] = useState(true);
  const [preview, setPreview] = useState<TorrentPreview | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [selectedFiles, setSelectedFiles] = useState<number[]>([]);
  const [createSubfolder, setCreateSubfolder] = useState(false);
  const [folderName, setFolderName] = useState('');
  const previewRequest = useRef(0);
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [settingsTab, setSettingsTab] = useState('general');
  const [settingsDraft, setSettingsDraft] = useState<Settings>(defaultSettings);
  const [maximized, setMaximized] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragCount = useRef(0);
  const initialHandled = useRef(false);
  const torrentHistory = useRef<Record<string, { down: number[]; up: number[] }>>({});
  const refreshPromise = useRef<Promise<void> | null>(null);
  const refreshAgain = useRef(false);
  const native = isNative();

  const notify = useCallback((message: string, kind: 'success' | 'error' | 'info' = 'success') => {
    setToast({ message, kind });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4200);
  }, []);

  const refresh = useCallback((queue = false): Promise<void> => {
    if (refreshPromise.current) { if (queue) refreshAgain.current = true; return refreshPromise.current; }
    const task = (async () => {
      try {
        do {
          refreshAgain.current = false;
          const value = await getSnapshot();
          if (isNative()) {
            const active = new Set(value.torrents.map(torrent => torrent.id));
            for (const id of Object.keys(torrentHistory.current)) if (!active.has(id)) delete torrentHistory.current[id];
            for (const torrent of value.torrents) {
              const previous = torrentHistory.current[torrent.id] || { down: [], up: [] };
              torrentHistory.current[torrent.id] = { down: [...previous.down, torrent.down].slice(-30), up: [...previous.up, torrent.up].slice(-30) };
            }
          }
          setSnapshot(value);
          setSelected(previous => previous && value.torrents.some(item => item.id === previous) ? previous : value.torrents[0]?.id || null);
        } while (refreshAgain.current);
      } catch (error) { notify(error instanceof Error ? error.message : String(error), 'error'); }
      finally { refreshPromise.current = null; }
    })();
    refreshPromise.current = task;
    return task;
  }, [notify]);

  useEffect(() => {
    void refresh();
    getSettings().then(value => { setSettings(value); setSettingsDraft(value); setDestination(value.downloadPath); setAutoStart(value.autoStart); }).catch(error => notify(String(error), 'error'));
    const interval = setInterval(() => { void refresh(); }, 2000);
    return () => clearInterval(interval);
  }, [refresh, notify]);
  useEffect(() => { document.documentElement.lang = settings.language; }, [settings.language]);
  useEffect(() => {
    if (!native) return;
    const window = getCurrentWindow();
    const update = () => { void window.isMaximized().then(setMaximized).catch(() => {}); };
    update();
    let active = true;
    let unlisten: (() => void) | undefined;
    void window.onResized(update).then(fn => { if (active) unlisten = fn; else fn(); }).catch(() => {});
    return () => { active = false; unlisten?.(); };
  }, [native]);

  const resetPreview = useCallback(() => { previewRequest.current++; setPreview(null); setPreviewBusy(false); setSelectedFiles([]); setCreateSubfolder(false); setFolderName(''); }, []);
  const openAdd = useCallback((tab: 'file' | 'magnet' | 'url' = 'file') => {
    resetPreview(); setAddTab(tab); setFormError(''); setFile(null); setLink(''); setModal('add'); setDestination(settings.downloadPath); setAutoStart(settings.autoStart);
  }, [settings, resetPreview]);
  const loadPreview = useCallback(async (input: PreviewInput) => {
    const request = ++previewRequest.current;
    setPreviewBusy(true); setFormError(''); setPreview(null); setSelectedFiles([]); setFolderName(''); setCreateSubfolder(false);
    try {
      const value = await previewTorrent(input);
      if (request !== previewRequest.current) return;
      setPreview(value); setSelectedFiles(value.files.map((file, index) => file.included ? index : -1).filter(index => index >= 0)); setFolderName(value.folderName); setCreateSubfolder(value.multiFile);
    } catch (error) { if (request === previewRequest.current) setFormError(error instanceof Error ? error.message : String(error)); }
    finally { if (request === previewRequest.current) setPreviewBusy(false); }
  }, []);
  useEffect(() => {
    if (modal === 'add' && addTab === 'file' && file) void loadPreview({ source: file.path || '', bytes: file.bytes });
  }, [modal, addTab, file, loadPreview]);
  useEffect(() => {
    const resize = () => setDetailsHeight(previous => detailsManual.current ? clampDetailHeight(previous) : clampDetailHeight(defaultDetailHeight()));
    window.addEventListener('resize', resize); return () => window.removeEventListener('resize', resize);
  }, []);
  const persistDetailsHeight = (height: number) => { detailsManual.current = true; try { localStorage.setItem('flux-details-height', String(height)); } catch { /* private browsing */ } };
  useEffect(() => {
    if (!isNative()) return;
    const handle = (inputs: string[]) => {
      const input = inputs[0]; if (!input) return;
      if (/^magnet:/i.test(input)) { openAdd('magnet'); setLink(input); }
      else if (/^https?:\/\//i.test(input)) { openAdd('url'); setLink(input); }
      else { openAdd('file'); setFile({ name: input.split(/[\\/]/).pop() || 'Torrent file', path: input }); }
    };
    if (!initialHandled.current) { initialHandled.current = true; void invoke<string[]>('initial_inputs').then(handle).catch(() => {}); }
    let unlisten: (() => void) | undefined;
    let active = true;
    void listen<string[]>('flux://open', event => handle(event.payload)).then(fn => { if (active) unlisten = fn; else fn(); });
    return () => { active = false; unlisten?.(); };
  }, [openAdd]);
  useEffect(() => {
    if (!native) return;
    let active = true; let unlisten: (() => void) | undefined;
    void getCurrentWebview().onDragDropEvent(event => {
      const payload = event.payload;
      if (payload.type === 'enter') setDragging(true);
      if (payload.type === 'leave') setDragging(false);
      if (payload.type === 'drop') {
        setDragging(false); dragCount.current = 0;
        const path = payload.paths.find(value => value.toLowerCase().endsWith('.torrent')) || payload.paths[0];
        if (path) { openAdd('file'); setFile({ name: path.split(/[\\/]/).pop() || 'Torrent file', path }); }
      }
    }).then(fn => { if (active) unlisten = fn; else fn(); }).catch(() => {});
    return () => { active = false; unlisten?.(); };
  }, [native, openAdd]);
  useEffect(() => { setChecked([]); }, [filter, search]);

  const openSettings = useCallback(() => { setSettingsDraft({ ...settings }); setSettingsTab('general'); setModal('settings'); }, [settings]);
  const openRemove = useCallback((ids: string[]) => { if (!ids.length) return; setRemoveIds(ids); setDeleteFiles(false); setModal('remove'); }, []);
  const action = useCallback(async (ids: string[], action: 'pause' | 'start') => {
    if (!ids.length) return;
    try { await Promise.all(ids.map(id => torrentAction(id, action))); await refresh(true); notify(action === 'pause' ? t(settings, 'Torrent paused.', 'Торрент приостановлен.') : t(settings, 'Torrent started.', 'Торрент запущен.')); }
    catch (error) { notify(error instanceof Error ? error.message : String(error), 'error'); }
  }, [refresh, notify, settings]);
  const actionIds = checked.length ? checked : selected ? [selected] : [];
  const selectedTorrent = snapshot.torrents.find(item => item.id === selected);
  const actionTorrents = snapshot.torrents.filter(item => actionIds.includes(item.id));
  const canStart = actionTorrents.some(item => item.status === 'paused' || item.status === 'error' || item.status === 'completed');
  const canPause = actionTorrents.some(item => item.status === 'downloading' || item.status === 'seeding');
  const onFolder = useCallback(async (torrent?: Torrent) => {
    if (!torrent) return;
    try { await revealFolder(torrent.savePath); }
    catch (error) { notify(error instanceof Error ? error.message : String(error), 'info'); }
  }, [notify]);
  const copyMagnet = useCallback(async (torrent?: Torrent) => {
    if (!torrent) return;
    try { await navigator.clipboard.writeText(`magnet:?xt=urn:btih:${torrent.hash}&dn=${encodeURIComponent(torrent.name)}`); notify(t(settings, 'Magnet link copied to clipboard.', 'Magnet-ссылка скопирована.')); }
    catch { notify(t(settings, 'Clipboard access is not available in this browser.', 'Буфер обмена недоступен в браузере.'), 'error'); }
  }, [notify, settings]);

  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      const meta = event.metaKey || event.ctrlKey;
      if (event.key === 'Escape') { setModal(null); setContext(null); }
      if (meta && (event.key.toLowerCase() === 'k' || event.key.toLowerCase() === 'f')) { event.preventDefault(); searchRef.current?.focus(); }
      if (meta && event.key.toLowerCase() === 'o') { event.preventDefault(); openAdd('file'); }
      if (meta && event.key.toLowerCase() === 'u') { event.preventDefault(); openAdd('magnet'); }
      if (meta && event.key === ',') { event.preventDefault(); openSettings(); }
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || modal) return;
      if (event.code === 'Space' && selectedTorrent) { event.preventDefault(); if (selectedTorrent.status !== 'checking') void action([selectedTorrent.id], selectedTorrent.status === 'paused' || selectedTorrent.status === 'error' || selectedTorrent.status === 'completed' ? 'start' : 'pause'); }
      if (event.key === 'Delete' && actionIds.length) { event.preventDefault(); openRemove(actionIds); }
    };
    window.addEventListener('keydown', handle); return () => window.removeEventListener('keydown', handle);
  }, [modal, selectedTorrent, actionIds, action, openAdd, openSettings, openRemove]);

  const acceptFile = async (picked: globalThis.File) => {
    resetPreview(); setFormError('');
    if (picked.size > 16 * 1024 * 1024) { setFile(null); setFormError(t(settings, 'Torrent files must be smaller than 16 MB.', 'Размер .torrent-файла не должен превышать 16 МБ.')); return; }
    try { const bytes = Array.from(new Uint8Array(await picked.arrayBuffer())); setFile({ name: picked.name, bytes, size: picked.size }); }
    catch (error) { setFile(null); setFormError(error instanceof Error ? error.message : String(error)); }
  };
  const pickFile = async () => {
    if (native) { try { const picked = await selectTorrentFile(); if (picked) { resetPreview(); setFormError(''); setFile(picked); } } catch (error) { setFormError(String(error)); } }
    else fileRef.current?.click();
  };
  const submitAdd = async () => {
    setFormError('');
    try {
      if (addTab === 'file' && !file) throw new Error(t(settings, 'Choose a .torrent file to continue.', 'Выберите .torrent-файл, чтобы продолжить.'));
      if (addTab !== 'file' && !link.trim()) throw new Error(t(settings, 'Enter a link to continue.', 'Введите ссылку, чтобы продолжить.'));
      if (addTab === 'magnet') parseMagnet(link);
      if (addTab === 'url' && !/^https?:\/\//i.test(link.trim())) throw new Error(t(settings, 'Enter a valid HTTP or HTTPS URL.', 'Введите корректный HTTP или HTTPS URL.'));
      if (native && addTab !== 'file' && !preview) { await loadPreview({ source: link.trim() }); return; }
      if (addTab === 'file' && !preview) { if (previewBusy) return; throw new Error(t(settings, 'Choose a valid .torrent file to continue.', 'Выберите корректный .torrent-файл, чтобы продолжить.')); }
      if (preview && !selectedFiles.length) throw new Error(t(settings, 'Select at least one file.', 'Выберите хотя бы один файл.'));
      if (!destination.trim()) throw new Error(t(settings, 'Choose a download folder.', 'Выберите папку для загрузки.'));
      if (native && !isAbsolutePath(destination.trim())) throw new Error(t(settings, 'Enter an absolute folder path or use Browse.', 'Укажите полный путь к папке или нажмите «Обзор».'));
      if (createSubfolder && !validFolderName(folderName)) throw new Error(t(settings, 'Enter a valid subfolder name without path separators.', 'Укажите корректное имя подпапки без разделителей пути.'));
      setBusy(true);
      const torrent = await addTorrent({ source: addTab === 'file' ? file?.path || '' : link.trim(), destination: destination.trim(), paused: !autoStart, bytes: addTab === 'file' ? file?.bytes : preview?.bytes, createSubfolder, folderName: createSubfolder ? folderName : undefined, selectedFiles: preview ? selectedFiles : undefined, initialPeers: preview?.peers });
      await refresh(true); setSelected(torrent.id); setFilter('all'); setSearch(''); setModal(null); setDetailsOpen(true);
      notify(native ? t(settings, 'Torrent added to your library.', 'Торрент добавлен в библиотеку.') : t(settings, 'Added to demo library. Use the desktop app to download.', 'Добавлено в демо. Для загрузки используйте настольное приложение.'), native ? 'success' : 'info');
    } catch (error) { setFormError(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  };
  const remove = async () => {
    setBusy(true);
    try { for (const id of removeIds) await torrentAction(id, 'remove', deleteFiles); setChecked([]); setModal(null); await refresh(true); notify(t(settings, 'Torrent removed from your library.', 'Торрент удалён из библиотеки.')); }
    catch (error) { notify(error instanceof Error ? error.message : String(error), 'error'); }
    finally { setBusy(false); }
  };
  const save = async () => {
    if (settingsDraft.port < 1024 || settingsDraft.port > 65534) { notify(t(settings, 'Port must be between 1024 and 65534.', 'Порт должен быть от 1024 до 65534.'), 'error'); return; }
    if (settingsDraft.downloadLimit < 0 || settingsDraft.uploadLimit < 0 || settingsDraft.downloadLimit > 4095 || settingsDraft.uploadLimit > 4095) { notify(t(settings, 'Speed limits must be between 0 and 4095 MB/s.', 'Лимиты скорости должны быть от 0 до 4095 МБ/с.'), 'error'); return; }
    try { await saveSettings(settingsDraft); setSettings(settingsDraft); setModal(null); await refresh(true); notify(t(settings, 'Settings saved.', 'Настройки сохранены.')); }
    catch (error) { notify(String(error), 'error'); }
  };
  const drop = (event: DragEvent) => { event.preventDefault(); if (native) return; setDragging(false); dragCount.current = 0; const picked = event.dataTransfer.files[0]; if (picked) { openAdd('file'); void acceptFile(picked); } };
  const onContextAction = (id: string, actionName: string) => {
    const torrent = snapshot.torrents.find(item => item.id === id); setContext(null);
    if (actionName === 'remove') openRemove([id]); else if (actionName === 'folder') void onFolder(torrent); else if (actionName === 'copy') void copyMagnet(torrent); else void action([id], actionName as 'pause' | 'start');
  };
  const visible = useMemo(() => snapshot.torrents.filter(torrent => (filter === 'all' || (filter === 'completed' ? torrent.status === 'completed' || torrent.status === 'seeding' : filter === 'active' ? torrent.status === 'downloading' || torrent.status === 'seeding' || torrent.status === 'checking' : torrent.status === filter || torrent.category === filter)) && `${torrent.name} ${torrent.category}`.toLowerCase().includes(search.toLowerCase())).sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name) : sort === 'size' ? b.size - a.size : sort === 'progress' ? progress(b) - progress(a) : new Date(b.added).getTime() - new Date(a.added).getTime()), [snapshot.torrents, filter, search, sort]);
  const title = filterNames[filter] || filterNames.all;
  const toggleFullscreen = () => { if (document.fullscreenElement) void document.exitFullscreen(); else if (document.documentElement.requestFullscreen) void document.documentElement.requestFullscreen().catch(() => notify(t(settings, 'Fullscreen is not available in this preview.', 'Полноэкранный режим недоступен в предпросмотре.'), 'info')); else notify(t(settings, 'Fullscreen is not available in this preview.', 'Полноэкранный режим недоступен в предпросмотре.'), 'info'); };
  const resizeByKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = clampDetailHeight(event.key === 'Home' ? detailMinimum : event.key === 'End' ? detailMaximum() : detailsHeight + (event.key === 'ArrowUp' ? 28 : -28));
    setDetailsHeight(next); persistDetailsHeight(next);
  };

  return <div className={`app ${resizing ? 'resizing' : ''}`} onDragEnter={event => { if (!native && event.dataTransfer.types.includes('Files')) { event.preventDefault(); dragCount.current++; setDragging(true); } }} onDragOver={event => event.preventDefault()} onDragLeave={event => { if (!native && event.dataTransfer.types.includes('Files')) { dragCount.current--; if (dragCount.current <= 0) setDragging(false); } }} onDrop={drop}>
    <header className="titlebar" onDoubleClick={event => { if (native && !(event.target as HTMLElement).closest('button')) void getCurrentWindow().toggleMaximize(); }}>
      <div className="title-brand" data-tauri-drag-region><Logo /><span className="title-version">1.0</span></div><div className="title-drag-area" data-tauri-drag-region />
      <div className="title-actions"><IconButton title={t(settings, 'Help & shortcuts', 'Помощь и горячие клавиши')} onClick={() => setModal('help')}><CircleHelp size={18} /></IconButton>{native ? <div className="window-controls"><IconButton title={t(settings, 'Minimize', 'Свернуть')} onClick={() => void getCurrentWindow().minimize()}><Minus size={16} /></IconButton><IconButton title={t(settings, maximized ? 'Restore' : 'Maximize', maximized ? 'Восстановить' : 'Развернуть')} onClick={() => void getCurrentWindow().toggleMaximize()}>{maximized ? <svg viewBox="0 0 18 18" width="16" height="16" fill="none" aria-hidden="true"><path d="M6 2.75h8.25V11M3 6h8.25v8.25H3V6Z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" /></svg> : <svg viewBox="0 0 18 18" width="16" height="16" fill="none" aria-hidden="true"><rect x="3.25" y="3.25" width="11.5" height="11.5" rx="1" stroke="currentColor" strokeWidth="1.3" /></svg>}</IconButton><IconButton title={t(settings, 'Close', 'Закрыть')} className="window-close" onClick={() => void getCurrentWindow().close()}><X size={17} /></IconButton></div> : <IconButton title={t(settings, 'Toggle fullscreen', 'Полноэкранный режим')} onClick={toggleFullscreen}><Maximize2 size={16} /></IconButton>}</div>
    </header>

    <main className="workspace"><h1 className="sr-only">{t(settings, title[0], title[1])}</h1>
      <div className="toolbar"><div className="toolbar-main"><button className="button primary add-button" onClick={() => openAdd('file')}><Plus size={19} strokeWidth={2.2} />{t(settings, 'Add torrent', 'Добавить торрент')}</button><button className="button magnet-button" aria-label={t(settings, 'Add magnet', 'Добавить magnet')} onClick={() => openAdd('magnet')}><Magnet size={18} strokeWidth={1.8} /><span>{t(settings, 'Add magnet', 'Добавить magnet')}</span></button><span className="toolbar-divider" /><div className="transfer-actions"><IconButton title={t(settings, 'Start selected', 'Запустить выбранное')} onClick={() => void action(actionIds, 'start')} disabled={!canStart}><Play size={18} strokeWidth={1.8} /></IconButton><IconButton title={t(settings, 'Pause selected', 'Приостановить выбранное')} onClick={() => void action(actionIds, 'pause')} disabled={!canPause}><Pause size={18} strokeWidth={1.8} /></IconButton><IconButton title={t(settings, 'Remove selected', 'Удалить выбранное')} className="remove-action" onClick={() => openRemove(actionIds)} disabled={!actionIds.length}><Trash2 size={18} strokeWidth={1.8} /></IconButton></div><span className="toolbar-divider secondary-divider" /><div className="view-actions"><IconButton title={t(settings, 'Open folder', 'Открыть папку')} onClick={() => void onFolder(selectedTorrent)} disabled={!selectedTorrent}><FolderOpen size={19} strokeWidth={1.7} /></IconButton><IconButton title={t(settings, 'Toggle torrent details', 'Показать или скрыть детали')} className={detailsOpen ? 'is-active' : ''} pressed={detailsOpen} onClick={() => setDetailsOpen(!detailsOpen)}><PanelBottom size={18} strokeWidth={1.7} /></IconButton></div></div>
        <div className="toolbar-tools"><div className="search-box"><Search size={17} strokeWidth={1.8} /><input ref={searchRef} value={search} onChange={event => setSearch(event.target.value)} placeholder={t(settings, 'Search torrents...', 'Поиск торрентов...')} aria-label={t(settings, 'Search torrents', 'Поиск торрентов')} />{search ? <button aria-label={t(settings, 'Clear search', 'Очистить поиск')} onClick={() => setSearch('')}><X size={15} /></button> : <kbd>Ctrl K</kbd>}</div><IconButton title={t(settings, 'Settings', 'Настройки')} className="settings-button" onClick={openSettings}><SettingsIcon size={20} strokeWidth={1.7} /></IconButton></div>
      </div>
      <Filters filter={filter} setFilter={setFilter} torrents={snapshot.torrents} settings={settings} sort={sort} setSort={setSort} />
      <TorrentTable torrents={visible} selected={selected} checked={checked} setSelected={id => { setSelected(id); setDetailsOpen(true); }} setChecked={setChecked} onContext={(id, x, y) => setContext({ id, x, y })} sort={sort} setSort={setSort} settings={settings} onAdd={() => openAdd('file')} onFolder={torrent => void onFolder(torrent)} filtered={Boolean(search || filter !== 'all')} />
      {detailsOpen && selectedTorrent && <div className="details-shell" style={{ height: detailsHeight, flexBasis: detailsHeight }}><div className="details-resizer" role="separator" aria-label={t(settings, 'Resize torrent details', 'Изменить высоту панели деталей')} title={t(settings, 'Drag to resize; double-click to reset', 'Потяните для изменения высоты; двойной клик — сброс')} aria-orientation="horizontal" aria-valuemin={detailMinimum} aria-valuemax={detailMaximum()} aria-valuenow={detailsHeight} tabIndex={0} onKeyDown={resizeByKey} onPointerDown={event => { if (event.button !== 0) return; event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); resizeDrag.current = { y: event.clientY, height: detailsHeight }; setResizing(true); }} onPointerMove={event => { if (resizeDrag.current) setDetailsHeight(clampDetailHeight(resizeDrag.current.height + resizeDrag.current.y - event.clientY)); }} onPointerUp={event => { if (resizeDrag.current) { const height = clampDetailHeight(resizeDrag.current.height + resizeDrag.current.y - event.clientY); setDetailsHeight(height); persistDetailsHeight(height); resizeDrag.current = null; setResizing(false); if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); } }} onPointerCancel={() => { if (resizeDrag.current) persistDetailsHeight(detailsHeight); resizeDrag.current = null; setResizing(false); }} onDoubleClick={() => { const next = clampDetailHeight(defaultDetailHeight()); setDetailsHeight(next); persistDetailsHeight(next); }}><span /></div><Details torrent={selectedTorrent} settings={settings} native={native} history={native ? (selected ? torrentHistory.current[selected] ?? { down: [], up: [] } : undefined) : undefined} onClose={() => setDetailsOpen(false)} onFolder={() => void onFolder(selectedTorrent)} onCopy={() => void copyMagnet(selectedTorrent)} onFiles={ids => { if (selected) return setFiles(selected, ids).then(() => refresh(true)).catch(error => notify(String(error), 'error')); }} onTracker={url => { if (selected) return addTracker(selected, url).then(() => { void refresh(true); notify(t(settings, 'Tracker added.', 'Трекер добавлен.')); }).catch(error => notify(String(error), 'error')); }} /></div>}
    </main>

    <footer className="statusbar"><div className="connection-status"><span className={`connection-state ${snapshot.connected ? 'online' : ''}`}><Dot />{native ? t(settings, 'Engine ready', 'Движок готов') : snapshot.connected ? t(settings, 'Connected', 'Подключено') : t(settings, 'Connecting', 'Подключение')}</span><span className="status-divider" /><span className="dht-status">DHT: <strong>{snapshot.dhtNodes} {t(settings, 'nodes', 'узлов')}</strong></span><span className="status-divider dht-divider" /><span className="port-status">{t(settings, 'Port', 'Порт')}: <strong>{snapshot.port}</strong></span>{snapshot.diskFree !== undefined && <><span className="status-divider disk-divider" /><span className="disk-status"><HardDrive size={14} />{formatBytes(snapshot.diskFree)} {t(settings, 'free', 'свободно')}</span></>}</div><div className="transfer-status"><span className="status-download"><ArrowDownToLine size={15} />{formatSpeed(snapshot.download)}</span><span className="status-upload"><ArrowUpToLine size={15} />{formatSpeed(snapshot.upload)}</span><span className="status-divider" /><span className="demo-label">{native ? t(settings, 'Rust engine', 'Движок Rust') : t(settings, 'Demo mode', 'Демо-режим')}</span><span className="status-version">v1.0.0</span></div></footer>

    {context && snapshot.torrents.find(item => item.id === context.id) && <ContextMenu {...context} torrent={snapshot.torrents.find(item => item.id === context.id)!} settings={settings} onClose={() => setContext(null)} onAction={actionName => onContextAction(context.id, actionName)} />}
    {dragging && <div className="drag-overlay"><div><CloudUpload size={42} strokeWidth={1.6} /><h2>{t(settings, 'Drop to add your torrent', 'Перетащите, чтобы добавить торрент')}</h2><p>.torrent</p></div></div>}

    {modal === 'add' && <Modal title={t(settings, 'Add a torrent', 'Добавить торрент')} subtitle={t(settings, 'Choose what to download and where to save it.', 'Выберите, что скачать и куда сохранить.')} icon={<Plus size={23} />} onClose={() => setModal(null)} className="add-modal">
      <div className="modal-tabs">{([{ id: 'file', label: t(settings, 'Torrent file', 'Торрент-файл'), icon: File }, { id: 'magnet', label: t(settings, 'Magnet link', 'Magnet-ссылка'), icon: Magnet }, { id: 'url', label: 'URL', icon: Globe2 }] as const).map(item => <button key={item.id} className={addTab === item.id ? 'active' : ''} onClick={() => { if (addTab !== item.id) { setAddTab(item.id); setFile(null); setLink(''); setFormError(''); resetPreview(); } }}><item.icon size={17} />{item.label}</button>)}</div>
      <div className="modal-body add-body">
        {addTab === 'file' ? <><input ref={fileRef} type="file" accept=".torrent" hidden onChange={event => { const picked = event.target.files?.[0]; if (picked) void acceptFile(picked); event.target.value = ''; }} /><button type="button" data-autofocus className={`drop-zone ${file ? 'has-file' : ''}`} onClick={() => void pickFile()} onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); event.stopPropagation(); if (native) return; setDragging(false); dragCount.current = 0; const picked = event.dataTransfer.files[0]; if (picked) void acceptFile(picked); }}><span>{file ? <File size={25} strokeWidth={1.6} /> : <CloudUpload size={29} strokeWidth={1.6} />}</span><div><strong>{file ? file.name : t(settings, 'Drop a .torrent file here', 'Перетащите .torrent-файл сюда')}</strong><p>{file ? t(settings, 'Click to choose another file', 'Нажмите, чтобы выбрать другой файл') : <>{t(settings, 'or', 'или')} <b>{t(settings, 'browse files', 'выберите файл')}</b></>}</p></div><small>{file?.size ? formatBytes(file.size) : !file ? t(settings, 'Up to 16 MB', 'До 16 МБ') : ''}</small></button></> : <div className="link-field"><label htmlFor="torrent-link">{addTab === 'magnet' ? t(settings, 'Magnet link or info hash', 'Magnet-ссылка или info hash') : t(settings, 'Torrent URL', 'URL торрент-файла')}</label><textarea id="torrent-link" value={link} onChange={event => { setLink(event.target.value); resetPreview(); setFormError(''); }} placeholder={addTab === 'magnet' ? 'magnet:?xt=urn:btih:...' : 'https://example.com/file.torrent'} rows={2} autoFocus /><p>{addTab === 'magnet' ? t(settings, 'Load metadata to see the files and their sizes before adding.', 'Загрузите метаданные, чтобы увидеть файлы и их размер до добавления.') : t(settings, 'Load the .torrent file to see what will be downloaded.', 'Загрузите .torrent-файл, чтобы увидеть, что будет скачано.')}</p></div>}
        {previewBusy && <div className="preview-loading" role="status"><LoaderCircle className="spin" size={17} />{t(settings, 'Reading torrent metadata…', 'Чтение метаданных торрента…')}</div>}
        {preview && <><div className="metadata-summary"><div><span>{t(settings, 'Torrent', 'Торрент')}</span><strong title={preview.name}>{preview.name}</strong></div><div><span>{t(settings, 'Total size', 'Общий размер')}</span><strong>{formatBytes(preview.size)}</strong></div></div><FilePreviewList files={preview.files} selected={selectedFiles} onChange={setSelectedFiles} settings={settings} destination={destination} createSubfolder={createSubfolder} folderName={folderName} /></>}
        {!preview && addTab !== 'file' && !previewBusy && <div className="metadata-note"><CircleHelp size={16} /><span>{native ? t(settings, 'The file list and size will appear after metadata is loaded.', 'Список файлов и размер появятся после загрузки метаданных.') : t(settings, 'Demo mode: links do not download metadata. Select a .torrent file to preview its contents.', 'Демо-режим: ссылки не загружают метаданные. Выберите .torrent-файл, чтобы увидеть содержимое.')}</span></div>}
        <label className="field-label" htmlFor="destination">{t(settings, 'Save to', 'Сохранить в')}</label><div className="path-input"><Folder size={18} /><input id="destination" value={destination} onChange={event => setDestination(event.target.value)} /><button type="button" onClick={async () => { const folder = await selectFolder(); if (folder) setDestination(folder); else if (!native) notify(t(settings, 'Edit the path above. Folder browsing is available in the desktop app.', 'Измените путь выше. Выбор папки доступен в настольном приложении.'), 'info'); }}>{t(settings, 'Browse', 'Обзор')}</button></div>
        <div className="folder-option"><label><input type="checkbox" checked={createSubfolder} disabled={!preview} onChange={event => setCreateSubfolder(event.target.checked)} /><span>{t(settings, 'Create subfolder', 'Создать подпапку')}</span></label>{createSubfolder && <input aria-label={t(settings, 'Subfolder name', 'Имя подпапки')} value={folderName} onChange={event => setFolderName(event.target.value)} />}</div>
        <div className="destination-preview"><FolderOpen size={16} /><div><span>{t(settings, 'Download folder', 'Папка загрузки')}</span><strong title={outputFolder(destination, createSubfolder, folderName)}>{outputFolder(destination, createSubfolder, folderName) || t(settings, 'Choose a folder', 'Выберите папку')}</strong><small>{createSubfolder ? t(settings, 'The subfolder will be created if it does not exist.', 'Подпапка будет создана, если её ещё нет.') : t(settings, 'No torrent-name subfolder; paths from the file list are preserved.', 'Без отдельной папки торрента; вложенные пути файлов сохраняются.')}</small>{preview && !preview.multiFile && <small title={outputFile(destination, createSubfolder, folderName, preview.files[0]?.name || '')}>{t(settings, 'File:', 'Файл:')} {outputFile(destination, createSubfolder, folderName, preview.files[0]?.name || '')}</small>}</div></div>
        <div className="toggle-row add-start"><div><strong>{t(settings, 'Start downloading immediately', 'Начать загрузку сразу')}</strong><span>{t(settings, 'Existing files are checked before downloading.', 'Перед загрузкой существующие файлы проверяются.')}</span></div><Toggle checked={autoStart} onChange={setAutoStart} label={t(settings, 'Start downloading immediately', 'Начать загрузку сразу')} /></div>
        {formError && <div className="form-error" role="alert">{formError}</div>}
      </div>
      <div className="modal-footer"><button className="button secondary" onClick={() => setModal(null)}>{t(settings, 'Cancel', 'Отмена')}</button><button className="button primary" disabled={busy || previewBusy || (addTab === 'file' && (!file || !preview)) || (addTab !== 'file' && !link.trim()) || Boolean(preview && !selectedFiles.length)} onClick={() => void submitAdd()}>{busy || previewBusy ? <LoaderCircle className="spin" size={17} /> : native && addTab !== 'file' && !preview ? <Search size={17} /> : <Plus size={17} />}{previewBusy ? t(settings, 'Loading…', 'Загрузка…') : native && addTab !== 'file' && !preview ? t(settings, 'Load file list', 'Показать файлы') : t(settings, 'Add torrent', 'Добавить торрент')}</button></div>
    </Modal>}

    {modal === 'settings' && <Modal title={t(settings, 'Settings', 'Настройки')} subtitle={t(settings, 'Manage downloads and connection settings.', 'Настройте загрузки и соединение.')} icon={<SettingsIcon size={23} />} onClose={() => setModal(null)} className="settings-modal">
      <div className="modal-tabs">{[{ id: 'general', label: t(settings, 'General', 'Общее'), icon: SettingsIcon }, { id: 'connection', label: t(settings, 'Connection', 'Соединение'), icon: Wifi }, { id: 'appearance', label: t(settings, 'Appearance', 'Внешний вид'), icon: Sparkles }].map(item => <button key={item.id} className={settingsTab === item.id ? 'active' : ''} onClick={() => setSettingsTab(item.id)}><item.icon size={17} />{item.label}</button>)}</div>
      <div className="modal-body settings-body">{settingsTab === 'general' && <><label className="field-label" htmlFor="settings-path">{t(settings, 'Default download folder', 'Папка загрузок по умолчанию')}</label><div className="path-input"><Folder size={18} /><input id="settings-path" value={settingsDraft.downloadPath} onChange={event => setSettingsDraft({ ...settingsDraft, downloadPath: event.target.value })} /><button onClick={async () => { const folder = await selectFolder(); if (folder) setSettingsDraft({ ...settingsDraft, downloadPath: folder }); else if (!native) notify(t(settings, 'Edit the path above. Folder browsing is available in the desktop app.', 'Измените путь выше. Выбор папки доступен в настольном приложении.'), 'info'); }}>{t(settings, 'Browse', 'Обзор')}</button></div><div className="settings-limits"><label>{t(settings, 'Download limit', 'Лимит загрузки')}<div><input type="number" min="0" max="4095" value={settingsDraft.downloadLimit} onChange={event => setSettingsDraft({ ...settingsDraft, downloadLimit: Number(event.target.value) })} /><span>MB/s</span></div></label><label>{t(settings, 'Upload limit', 'Лимит отдачи')}<div><input type="number" min="0" max="4095" value={settingsDraft.uploadLimit} onChange={event => setSettingsDraft({ ...settingsDraft, uploadLimit: Number(event.target.value) })} /><span>MB/s</span></div></label></div><p className="field-hint">{t(settings, 'Set to 0 for unlimited speed.', 'Укажите 0 для неограниченной скорости.')}</p><div className="toggle-row"><div><strong>{t(settings, 'Start torrents automatically', 'Автоматически запускать торренты')}</strong><span>{t(settings, 'Begin downloading as soon as you add a torrent.', 'Начинать загрузку сразу после добавления торрента.')}</span></div><Toggle checked={settingsDraft.autoStart} onChange={autoStart => setSettingsDraft({ ...settingsDraft, autoStart })} label={t(settings, 'Start torrents automatically', 'Автоматически запускать торренты')} /></div><div className="toggle-row"><div><strong>{t(settings, 'Desktop notifications', 'Уведомления на рабочем столе')}</strong><span>{t(settings, 'Get notified when downloads finish.', 'Получать уведомления о завершении загрузок.')}</span></div><Toggle checked={settingsDraft.notifications} onChange={notifications => setSettingsDraft({ ...settingsDraft, notifications })} label={t(settings, 'Desktop notifications', 'Уведомления на рабочем столе')} /></div></>}
        {settingsTab === 'connection' && <><label className="field-label" htmlFor="port">{t(settings, 'Listening port', 'Порт прослушивания')}</label><div className="path-input"><input id="port" type="number" min="1024" max="65534" value={settingsDraft.port} onChange={event => setSettingsDraft({ ...settingsDraft, port: Number(event.target.value) })} /><span>TCP / UDP</span></div><p className="field-hint">{t(settings, 'Connection changes apply after restarting Flux.', 'Изменения соединения вступают в силу после перезапуска Flux.')}</p><div className="toggle-row"><div><strong>{t(settings, 'Distributed Hash Table (DHT)', 'Распределённая хеш-таблица (DHT)')}</strong><span>{t(settings, 'Find peers without a central tracker.', 'Находить пиры без центрального трекера.')}</span></div><Toggle checked={settingsDraft.dht} onChange={dht => setSettingsDraft({ ...settingsDraft, dht })} label={t(settings, 'Enable DHT', 'Включить DHT')} /></div><div className="toggle-row"><div><strong>{t(settings, 'UPnP port forwarding', 'Проброс порта UPnP')}</strong><span>{t(settings, 'Automatically forward the listening port on your router.', 'Автоматически открывать порт на маршрутизаторе.')}</span></div><Toggle checked={settingsDraft.upnp} onChange={upnp => setSettingsDraft({ ...settingsDraft, upnp })} label={t(settings, 'Enable UPnP', 'Включить UPnP')} /></div><div className="connection-note"><ShieldCheck size={19} /><p>{t(settings, 'Flux uses encrypted peer connections when available. No analytics or tracking are included.', 'Flux использует шифрование соединений, когда оно доступно. Аналитики и слежки нет.')}</p></div></>}
        {settingsTab === 'appearance' && <><label className="field-label" htmlFor="language">{t(settings, 'Interface language', 'Язык интерфейса')}</label><div className="select-field"><select id="language" value={settingsDraft.language} onChange={event => setSettingsDraft({ ...settingsDraft, language: event.target.value as 'en' | 'ru' })}><option value="en">English</option><option value="ru">Русский</option></select><ChevronDown size={17} /></div><div className="appearance-preview"><Logo /><div><strong>1.0.0</strong><p>{t(settings, 'Dark theme', 'Тёмная тема')}</p></div><span className="theme-swatch"><Dot /></span></div></>}
      </div><div className="modal-footer"><button className="button secondary" onClick={() => setModal(null)}>{t(settings, 'Cancel', 'Отмена')}</button><button className="button primary" onClick={() => void save()}><Check size={17} />{t(settings, 'Save changes', 'Сохранить изменения')}</button></div>
    </Modal>}

    {modal === 'help' && <Help settings={settings} onClose={() => setModal(null)} />}
    {modal === 'remove' && <Modal title={t(settings, 'Remove torrent?', 'Удалить торрент?')} subtitle={t(settings, 'This removes the torrent from your library.', 'Торрент будет удалён из вашей библиотеки.')} icon={<Trash2 size={23} />} onClose={() => setModal(null)} className="remove-modal"><div className="modal-body"><p className="remove-description">{t(settings, 'Downloaded files will stay on your disk unless you choose to delete them below.', 'Загруженные файлы останутся на диске, если вы не выберете их удаление ниже.')}</p><label className="delete-checkbox"><input type="checkbox" checked={deleteFiles} onChange={event => setDeleteFiles(event.target.checked)} /><span>{t(settings, 'Also delete downloaded files', 'Также удалить загруженные файлы')}</span></label></div><div className="modal-footer"><button className="button secondary" onClick={() => setModal(null)}>{t(settings, 'Cancel', 'Отмена')}</button><button className="button danger" disabled={busy} onClick={() => void remove()}>{busy ? <LoaderCircle className="spin" size={17} /> : <Trash2 size={17} />}{t(settings, 'Remove torrent', 'Удалить торрент')}</button></div></Modal>}
    {toast && <div className={`toast toast-${toast.kind}`} role="status"><span>{toast.kind === 'success' ? <Check size={19} /> : toast.kind === 'error' ? <X size={19} /> : <CircleHelp size={19} />}</span><p>{toast.message}</p><button aria-label={t(settings, 'Dismiss notification', 'Закрыть уведомление')} onClick={() => setToast(null)}><X size={16} /></button></div>}
  </div>;
}
