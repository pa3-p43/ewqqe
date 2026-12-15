# Flux patch for rqbit DHT 5.3.0

This is the `crates/dht` package from `ikatson/rqbit` tag `8.1.0` (Apache-2.0), copied here solely to make a small, reproducible compatibility patch for `librqbit 8.1.0`. The upstream license is in `LICENSE`.

Flux changes:

- Reuse the first DHT response in `RecursiveRequest::request_one` instead of issuing the same UDP request twice and discarding the first result. This also avoids announcing from a response that is not actually used.
- Reduce the per-node UDP response timeout from 60 seconds to 5 seconds. DHT requests fan out in parallel and the engine periodically re-queries; a dead node should not delay a peer lookup for up to two minutes.
- Clone the routing table and serialize to a bounded in-memory buffer before disk I/O so routing/peer-store locks are not held during writes. Run periodic persistence with `spawn_blocking` rather than on the Tokio executor.
- Add a third standard public DHT bootstrap endpoint (`router.bittorrent.com:6881`) alongside the existing Transmission and libtorrent endpoints.
- Add a regression test that verifies a recursive lookup sends exactly one request and returns peers from the first response.

The sibling dependency paths were removed from `Cargo.toml` so this standalone package resolves its existing rqbit dependencies from crates.io. No networking is performed by the regression test.
