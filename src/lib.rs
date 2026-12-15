//! Dependency-free BitTorrent metadata parsing used by the Flux desktop client.
//! The network engine is provided by `librqbit` in `src-tauri`.

use std::{collections::BTreeMap, fmt};

pub const MAX_TORRENT_BYTES: usize = 16 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Bencode {
    Int(i64),
    Bytes(Vec<u8>),
    List(Vec<Bencode>),
    Dict(BTreeMap<Vec<u8>, Bencode>),
}

impl Bencode {
    pub fn dict(&self) -> Option<&BTreeMap<Vec<u8>, Bencode>> {
        match self {
            Self::Dict(value) => Some(value),
            _ => None,
        }
    }

    pub fn field(&self, name: &[u8]) -> Option<&Bencode> {
        self.dict()?.get(name)
    }

    pub fn bytes(&self) -> Option<&[u8]> {
        match self {
            Self::Bytes(value) => Some(value),
            _ => None,
        }
    }

    pub fn text(&self) -> Option<String> {
        self.bytes()
            .map(|b| String::from_utf8_lossy(b).into_owned())
    }

    pub fn integer(&self) -> Option<i64> {
        match self {
            Self::Int(value) => Some(*value),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParseError(pub &'static str);

impl fmt::Display for ParseError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.0)
    }
}
impl std::error::Error for ParseError {}

struct Parser<'a> {
    data: &'a [u8],
    pos: usize,
}

impl<'a> Parser<'a> {
    fn value(&mut self, depth: usize) -> Result<Bencode, ParseError> {
        if depth > 64 {
            return Err(ParseError("Bencode nesting is too deep"));
        }
        let Some(&tag) = self.data.get(self.pos) else {
            return Err(ParseError("Unexpected end of data"));
        };
        self.pos += 1;
        match tag {
            b'i' => {
                let start = self.pos;
                while self.data.get(self.pos).is_some_and(|b| *b != b'e') {
                    self.pos += 1;
                }
                if self.data.get(self.pos) != Some(&b'e') {
                    return Err(ParseError("Unterminated integer"));
                }
                let raw = &self.data[start..self.pos];
                if raw.is_empty()
                    || raw == b"-0"
                    || (raw.len() > 1 && raw[0] == b'0')
                    || (raw.len() > 2 && raw[0] == b'-' && raw[1] == b'0')
                {
                    return Err(ParseError("Invalid integer encoding"));
                }
                let value = std::str::from_utf8(raw)
                    .map_err(|_| ParseError("Invalid integer"))?
                    .parse()
                    .map_err(|_| ParseError("Integer is out of range"))?;
                self.pos += 1;
                Ok(Bencode::Int(value))
            }
            b'l' => {
                let mut values = Vec::new();
                while self.data.get(self.pos) != Some(&b'e') {
                    if self.pos >= self.data.len() {
                        return Err(ParseError("Unterminated list"));
                    }
                    values.push(self.value(depth + 1)?);
                }
                self.pos += 1;
                Ok(Bencode::List(values))
            }
            b'd' => {
                let mut values = BTreeMap::new();
                let mut previous: Option<Vec<u8>> = None;
                while self.data.get(self.pos) != Some(&b'e') {
                    if self.pos >= self.data.len() {
                        return Err(ParseError("Unterminated dictionary"));
                    }
                    if !self.data.get(self.pos).is_some_and(u8::is_ascii_digit) {
                        return Err(ParseError("Dictionary keys must be byte strings"));
                    }
                    let Bencode::Bytes(key) = self.value(depth + 1)? else {
                        unreachable!()
                    };
                    if previous.as_ref().is_some_and(|old| old >= &key) {
                        return Err(ParseError("Dictionary keys must be unique and sorted"));
                    }
                    previous = Some(key.clone());
                    values.insert(key, self.value(depth + 1)?);
                }
                self.pos += 1;
                Ok(Bencode::Dict(values))
            }
            b'0'..=b'9' => {
                self.pos -= 1;
                let start = self.pos;
                while self.data.get(self.pos).is_some_and(u8::is_ascii_digit) {
                    self.pos += 1;
                }
                let digits = &self.data[start..self.pos];
                if digits.len() > 1 && digits[0] == b'0' {
                    return Err(ParseError("Invalid byte string length"));
                }
                if self.data.get(self.pos) != Some(&b':') {
                    return Err(ParseError("Invalid byte string"));
                }
                self.pos += 1;
                let length = std::str::from_utf8(digits)
                    .map_err(|_| ParseError("Invalid byte string length"))?
                    .parse::<usize>()
                    .map_err(|_| ParseError("Byte string is too large"))?;
                let end = self
                    .pos
                    .checked_add(length)
                    .ok_or(ParseError("Byte string is too large"))?;
                let value = self
                    .data
                    .get(self.pos..end)
                    .ok_or(ParseError("Unexpected end of byte string"))?
                    .to_vec();
                self.pos = end;
                Ok(Bencode::Bytes(value))
            }
            _ => Err(ParseError("Invalid bencode token")),
        }
    }
}

