# ADR-006: FTS5 Trigram for Chinese MVP Search

- Status: Accepted
- Date: 2026-08-04
- Decision owner: TL/BE-B baseline

Use SQLite FTS5 `trigram` for manuscript recall. Keep structured filters before FTS; leave vector search disabled and replaceable.

The Phase 0 benchmark used 3,000 Chinese documents and 500 queries. `unicode61` returned no continuous-substring hits; trigram and application bigram both returned all expected hits. Trigram was faster and required no additional tokenizer runtime.

Consequences: queries shorter than three Unicode characters require exact entity lookup or a fallback. Index size must be monitored at large-project scale. A future tokenizer must beat the checked-in benchmark and packaging constraints before superseding this record.

