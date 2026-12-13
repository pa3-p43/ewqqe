import { describe, expect, it } from 'vitest';
import { categoryFor, formatBytes, formatEta, formatSpeed, parseMagnet, parseTorrent, progress } from './utils';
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
  });
  it('rejects invalid data and unsafe paths', async () => {
    await expect(parseTorrent(new Uint8Array([1, 2, 3]))).rejects.toThrow();
    await expect(parseTorrent(torrent('../escape'))).rejects.toThrow();
  });
});
