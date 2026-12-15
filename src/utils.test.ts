import { describe, expect, it } from 'vitest';
import { categoryFor, checkingProgress, defaultFolderName, formatBytes, formatEta, formatSpeed, isAbsolutePath, joinPath, outputFile, outputFolder, parseMagnet, parseTorrent, progress, selectedFileSize, validFolderName } from './utils';
import { demoTorrents } from './data';

const torrent = (name = 'test.txt', length = 4) => {
  const header = new TextEncoder().encode(`d4:infod6:lengthi${length}e4:name${name.length}:${name}12:piece lengthi4e6:pieces20:`);
  return new Uint8Array([...header, ...new Uint8Array(20), 101, 101]);
};

describe('formatting', () => {
  it('formats binary sizes and speeds', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(5.8 * 1024 ** 3)).toBe('5.8 GB');
    expect(formatSpeed(2.4 * 1024 ** 2)).toBe('2.4 MB/s');
    expect(formatSpeed(0)).toBe('0 B/s');
  });
  it('formats ETA and progress', () => {
    expect(formatEta(null)).toBe('—');
    expect(formatEta(42)).toBe('42s');
    expect(formatEta(738)).toBe('12m 18s');
    expect(formatEta(3660)).toBe('1h 1m');
    expect(progress(demoTorrents[0])).toBeCloseTo(68.4, 1);
  });
  it('classifies common file types', () => {
    expect(categoryFor('movie.mkv')).toBe('Movies');
    expect(categoryFor('album.flac')).toBe('Music');
    expect(categoryFor('ubuntu.iso')).toBe('Software');
    expect(categoryFor('notes.txt')).toBe('Other');
  });
});

describe('magnet links', () => {
  it('parses display names, trackers and size', () => {
    const hash = 'cab507494d02ebb1178b38f2e9d7be299c86b862';
    const parsed = parseMagnet(`magnet:?xt=urn:btih:${hash}&dn=Hello+world&tr=https%3A%2F%2Fexample.com%2Fa&xl=123`);
    expect(parsed).toEqual({ hash, name: 'Hello world', trackers: ['https://example.com/a'], size: 123 });
  });
  it('accepts plain hashes and base32 hashes', () => {
    expect(parseMagnet('A'.repeat(40)).hash).toBe('a'.repeat(40));
    expect(parseMagnet(`magnet:?xt=urn:btih:${'A'.repeat(32)}`).hash).toBe('0'.repeat(40));
  });
  it('preserves explicit IPv4 and IPv6 peer addresses', () => {
    const hash = 'a'.repeat(40);
    const parsed = parseMagnet(`magnet:?xt=urn:btih:${hash}&x.pe=192.0.2.1%3A6881&x.pe=%5B2001%3Adb8%3A%3A1%5D%3A51413&x.pe=192.0.2.1%3A6881,0.0.0.0%3A1,192.0.2.2%3A0,bad`);
    expect(parsed.peers).toEqual(['192.0.2.1:6881', '[2001:db8::1]:51413']);
  });
  it('caps explicit peers without accepting invalid addresses', () => {
    const hash = 'a'.repeat(40);
    const peers = Array.from({ length: 130 }, (_, index) => `192.0.2.${index + 1}:6881`).join(',');
    expect(parseMagnet(`magnet:?xt=urn:btih:${hash}&x.pe=${encodeURIComponent(peers)}`).peers).toHaveLength(128);
    expect(parseMagnet(`magnet:?xt=urn:btih:${hash}&x.pe=0.0.0.0%3A1,%5B%3A%3A%5D%3A1,example.com%3A6881`).peers).toBeUndefined();
  });
  it('rejects invalid or unsupported links', () => {
    expect(() => parseMagnet('https://example.com')).toThrow();
    expect(() => parseMagnet('magnet:?dn=nohash')).toThrow();
    expect(() => parseMagnet('magnet:?xt=urn:btih:invalid')).toThrow();
  });
});

