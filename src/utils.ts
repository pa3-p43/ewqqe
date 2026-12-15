import type { Category, Torrent, TorrentPreview } from './types';

export const formatBytes = (bytes: number, decimals = 1) => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), 4);
  const value = bytes / 1024 ** i;
  return `${value.toLocaleString('en-US', { maximumFractionDigits: i === 0 ? 0 : decimals, minimumFractionDigits: i === 0 ? 0 : 1 })} ${units[i]}`;
};
export const formatSpeed = (bytes: number) => bytes > 0 ? `${formatBytes(bytes)}/s` : '0 B/s';
export const formatEta = (seconds: number | null) => {
  if (seconds === null || !Number.isFinite(seconds)) return '—';
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s`;
  return `${Math.floor(seconds / 3600)}h ${Math.floor(seconds % 3600 / 60)}m`;
};
export const progress = (torrent: Pick<Torrent, 'size' | 'selectedSize' | 'downloaded'>) => {
  const total = torrent.selectedSize ?? torrent.size;
  return total > 0 ? Math.max(0, Math.min(100, torrent.downloaded / total * 100)) : 0;
};
export const checkingProgress = (torrent: Pick<Torrent, 'size' | 'checkedBytes'>) => torrent.size > 0 && torrent.checkedBytes != null ? Math.max(0, Math.min(100, torrent.checkedBytes / torrent.size * 100)) : 0;
export const selectedFileSize = (files: Pick<TorrentPreview['files'][number], 'size' | 'included'>[]) => files.reduce((sum, file) => sum + (file.included ? file.size : 0), 0);
export const validFolderName = (name: string) => Boolean(name && name !== '.' && name !== '..' && !/[\\/:*?"<>|\x00-\x1f]/.test(name) && !/[. ]$/.test(name) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name));
export const defaultFolderName = (name: string, multiFile: boolean) => multiFile ? name : name.replace(/\.[^.]+$/, '') || name;
export const joinPath = (base: string, name: string) => {
  if (!name) return base;
  if (!base) return name;
  const windows = base.includes('\\') || /^[A-Za-z]:/.test(base);
  const separator = windows ? '\\' : '/';
  const normalized = windows ? base.replace(/\//g, '\\') : base;
  if (normalized.endsWith('/') || normalized.endsWith('\\')) return normalized + name.replace(/\//g, separator);
  return normalized + separator + name.replace(/\//g, separator);
};
export const outputFolder = (destination: string, createSubfolder: boolean, folderName: string) => createSubfolder && folderName ? joinPath(destination, folderName) : destination;
export const outputFile = (destination: string, createSubfolder: boolean, folderName: string, fileName: string) => joinPath(outputFolder(destination, createSubfolder, folderName), fileName);
export const isAbsolutePath = (value: string) => value.startsWith('/') || value.startsWith('\\\\') || /^[A-Za-z]:[\\/]/.test(value);
export const categoryFor = (name: string): Category => {
  if (/\.(mkv|mp4|avi|mov|webm)$/i.test(name)) return 'Movies';
  if (/\.(mp3|flac|wav|aac|ogg)$/i.test(name)) return 'Music';
  if (/\.(iso|msi|exe|zip|dmg|deb|rpm|tar|gz|appimage)$/i.test(name)) return 'Software';
  return 'Other';
};
export const formatDate = (date: string) => {
  const d = new Date(date); const now = new Date(); const diff = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  if (diff === 0) return `Today, ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
  if (diff === 86400000) return `Yesterday, ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
};

export interface Magnet { hash: string; name?: string; trackers: string[]; size?: number; peers?: string[] }
const magnetPeer = (value: string): string | undefined => {
  const ipv4 = /^(\d{1,3}(?:\.\d{1,3}){3}):(\d+)$/.exec(value);
  if (ipv4) {
    const parts = ipv4[1].split('.').map(Number); const port = Number(ipv4[2]);
    if (parts.some((part, index) => part > 255 || String(part) !== ipv4[1].split('.')[index]) || parts.every(part => part === 0) || port < 1 || port > 65535) return;
    return `${parts.join('.')}:${port}`;
  }
  const ipv6 = /^\[([\da-f:.]+)\]:(\d+)$/i.exec(value);
  if (!ipv6 || Number(ipv6[2]) < 1 || Number(ipv6[2]) > 65535) return;
  try { const host = new URL(`http://[${ipv6[1]}]/`).hostname; return host === '[::]' ? undefined : `[${ipv6[1]}]:${Number(ipv6[2])}`; } catch { return; }
};
export const parseMagnet = (input: string): Magnet => {
  const value = input.trim();
  if (/^[a-f\d]{40}$/i.test(value)) return { hash: value.toLowerCase(), trackers: [] };
  if (!/^magnet:\?/i.test(value)) throw new Error('Enter a valid magnet link or a 40-character info hash.');
  const params = new URLSearchParams(value.slice(8));
  const xt = params.getAll('xt').find(x => x.toLowerCase().startsWith('urn:btih:'));
  if (!xt) throw new Error('This magnet link is missing a BitTorrent v1 info hash.');
  const raw = xt.slice(9);
  let hash = raw.toLowerCase();
  if (/^[a-z2-7]{32}$/i.test(raw)) {
    const alphabet = 'abcdefghijklmnopqrstuvwxyz234567'; let bits = 0; let length = 0; let out = '';
    for (const c of raw.toLowerCase()) { bits = (bits << 5) | alphabet.indexOf(c); length += 5; if (length >= 8) { length -= 8; out += ((bits >> length) & 255).toString(16).padStart(2, '0'); } }
    hash = out;
  }
  if (!/^[a-f\d]{40}$/.test(hash)) throw new Error('The magnet info hash must contain 40 hexadecimal or 32 base32 characters.');
  const peers = [...new Set(params.getAll('x.pe').flatMap(value => value.split(',').map(peer => magnetPeer(peer.trim()))).filter((peer): peer is string => Boolean(peer)))].slice(0, 128);
  return { hash, name: params.get('dn') || undefined, trackers: params.getAll('tr'), size: params.has('xl') ? Number(params.get('xl')) : undefined, ...(peers.length ? { peers } : {}) };
};

