# Changelog

## 1.0.0 — 2026-12-13

- Initial Flux desktop client: Rust / rqbit engine with a Tauri shell.
- Torrent file, magnet, info-hash and HTTP(S) input.
- Queue management, selective files, trackers, peers, speed graph and local persistence.
- English and Russian UI, dark theme and responsive browser demo.
- Compact desktop layout without a sidebar, vector branding and SVG interface icons.
- Resizable torrent details; pre-add file selection and size totals, explicit destination/subfolder, and separate disk-checking and network-transfer indicators.
- Platform-native TLS and SHA-1 backends; Windows builds no longer require NASM.
- Lighter native snapshots and lazy, virtualized torrent details; DHT lookup reuses the first response and magnet previews preserve discovered peers.
- Windows, macOS and Linux packaging configuration and release workflow.
