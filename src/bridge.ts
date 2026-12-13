import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import { demoTorrents } from './data';
import { categoryFor, parseMagnet, parseTorrent } from './utils';
import { defaultSettings } from './types';
import type { Settings, Snapshot, Torrent, TorrentInput } from './types';

export const isNative = () => Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__);
const KEY = 'flux-demo-library-v1';
const SETTINGS_KEY = 'flux-settings-v1';
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
let library: Torrent[] = (() => { try { const stored = localStorage.getItem(KEY); if (stored) return JSON.parse(stored); } catch { /* private browsing */ } return clone(demoTorrents); })();
let settings: Settings = (() => { try { const stored = localStorage.getItem(SETTINGS_KEY); if (stored) return { ...defaultSettings, ...JSON.parse(stored) }; } catch { /* private browsing */ } return { ...defaultSettings }; })();
const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(library)); } catch { /* private browsing */ } };

export async function getSnapshot(): Promise<Snapshot> {
  if (isNative()) return invoke<Snapshot>('get_snapshot');
  return { torrents: clone(library), download: library.reduce((n, t) => n + t.down, 0), upload: library.reduce((n, t) => n + t.up, 0), dhtNodes: settings.dht ? 248 : 0, downloadedToday: 12.8 * 1024 ** 3, port: settings.port, connected: true };
}

export async function getSettings(): Promise<Settings> { if (isNative()) return invoke<Settings>('get_settings'); return clone(settings); }
export async function saveSettings(value: Settings): Promise<void> { if (isNative()) { await invoke('save_settings', { settings: value }); return; } settings = value; try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* private browsing */ } }

export async function addTorrent(input: TorrentInput): Promise<Torrent> {
  if (isNative()) return invoke<Torrent>('add_torrent', { input });
  if (library.some(t => t.hash === input.source)) throw new Error('This torrent is already in your library.');
  let name = ''; let hash = ''; let size = 0; let files: Torrent['files'] = []; let trackers: string[] = [];
  if (input.bytes) { const parsed = await parseTorrent(new Uint8Array(input.bytes)); ({ name, hash, size, files, trackers } = parsed); }
  else if (/^magnet:/i.test(input.source) || /^[a-f\d]{40}$/i.test(input.source)) { const parsed = parseMagnet(input.source); ({ hash, trackers } = parsed); name = parsed.name || `Magnet ${hash.slice(0, 8)}`; size = parsed.size || 0; }
  else if (/^https?:\/\//i.test(input.source)) { const url = new URL(input.source); name = decodeURIComponent(url.pathname.split('/').pop() || 'Torrent from URL'); hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(input.source))), b => b.toString(16).padStart(2, '0')).join(''); }
  else throw new Error('Choose a .torrent file or enter a magnet link.');
  if (library.some(t => t.hash === hash)) throw new Error('This torrent is already in your library.');
  const torrent: Torrent = { id: String(Date.now()), name, category: categoryFor(name), size, downloaded: 0, down: 0, up: 0, eta: null, status: input.paused ? 'paused' : 'downloading', added: new Date().toISOString(), hash, savePath: input.destination, files, peers: [], trackers: trackers.map(url => ({ url, status: 'Waiting', peers: 0, seeds: 0 })), ratio: 0, seeds: 0, leeches: 0 };
  library.unshift(torrent); persist(); return clone(torrent);
}

export async function torrentAction(id: string, action: 'pause' | 'start' | 'remove', deleteFiles = false): Promise<void> {
  if (isNative()) { await invoke('torrent_action', { id: Number(id), action, deleteFiles }); return; }
  const torrent = library.find(t => t.id === id); if (!torrent) throw new Error('Torrent not found.');
  if (action === 'remove') library = library.filter(t => t.id !== id);
  if (action === 'pause') { torrent.status = 'paused'; torrent.down = 0; torrent.up = 0; }
  if (action === 'start') { torrent.status = torrent.downloaded >= torrent.size && torrent.size > 0 ? 'seeding' : 'downloading'; if (torrent.status === 'downloading') torrent.down = 0; }
  persist();
}

export async function selectTorrentFile(): Promise<{ path: string; name: string } | null> {
  if (!isNative()) return null;
  const result = await open({ multiple: false, directory: false, filters: [{ name: 'Torrent files', extensions: ['torrent'] }] });
  if (!result || Array.isArray(result)) return null;
  return { path: result, name: result.split(/[\\/]/).pop() || 'Torrent file' };
}
export async function selectFolder(): Promise<string | null> { if (!isNative()) return null; const result = await open({ directory: true, multiple: false }); return typeof result === 'string' ? result : null; }
export async function revealFolder(path: string): Promise<void> { if (isNative()) { await revealItemInDir(path); return; } throw new Error('Opening folders is available in the desktop app.'); }
export async function setFiles(id: string, files: string[]): Promise<void> { if (!files.length) throw new Error('Select at least one file.'); if (isNative()) await invoke('set_files', { id: Number(id), files: files.map(Number) }); else { const torrent = library.find(t => t.id === id); if (torrent) torrent.files.forEach((f, i) => { f.included = files.includes(String(i)); }); persist(); } }
export async function addTracker(id: string, url: string): Promise<void> { if (isNative()) { await invoke('add_tracker', { id: Number(id), url }); return; } const torrent = library.find(t => t.id === id); if (!torrent) throw new Error('Torrent not found.'); if (torrent.trackers.some(t => t.url === url)) throw new Error('This tracker is already added.'); torrent.trackers.push({ url, status: 'Waiting', peers: 0, seeds: 0 }); persist(); }