class BencodeReader {
  position = 0;
  constructor(private data: Uint8Array) {}
  read(depth = 0): unknown {
    if (depth > 64) throw new Error('Torrent metadata is nested too deeply.');
    const token = this.data[this.position++];
    if (token === 105) {
      const start = this.position; while (this.data[this.position] !== 101) { if (this.position >= this.data.length) throw new Error('Invalid torrent file.'); this.position++; }
      const number = Number(new TextDecoder().decode(this.data.slice(start, this.position++))); if (!Number.isSafeInteger(number)) throw new Error('Invalid torrent number.'); return number;
    }
    if (token === 108) { const list: unknown[] = []; while (this.data[this.position] !== 101) { if (this.position >= this.data.length) throw new Error('Invalid torrent file.'); list.push(this.read(depth + 1)); } this.position++; return list; }
    if (token === 100) { const dict: Record<string, unknown> = Object.create(null); while (this.data[this.position] !== 101) { if (this.position >= this.data.length) throw new Error('Invalid torrent file.'); const key = this.read(depth + 1); if (!(key instanceof Uint8Array)) throw new Error('Invalid torrent dictionary.'); dict[new TextDecoder().decode(key)] = this.read(depth + 1); } this.position++; return dict; }
    if (token >= 48 && token <= 57) { this.position--; const start = this.position; while (this.data[this.position] !== 58) { if (this.position >= this.data.length || this.data[this.position] < 48 || this.data[this.position] > 57) throw new Error('Invalid torrent file.'); this.position++; } const length = Number(new TextDecoder().decode(this.data.slice(start, this.position++))); if (!Number.isSafeInteger(length) || this.position + length > this.data.length) throw new Error('Invalid torrent file.'); const bytes = this.data.slice(this.position, this.position + length); this.position += length; return bytes; }
    throw new Error('This is not a valid .torrent file.');
  }
}

export const parseTorrent = async (data: Uint8Array) => {
  if (data.length > 16 * 1024 * 1024) throw new Error('Torrent files must be smaller than 16 MB.');
  const reader = new BencodeReader(data);
  const root = reader.read() as Record<string, unknown>;
  if (reader.position !== data.length) throw new Error('Trailing data after torrent metadata.');
  const info = root.info as Record<string, unknown> | undefined;
  if (!info || typeof info !== 'object') throw new Error('This torrent is missing its info dictionary.');
  const text = (value: unknown) => value instanceof Uint8Array ? new TextDecoder().decode(value) : '';
  const name = text(info['name.utf-8'] || info.name); if (!name) throw new Error('This torrent is missing its name.');
  if (name.includes('/') || name.includes('\\') || name.includes(':') || name.includes('\0') || name === '.' || name === '..') throw new Error('This torrent contains an unsafe file path.');
  const multiFile = Array.isArray(info.files);
  if (info.files !== undefined && !multiFile) throw new Error('This torrent contains an invalid file list.');
  if (multiFile && info.length !== undefined) throw new Error('This torrent cannot have both file modes.');
  if (multiFile && !(info.files as unknown[]).length) throw new Error('This torrent has no files.');
  const fileSize = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : -1;
  const files = multiFile ? (info.files as Record<string, unknown>[]).map(entry => {
    const path = entry['path.utf-8'] || entry.path;
    if (!Array.isArray(path) || !path.length) throw new Error('This torrent contains an invalid file path.');
    return { name: path.map(text).join('/'), size: fileSize(entry.length), progress: 0, included: true };
  }) : [{ name, size: fileSize(info.length), progress: 0, included: true }];
  if (files.some(file => file.size < 0)) throw new Error('Invalid file size.');
  if (files.some(file => file.name.split(/[\\/]/).some(part => part === '..' || part === '.' || part === '' || part.includes('\0')) || file.name.startsWith('/') || file.name.includes(':'))) throw new Error('This torrent contains an unsafe file path.');
  const size = files.reduce((sum, file) => sum + file.size, 0);
  if (!Number.isSafeInteger(size)) throw new Error('Torrent size is too large.');
  const pieceLength = Number(info['piece length']);
  if (!Number.isSafeInteger(pieceLength) || pieceLength <= 0 || !(info.pieces instanceof Uint8Array) || info.pieces.length % 20 !== 0 || Math.ceil(size / pieceLength) !== info.pieces.length / 20 || size < 0) throw new Error('Invalid torrent piece data.');
  const raw = new BencodeReader(data); raw.position = 1; let hash = '';
  while (raw.position < data.length) { const key = raw.read(); if (!(key instanceof Uint8Array)) break; const start = raw.position; raw.read(); if (text(key) === 'info') { const digest = await crypto.subtle.digest('SHA-1', data.slice(start, raw.position)); hash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join(''); break; } }
  if (!hash) throw new Error('This torrent is missing its info hash.');
  const trackers: string[] = []; if (root.announce) trackers.push(text(root.announce)); if (Array.isArray(root['announce-list'])) for (const tier of root['announce-list']) if (Array.isArray(tier)) for (const tracker of tier) trackers.push(text(tracker));
  return { name, hash, files, size, trackers: [...new Set(trackers)].filter(Boolean), pieceCount: (info.pieces as Uint8Array).length / 20, multiFile, folderName: defaultFolderName(name, multiFile) } satisfies TorrentPreview;
};
