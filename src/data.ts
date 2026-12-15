import type { Torrent, Peer, Tracker } from './types';

const MB = 1024 * 1024;
const GB = 1024 * MB;
const now = new Date();
const ago = (days: number, hour = 10, minute = 24) => { const d = new Date(now); d.setDate(d.getDate() - days); d.setHours(hour, minute, 0, 0); return d.toISOString(); };
const peers: Peer[] = [
  { address: '185.125.190.39:51413', client: 'qBittorrent 5.0.3', down: 842 * 1024, up: 0, progress: 100, country: 'GB' },
  { address: '91.189.91.38:6881', client: 'Transmission 4.0.6', down: 624 * 1024, up: 32 * 1024, progress: 100, country: 'DE' },
  { address: '198.51.100.42:49152', client: 'Flux 1.0.0', down: 418 * 1024, up: 64 * 1024, progress: 76, country: 'SE' },
  { address: '203.0.113.17:51413', client: 'libtorrent 2.0.10', down: 256 * 1024, up: 0, progress: 92, country: 'NL' },
  { address: '192.0.2.85:6889', client: 'Deluge 2.1.1', down: 128 * 1024, up: 16 * 1024, progress: 48, country: 'US' },
];
const trackers: Tracker[] = [
  { url: 'udp://tracker.opentrackr.org:1337/announce', status: 'Working', peers: 128, seeds: 42 },
  { url: 'udp://open.stealth.si:80/announce', status: 'Working', peers: 86, seeds: 24 },
  { url: 'udp://tracker.torrent.eu.org:451/announce', status: 'Working', peers: 64, seeds: 18 },
];
const base = (id: string, name: string, category: Torrent['category'], size: number, downloaded: number, status: Torrent['status'], down: number, up: number, eta: number | null, days: number): Torrent => ({
  id, name, category, size, downloaded, selectedSize: size, verifiedBytes: downloaded, receivedBytes: 0, checkedBytes: null, down, up, eta, status, added: ago(days), hash: `${id.padStart(2, '0')}a7b3d91e2f4c6085a1b7d3e9f2c4a6b8d0e5f7${id.padStart(2, '0')}`.slice(0, 40), savePath: '~/Downloads/Flux', files: [{ name, size, progress: downloaded / size * 100, included: true }], peers: status === 'downloading' || status === 'seeding' ? peers : [], trackers: status === 'paused' ? [] : trackers, ratio: status === 'seeding' ? 1.42 : status === 'completed' ? 0.86 : 0.42, uploaded: downloaded * (status === 'seeding' ? 1.42 : status === 'completed' ? 0.86 : 0.42), pieceCount: Math.ceil(size / (4 * MB)), availability: status === 'paused' ? 0 : status === 'completed' || status === 'seeding' ? 100 : 98, seeds: status === 'downloading' ? 42 : status === 'seeding' ? 18 : 0, leeches: status === 'downloading' ? 128 : status === 'seeding' ? 32 : 0,
});

export const demoTorrents: Torrent[] = [
  base('01', 'Ubuntu 24.04.2 LTS Desktop (amd64).iso', 'Software', 5.8 * GB, 3.9672 * GB, 'downloading', 2.4 * MB, 128 * 1024, 778, 0),
  base('02', 'Big Buck Bunny - 4K HDR.mkv', 'Movies', 2.1 * GB, 0.8988 * GB, 'downloading', 1.6 * MB, 64 * 1024, 1122, 0),
  base('03', 'Kdenlive 24.12.3 - Windows.zip', 'Software', 384 * MB, 82.944 * MB, 'downloading', 800 * 1024, 32 * 1024, 372, 1),
  base('04', 'Blender 4.3.2 - Windows.msi', 'Software', 326 * MB, 326 * MB, 'seeding', 0, 420 * 1024, null, 1),
  base('05', 'Internet Archive - Public Domain Music', 'Music', 1.4 * GB, 1.4 * GB, 'seeding', 0, 550 * 1024, null, 2),
  base('06', 'Sintel - Open Movie (1080p).mkv', 'Movies', 1.3 * GB, 1.3 * GB, 'completed', 0, 0, null, 3),
  base('07', 'Fedora Workstation 41 (x86_64).iso', 'Software', 2 * GB, 2 * GB, 'completed', 0, 0, null, 3),
  base('08', 'NASA Earth - 8K Collection', 'Other', 8.6 * GB, 1.0578 * GB, 'paused', 0, 0, null, 4),
];

demoTorrents[4].files = [
  { name: '01 - The Entertainer.mp3', size: 8 * MB, progress: 100, included: true },
  { name: '02 - Maple Leaf Rag.mp3', size: 7 * MB, progress: 100, included: true },
  { name: '03 - A Night in the Forest.flac', size: 420 * MB, progress: 100, included: true },
  { name: '04 - Classical Collection.flac', size: 998.6 * MB, progress: 100, included: true },
];
demoTorrents[7].files = [
  { name: 'Earth from Space - 8K.mp4', size: 4.8 * GB, progress: 18, included: true },
  { name: 'Aurora Borealis - 8K.mp4', size: 2.3 * GB, progress: 8, included: true },
  { name: 'Ocean from Above - 8K.mp4', size: 1.5 * GB, progress: 0, included: true },
];
