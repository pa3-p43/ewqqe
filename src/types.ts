export type Status = 'downloading' | 'seeding' | 'completed' | 'paused' | 'checking' | 'error';
export type Category = 'Movies' | 'Music' | 'Software' | 'Other';
export type Filter = 'all' | 'downloading' | 'completed' | 'seeding' | 'paused' | 'active' | Category;

export interface TorrentFile { name: string; size: number; progress: number; included: boolean }
export interface Peer { address: string; client: string; down: number; up: number; progress: number; country: string }
export interface Tracker { url: string; status: string; peers: number; seeds: number }
export interface Torrent {
  id: string;
  name: string;
  category: Category;
  size: number;
  downloaded: number;
  down: number;
  up: number;
  eta: number | null;
  status: Status;
  added: string;
  hash: string;
  savePath: string;
  files: TorrentFile[];
  peers: Peer[];
  trackers: Tracker[];
  ratio: number;
  uploaded?: number;
  pieceCount?: number;
  availability?: number;
  seeds: number;
  leeches: number;
  error?: string;
}

export interface Settings {
  downloadPath: string;
  downloadLimit: number;
  uploadLimit: number;
  port: number;
  dht: boolean;
  upnp: boolean;
  autoStart: boolean;
  notifications: boolean;
  language: 'en' | 'ru';
}

export interface Snapshot { torrents: Torrent[]; download: number; upload: number; dhtNodes: number; downloadedToday: number; port: number; connected: boolean; diskFree?: number; diskTotal?: number }
export interface TorrentInput { source: string; destination: string; paused: boolean; bytes?: number[] }
export const defaultSettings: Settings = { downloadPath: '~/Downloads/Flux', downloadLimit: 0, uploadLimit: 0, port: 51413, dht: true, upnp: true, autoStart: true, notifications: true, language: 'en' };
