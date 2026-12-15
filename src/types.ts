export type Status = 'downloading' | 'seeding' | 'completed' | 'paused' | 'checking' | 'error';
export type Category = 'Movies' | 'Music' | 'Software' | 'Other';
export type Filter = 'all' | 'downloading' | 'completed' | 'seeding' | 'paused' | 'active' | Category;

export interface TorrentFile { name: string; size: number; progress: number; included: boolean }
export interface Peer { address: string; client?: string | null; down: number; up?: number | null; progress?: number | null; country?: string | null; received?: number; state?: string }
export interface Tracker { url: string; status: string; peers?: number | null; seeds?: number | null }
export interface Torrent {
  id: string;
  name: string;
  category: Category;
  size: number;
  downloaded: number;
  selectedSize?: number;
  verifiedBytes?: number | null;
  checkedBytes?: number | null;
  receivedBytes?: number;
  checkingPaused?: boolean;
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
  fileCount?: number;
  selectedCount?: number;
  peerCount?: number;
  trackerCount?: number;
  discoveredPeers?: number;
  connectingPeers?: number;
  queuedPeers?: number;
  deadPeers?: number;
  ratio: number;
  uploaded?: number;
  pieceCount?: number;
  availability?: number;
  seeds?: number | null;
  leeches: number;
  error?: string | null;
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
export interface TorrentPreview { name: string; hash: string; size: number; pieceCount: number; files: TorrentFile[]; trackers: string[]; multiFile: boolean; folderName: string; bytes?: number[]; peers?: string[] }
export interface TorrentInput { source: string; destination: string; paused: boolean; bytes?: number[]; createSubfolder?: boolean; folderName?: string; selectedFiles?: number[]; initialPeers?: string[] }
export type DetailTab = 'files' | 'file_progress' | 'peers' | 'trackers';
export interface TorrentDetails { files?: TorrentFile[]; fileProgress?: number[]; fileProgressChanges?: [number, number][]; peers?: Peer[]; trackers?: Tracker[] }
export interface PreviewInput { source: string; bytes?: number[] }
export const defaultSettings: Settings = { downloadPath: '~/Downloads/Flux', downloadLimit: 0, uploadLimit: 0, port: 51413, dht: true, upnp: true, autoStart: true, notifications: true, language: 'en' };