describe('torrent metadata', () => {
  it('parses a valid single-file torrent and computes its info hash', async () => {
    const parsed = await parseTorrent(torrent());
    expect(parsed.name).toBe('test.txt');
    expect(parsed.size).toBe(4);
    expect(parsed.files).toEqual([{ name: 'test.txt', size: 4, progress: 0, included: true }]);
    expect(parsed.hash).toMatch(/^[a-f0-9]{40}$/);
    expect(parsed.multiFile).toBe(false);
    expect(parsed.folderName).toBe('test');
    expect(parsed.pieceCount).toBe(1);
  });
  it('rejects invalid data and unsafe paths', async () => {
    await expect(parseTorrent(new Uint8Array([1, 2, 3]))).rejects.toThrow();
    await expect(parseTorrent(torrent('../escape'))).rejects.toThrow();
  });
});

const multiTorrent = (utf8 = false) => {
  const bytes = (value: string) => new TextEncoder().encode(value);
  const string = (value: string) => `${bytes(value).length}:${value}`;
  const path = (name: string) => `l${string(name)}e`;
  const entry = (name: string, size: number) => `d6:lengthi${size}e4:path${path(name)}${utf8 ? `10:path.utf-8${path(`utf-${name}`)}` : ''}e`;
  const header = `d4:infod5:filesl${entry('a.txt', 2)}${entry('b.txt', 2)}e4:name${string('Pack')}12:piece lengthi4e6:pieces20:`;
  return new Uint8Array([...bytes(header), ...new Uint8Array(20), 101, 101]);
};

describe('add dialog and transfer semantics', () => {
  it('reads multifile metadata, relative paths and selected sizes', async () => {
    const parsed = await parseTorrent(multiTorrent());
    expect(parsed.multiFile).toBe(true);
    expect(parsed.folderName).toBe('Pack');
    expect(parsed.files.map(file => file.name)).toEqual(['a.txt', 'b.txt']);
    expect(parsed.size).toBe(4);
    expect(selectedFileSize(parsed.files.map((file, index) => ({ ...file, included: index === 1 })))).toBe(2);
    expect((await parseTorrent(multiTorrent(true))).files[0].name).toBe('utf-a.txt');
  });
  it('shows checking separately from verified download progress', () => {
    const total = 208.6 * 1024 ** 3;
    const checked = 23.3 * 1024 ** 3;
    expect(checkingProgress({ size: total, checkedBytes: checked })).toBeCloseTo(11.17, 1);
    expect(progress({ size: total, downloaded: 0, selectedSize: total })).toBe(0);
    expect(progress({ size: 100, downloaded: 25, selectedSize: 50 })).toBe(50);
  });
  it('builds exact Windows and Unix destinations without adding a folder by accident', () => {
    expect(joinPath('C:\\Downloads\\', 'Pack')).toBe('C:\\Downloads\\Pack');
    expect(joinPath('C:/Downloads', 'Pack')).toBe('C:\\Downloads\\Pack');
    expect(joinPath('/home/user/Downloads', 'Pack')).toBe('/home/user/Downloads/Pack');
    expect(outputFolder('C:\\Downloads', true, 'Pack')).toBe('C:\\Downloads\\Pack');
    expect(outputFolder('C:\\Downloads', false, 'Pack')).toBe('C:\\Downloads');
    expect(outputFile('C:\\Downloads', true, 'Pack', 'sub/a.txt')).toBe('C:\\Downloads\\Pack\\sub\\a.txt');
    expect(defaultFolderName('Ubuntu.iso', false)).toBe('Ubuntu');
    expect(defaultFolderName('.hidden', false)).toBe('.hidden');
    expect(isAbsolutePath('C:\\Downloads')).toBe(true);
    expect(isAbsolutePath('/home/user/Downloads')).toBe(true);
    expect(isAbsolutePath('Downloads')).toBe(false);
  });
  it('rejects traversal and unsafe subfolder names', () => {
    expect(validFolderName('Game Pack')).toBe(true);
    expect(validFolderName('..')).toBe(false);
    expect(validFolderName('sub/folder')).toBe(false);
    expect(validFolderName('C:\\folder')).toBe(false);
    expect(validFolderName('CON')).toBe(false);
  });
});
