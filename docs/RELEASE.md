# Release checklist

## Before publishing

- [ ] Run `npm ci`, `npm test`, `npm run build` and `cargo test --manifest-path Cargo.toml`.
- [ ] Run `cargo check --manifest-path src-tauri/Cargo.toml` on each target OS.
- [ ] Commit `src-tauri/Cargo.lock` after the first successful native build for reproducible releases.
- [ ] Verify real downloads on a legal test torrent: add, pause, resume, restart, selective files, seeding and removal with/without files.
- [ ] Verify `.torrent` association and `magnet:` registration on Windows, macOS and Linux.
- [ ] Test firewall/NAT behavior, DHT off/on, UPnP and global rate limits.
- [ ] Confirm no demo data is shipped into the native library (native starts empty).
- [ ] Review third-party licenses and include required notices in installers.
- [ ] Decide whether to keep MIT or replace it with your own commercial terms; obtain legal review.
- [ ] Publish privacy policy and support contact; do not claim anonymity or guaranteed speeds.

## Signing and packaging

- Windows: use an Authenticode certificate; configure Tauri signing and timestamping. Test MSI/NSIS on a clean machine.
- macOS: Apple Developer ID, signing identity and notarization; test both Intel and Apple Silicon where applicable.
- Linux: test `.deb` / `.rpm` / AppImage on target distributions and WebKitGTK versions.
- Use `npm run desktop:build` locally or the included GitHub Actions release workflow.
- The release workflow creates a **draft**. Inspect artifacts and checksums before publishing.

## Suggested product operations

- Keep a versioned changelog and documented minimum OS versions.
- Add crash reporting only with explicit opt-in; it is not included here.
- If selling licenses, add a separate licensing/payment backend and do not put secrets in the client.
- If adding auto-updates, use signed updater artifacts and test rollback behavior.