pub fn decode(input: &[u8]) -> Result<Bencode, ParseError> {
    if input.len() > MAX_TORRENT_BYTES {
        return Err(ParseError("Torrent file exceeds 16 MiB"));
    }
    let mut parser = Parser {
        data: input,
        pos: 0,
    };
    let value = parser.value(0)?;
    if parser.pos != input.len() {
        return Err(ParseError("Trailing data after bencode value"));
    }
    Ok(value)
}

/// Locate the raw `info` dictionary, preserving its exact bytes for SHA-1 hashing.
fn info_bytes(input: &[u8]) -> Result<&[u8], ParseError> {
    if input.first() != Some(&b'd') {
        return Err(ParseError("Torrent must be a dictionary"));
    }
    let mut parser = Parser {
        data: input,
        pos: 1,
    };
    while parser.data.get(parser.pos) != Some(&b'e') {
        if parser.pos >= input.len() {
            return Err(ParseError("Torrent dictionary is incomplete"));
        }
        if !parser.data.get(parser.pos).is_some_and(u8::is_ascii_digit) {
            return Err(ParseError("Invalid dictionary key"));
        }
        let Bencode::Bytes(key) = parser.value(0)? else {
            return Err(ParseError("Invalid dictionary key"));
        };
        let start = parser.pos;
        parser.value(0)?;
        if key == b"info" {
            return Ok(&input[start..parser.pos]);
        }
    }
    Err(ParseError("Torrent is missing the info dictionary"))
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TorrentFile {
    pub name: String,
    pub size: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TorrentMetadata {
    pub name: String,
    pub info_hash: String,
    pub size: u64,
    pub piece_length: u64,
    pub pieces: usize,
    pub files: Vec<TorrentFile>,
    pub trackers: Vec<String>,
    pub private: bool,
    pub multi_file: bool,
}

fn text_field(info: &Bencode, key: &[u8]) -> Option<String> {
    info.field(key)?.text()
}

pub fn safe_relative_path(value: &str) -> bool {
    !value.is_empty()
        && !value.starts_with(['/', '\\'])
        && !value.contains(':')
        && !value
            .split(['/', '\\'])
            .any(|part| part.is_empty() || part == "." || part == ".." || part.contains('\0'))
}

pub fn safe_folder_name(value: &str) -> bool {
    if value.is_empty()
        || value == "."
        || value == ".."
        || value.ends_with(['.', ' '])
        || value.chars().any(|c| {
            matches!(
                c,
                '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '\0'..='\u{1f}'
            )
        })
    {
        return false;
    }
    let stem = value
        .split('.')
        .next()
        .unwrap_or_default()
        .to_ascii_uppercase();
    !matches!(
        stem.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    )
}

pub fn default_folder_name(name: &str, multi_file: bool) -> String {
    if multi_file {
        name.to_string()
    } else {
        std::path::Path::new(name)
            .file_stem()
            .and_then(|stem| stem.to_str())
            .filter(|stem| !stem.is_empty())
            .unwrap_or(name)
            .to_string()
    }
}

pub fn parse_torrent(input: &[u8]) -> Result<TorrentMetadata, ParseError> {
    let root = decode(input)?;
    let info = root
        .field(b"info")
        .ok_or(ParseError("Torrent is missing the info dictionary"))?;
    let name = text_field(info, b"name.utf-8")
        .or_else(|| text_field(info, b"name"))
        .ok_or(ParseError("Torrent is missing its name"))?;
    if !safe_relative_path(&name) || name.contains(['/', '\\']) {
        return Err(ParseError("Unsafe torrent name"));
    }
    let multi_file = info.field(b"files").is_some();
    if multi_file
        && (info.field(b"length").is_some()
            || !matches!(info.field(b"files"), Some(Bencode::List(_))))
    {
        return Err(ParseError(
            "Torrent cannot have both file modes or invalid files",
        ));
    }
    let piece_length = info
        .field(b"piece length")
        .and_then(Bencode::integer)
        .and_then(|v| u64::try_from(v).ok())
        .filter(|v| *v > 0)
        .ok_or(ParseError("Invalid piece length"))?;
    let pieces = info
        .field(b"pieces")
        .and_then(Bencode::bytes)
        .ok_or(ParseError("Torrent is missing piece hashes"))?;
    if pieces.len() % 20 != 0 {
        return Err(ParseError("Invalid piece hashes"));
    }
    let mut files = Vec::new();
    if let Some(Bencode::List(entries)) = info.field(b"files") {
        if entries.is_empty() {
            return Err(ParseError("Torrent has no files"));
        }
        for entry in entries {
            let size = entry
                .field(b"length")
                .and_then(Bencode::integer)
                .and_then(|v| u64::try_from(v).ok())
                .ok_or(ParseError("Invalid file size"))?;
            let path = entry.field(b"path.utf-8").or_else(|| entry.field(b"path"));
            let Some(Bencode::List(parts)) = path else {
                return Err(ParseError("Invalid file path"));
            };
            let parts = parts
                .iter()
                .map(|v| v.text().ok_or(ParseError("Invalid file path")))
                .collect::<Result<Vec<_>, _>>()?;
            let name = parts.join("/");
            if !safe_relative_path(&name) {
                return Err(ParseError("Unsafe file path"));
            }
            files.push(TorrentFile { name, size });
        }
    } else {
        let size = info
            .field(b"length")
            .and_then(Bencode::integer)
            .and_then(|v| u64::try_from(v).ok())
            .ok_or(ParseError("Invalid file size"))?;
        files.push(TorrentFile {
            name: name.clone(),
            size,
        });
    }
    let size = files.iter().try_fold(0u64, |sum, file| {
        sum.checked_add(file.size)
            .ok_or(ParseError("Torrent size overflow"))
    })?;
    let expected = if size == 0 {
        0
    } else {
        (size - 1) / piece_length + 1
    };
    if expected as usize != pieces.len() / 20 {
        return Err(ParseError("Piece count does not match torrent size"));
    }
    let mut trackers = Vec::new();
    if let Some(value) = text_field(&root, b"announce").filter(|s| !s.is_empty()) {
        trackers.push(value);
    }
    if let Some(Bencode::List(tiers)) = root.field(b"announce-list") {
        for tier in tiers {
            if let Bencode::List(urls) = tier {
                for url in urls {
                    if let Some(url) = url
                        .text()
                        .filter(|s| !s.is_empty() && !trackers.contains(s))
                    {
                        trackers.push(url);
                    }
                }
            }
        }
    }
    Ok(TorrentMetadata {
        name,
        info_hash: hex(&sha1(info_bytes(input)?)),
        size,
        piece_length,
        pieces: pieces.len() / 20,
        files,
        trackers,
        private: info.field(b"private").and_then(Bencode::integer) == Some(1),
        multi_file,
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Magnet {
    pub info_hash: String,
    pub name: Option<String>,
    pub trackers: Vec<String>,
    pub peers: Vec<String>,
    pub size: Option<u64>,
}

fn percent_decode(value: &str) -> Result<String, ParseError> {
    let mut out = Vec::with_capacity(value.len());
    let bytes = value.as_bytes();
    let mut pos = 0;
    while pos < bytes.len() {
        if bytes[pos] == b'%' {
            let a = bytes
                .get(pos + 1)
                .and_then(|b| char::from(*b).to_digit(16))
                .ok_or(ParseError("Invalid percent encoding"))?;
            let b = bytes
                .get(pos + 2)
                .and_then(|b| char::from(*b).to_digit(16))
                .ok_or(ParseError("Invalid percent encoding"))?;
            out.push((a * 16 + b) as u8);
            pos += 3;
        } else {
            out.push(if bytes[pos] == b'+' { b' ' } else { bytes[pos] });
            pos += 1;
        }
    }
    String::from_utf8(out).map_err(|_| ParseError("Invalid UTF-8 in magnet link"))
}

fn base32_hash(value: &str) -> Option<String> {
    if value.len() != 32 {
        return None;
    }
    let mut bits = 0u16;
    let mut available = 0u8;
    let mut bytes = Vec::with_capacity(20);
    for c in value.bytes() {
        let digit = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a',
            b'2'..=b'7' => c - b'2' + 26,
            _ => return None,
        };
        bits = (bits << 5) | u16::from(digit);
        available += 5;
        if available >= 8 {
            available -= 8;
            bytes.push((bits >> available) as u8);
            bits &= (1 << available) - 1;
        }
    }
    Some(hex(&bytes))
}

pub fn parse_magnet(input: &str) -> Result<Magnet, ParseError> {
    let input = input.trim();
    let query = if input.len() == 40 && input.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Ok(Magnet {
            info_hash: input.to_ascii_lowercase(),
            name: None,
            trackers: Vec::new(),
            peers: Vec::new(),
            size: None,
        });
    } else {
        input
            .get(8..)
            .filter(|_| {
                input
                    .get(..8)
                    .is_some_and(|prefix| prefix.eq_ignore_ascii_case("magnet:?"))
            })
            .ok_or(ParseError(
                "Expected a magnet link or 40-character info hash",
            ))?
    };
    let mut hash = None;
    let mut name = None;
    let mut trackers = Vec::new();
    let mut peers = Vec::new();
    let mut size = None;
    for pair in query.split('&').filter(|part| !part.is_empty()) {
        let (key, value) = pair
            .split_once('=')
            .ok_or(ParseError("Invalid magnet parameter"))?;
        let key = percent_decode(key)?;
        let value = percent_decode(value)?;
        match key.as_str() {
            "xt" => {
                if let Some(value) = value.get(9..).filter(|_| {
                    value
                        .get(..9)
                        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("urn:btih:"))
                }) {
                    if value.len() == 40 && value.bytes().all(|b| b.is_ascii_hexdigit()) {
                        hash = Some(value.to_ascii_lowercase());
                    } else if let Some(decoded) = base32_hash(value) {
                        hash = Some(decoded);
                    }
                }
            }
            "dn" => name = Some(value),
            "tr" if !value.is_empty() && !trackers.contains(&value) => trackers.push(value),
            "xl" => size = value.parse().ok(),
            "x.pe" => {
                for peer in value.split(',').map(str::trim) {
                    if peers.len() == 128 {
                        break;
                    }
                    if let Ok(address) = peer.parse::<std::net::SocketAddr>() {
                        if address.port() != 0
                            && !address.ip().is_unspecified()
                            && !peers.contains(&address.to_string())
                        {
                            peers.push(address.to_string());
                        }
                    }
                }
            }
            _ => {}
        }
    }
    Ok(Magnet {
        info_hash: hash.ok_or(ParseError(
            "Magnet link is missing a valid BitTorrent v1 info hash",
        ))?,
        name,
        trackers,
        peers,
        size,
    })
}

pub fn hex(bytes: &[u8]) -> String {
    const HEX: &[u8] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 15) as usize] as char);
    }
    out
}

