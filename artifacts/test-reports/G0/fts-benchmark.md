# Phase 0 Chinese FTS Benchmark

- Date: 2026-08-04
- Platform: Windows x64, bundled SQLite from `rusqlite 0.37`
- Corpus: 3,000 synthetic Chinese Scene documents
- Workload: 5 multi-character queries repeated 100 times (500 queries)
- Command: `cargo run --manifest-path apps/desktop/src-tauri/Cargo.toml --example fts_benchmark`

| Approach | Expected-result hits | Elapsed / 500 queries | Packaging |
|---|---:|---:|---|
| FTS5 `unicode61` | 0 | 16.246 ms | Built in, but unsuitable continuous Chinese recall |
| FTS5 `trigram` | 300,000 | 82.843 ms | Built in, no dictionary/runtime |
| Application bigram + FTS5 | 300,000 | 105.467 ms | Extra preprocessing and storage contract |

Decision: select FTS5 `trigram` for MVP manuscript search. Use structured exact entity lookup for one/two-character terms. Re-run against the Phase 6 large-project fixture before release; this Phase 0 smoke result does not claim the final 3-million-character P95 threshold.

