import type { Category, Torrent } from './types';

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
export const progress = (torrent: Torrent) => torrent.size ? Math.min(100, torrent.downloaded / torrent.size * 100) : 0;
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

export interface Magnet { hash: string; name?: string; trackers: string[]; size?: number }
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
  return { hash, name: params.get('dn') || undefined, trackers: params.getAll('tr'), size: params.has('xl') ? Number(params.get('xl')) : undefined };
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
    if (token === 100) { const dict: Record<string, unknown> = {}; while (this.data[this.position] !== 101) { if (this.position >= this.data.length) throw new Error('Invalid torrent file.'); const key = this.read(depth + 1); if (!(key instanceof Uint8Array)) throw new Error('Invalid torrent dictionary.'); dict[new TextDecoder().decode(key)] = this.read(depth + 1); } this.position++; return dict; }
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
  if (name.split(/[\\/]/).some(part => part === '..' || part === '.' || part === '') || name.startsWith('/') || name.includes(':')) throw new Error('This torrent contains an unsafe file path.');
  const files = Array.isArray(info.files) ? info.files.map((entry: Record<string, unknown>) => ({ name: Array.isArray(entry.path) ? entry.path.map(text).join('/') : name, size: Number(entry.length) || 0, progress: 0, included: true })) : [{ name, size: Number(info.length) || 0, progress: 0, included: true }];
  if (files.some(file => file.name.split(/[\\/]/).some(part => part === '..' || part === '.' || part === '') || file.name.startsWith('/') || file.name.includes(':'))) throw new Error('This torrent contains an unsafe file path.');
  const size = files.reduce((sum, file) => sum + file.size, 0);
  const pieceLength = Number(info['piece length']);
  if (!Number.isSafeInteger(pieceLength) || pieceLength <= 0 || !(info.pieces instanceof Uint8Array) || info.pieces.length % 20 !== 0 || Math.ceil(size / pieceLength) !== info.pieces.length / 20 || size < 0) throw new Error('Invalid torrent piece data.');
  const raw = new BencodeReader(data); raw.position = 1; let hash = '';
  while (raw.position < data.length) { const key = raw.read(); if (!(key instanceof Uint8Array)) break; const start = raw.position; raw.read(); if (text(key) === 'info') { const digest = await crypto.subtle.digest('SHA-1', data.slice(start, raw.position)); hash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join(''); break; } }
  if (!hash) throw new Error('This torrent is missing its info hash.');
  const trackers: string[] = []; if (root.announce) trackers.push(text(root.announce)); if (Array.isArray(root['announce-list'])) for (const tier of root['announce-list']) if (Array.isArray(tier)) for (const tracker of tier) trackers.push(text(tracker));
  return { name, hash, files, size, trackers: [...new Set(trackers)].filter(Boolean) };
};