/// SHA-1 as defined by FIPS 180-4; used only for BitTorrent v1 identifiers.
pub fn sha1(input: &[u8]) -> [u8; 20] {
    let mut data = input.to_vec();
    let bits = (input.len() as u64).wrapping_mul(8);
    data.push(0x80);
    while data.len() % 64 != 56 {
        data.push(0);
    }
    data.extend_from_slice(&bits.to_be_bytes());
    let mut state = [
        0x67452301u32,
        0xefcdab89,
        0x98badcfe,
        0x10325476,
        0xc3d2e1f0,
    ];
    for chunk in data.chunks_exact(64) {
        let mut words = [0u32; 80];
        for (i, word) in chunk.chunks_exact(4).enumerate() {
            words[i] = u32::from_be_bytes([word[0], word[1], word[2], word[3]]);
        }
        for i in 16..80 {
            words[i] = (words[i - 3] ^ words[i - 8] ^ words[i - 14] ^ words[i - 16]).rotate_left(1);
        }
        let [mut a, mut b, mut c, mut d, mut e] = state;
        for (i, word) in words.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | (!b & d), 0x5a827999),
                20..=39 => (b ^ c ^ d, 0x6ed9eba1),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8f1bbcdc),
                _ => (b ^ c ^ d, 0xca62c1d6),
            };
            let next = a
                .rotate_left(5)
                .wrapping_add(f)
                .wrapping_add(e)
                .wrapping_add(k)
                .wrapping_add(*word);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = next;
        }
        for (value, addition) in state.iter_mut().zip([a, b, c, d, e]) {
            *value = value.wrapping_add(addition);
        }
    }
    let mut out = [0u8; 20];
    for (chunk, value) in out.chunks_exact_mut(4).zip(state) {
        chunk.copy_from_slice(&value.to_be_bytes());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    fn torrent(name: &str, length: u64) -> Vec<u8> {
        let mut b = format!(
            "d4:infod6:lengthi{length}e4:name{}:{}12:piece lengthi4e6:pieces20:",
            name.len(),
            name
        )
        .into_bytes();
        b.extend_from_slice(&[0; 20]);
        b.extend_from_slice(b"ee");
        b
    }
    #[test]
    fn sha1_vectors() {
        assert_eq!(hex(&sha1(b"")), "da39a3ee5e6b4b0d3255bfef95601890afd80709");
        assert_eq!(
            hex(&sha1(b"abc")),
            "a9993e364706816aba3e25717850c26c9cd0d89d"
        );
        assert_eq!(
            hex(&sha1(
                b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"
            )),
            "84983e441c3bd26ebaae4aa1f95129e5e54670f1"
        );
    }
    #[test]
    fn parses_single_file() {
        let data = torrent("test.txt", 4);
        let parsed = parse_torrent(&data).unwrap();
        assert_eq!(parsed.name, "test.txt");
        assert_eq!(parsed.size, 4);
        assert_eq!(parsed.pieces, 1);
        assert!(!parsed.multi_file);
        assert_eq!(parsed.info_hash, hex(&sha1(&data[7..data.len() - 1])));
    }
    #[test]
    fn rejects_traversal() {
        assert!(parse_torrent(&torrent("../escape", 4)).is_err());
        assert!(!safe_relative_path("/etc/passwd"));
        assert!(!safe_relative_path("C:\\test"));
        assert!(safe_relative_path("folder/file.txt"));
    }
    #[test]
    fn magnet_hex_and_base32() {
        let hash = "cab507494d02ebb1178b38f2e9d7be299c86b862";
        let m = parse_magnet(&format!(
            "magnet:?xt=urn:btih:{hash}&dn=Hello+world&tr=https%3A%2F%2Fexample.com%2Fa&xl=123"
        ))
        .unwrap();
        assert_eq!(m.info_hash, hash);
        assert_eq!(m.name.as_deref(), Some("Hello world"));
        assert_eq!(m.trackers, ["https://example.com/a"]);
        assert_eq!(m.size, Some(123));
        assert_eq!(
            parse_magnet("magnet:?xt=urn:btih:ZJ5QF2K4QX7PRC74HGD6QOMV6DX6ZLBC")
                .unwrap()
                .info_hash
                .len(),
            40
        );
    }
    #[test]
    fn magnet_preserves_explicit_peer_addresses() {
        let hash = "cab507494d02ebb1178b38f2e9d7be299c86b862";
        let m = parse_magnet(&format!("magnet:?xt=urn:btih:{hash}&x.pe=192.0.2.1%3A6881&x.pe=%5B2001%3Adb8%3A%3A1%5D%3A51413&x.pe=192.0.2.1%3A6881,0.0.0.0%3A1,192.0.2.2%3A0,bad")).unwrap();
        assert_eq!(m.peers, ["192.0.2.1:6881", "[2001:db8::1]:51413"]);
        assert!(parse_magnet(hash).unwrap().peers.is_empty());
        let peers = (1..=130)
            .map(|index| format!("192.0.2.{index}:6881"))
            .collect::<Vec<_>>()
            .join(",");
        assert_eq!(
            parse_magnet(&format!("magnet:?xt=urn:btih:{hash}&x.pe={peers}"))
                .unwrap()
                .peers
                .len(),
            128
        );
    }
    #[test]
    fn rejects_invalid_inputs() {
        assert!(parse_magnet("https://example.com").is_err());
        assert!(parse_magnet("magnet:?dn=nohash").is_err());
        assert!(decode(b"i03e").is_err());
        assert!(decode(b"d1:bi1e1:ai2ee").is_err());
        assert!(decode(b"4:abc").is_err());
        assert!(decode(b"3:abcx").is_err());
    }
    #[test]
    fn parses_multifile() {
        let data = b"d4:infod5:filesld6:lengthi2e4:pathl1:aeed6:lengthi2e4:pathl1:beee4:name4:pack12:piece lengthi4e6:pieces20:00000000000000000000ee";
        let parsed = parse_torrent(data).unwrap();
        assert_eq!(parsed.files.len(), 2);
        assert_eq!(parsed.size, 4);
        assert!(parsed.multi_file);
        assert_eq!(default_folder_name(&parsed.name, parsed.multi_file), "pack");
    }
    #[test]
    fn folder_names_are_safe_on_all_platforms() {
        assert!(safe_folder_name("Game Pack"));
        assert!(!safe_folder_name(".."));
        assert!(!safe_folder_name("sub/folder"));
        assert!(!safe_folder_name("C:\\folder"));
        assert!(!safe_folder_name("CON"));
        assert!(!safe_folder_name("name."));
        assert_eq!(default_folder_name("Ubuntu.iso", false), "Ubuntu");
        assert_eq!(default_folder_name(".hidden", false), ".hidden");
    }
}
