# Phase 0 Architecture Decision Register

The eight decisions below were accepted in the architecture baseline on 2026-08-04 and verified by the Phase 0 implementation. Changes require a superseding ADR; accepted records are immutable.

| ADR | Decision | Status | Approval evidence |
|---|---|---|---|
| ADR-001 | Tauri 2 + Rust Core | Accepted | Architecture design section 15; Windows dev build |
| ADR-002 | SQLite authoritative store | Accepted | Migration/repository tests |
| ADR-003 | Scene editing boundary | Accepted | SceneBlock/IME tests |
| ADR-004 | Candidate isolation | Accepted | stream/base-hash/undo tests |
| ADR-005 | Deterministic pipeline | Accepted | Mock Provider/Golden tests |
| ADR-006 | Structured + FTS5 trigram | Accepted | Phase 0 FTS benchmark |
| ADR-007 | Tauri Channel / Provider SSE | Accepted | SSE/reconnect/Channel tests |
| ADR-008 | OS-only credentials | Accepted | Windows Credential Manager probe/secret scan |

G0 technical sign-off is recorded in `artifacts/test-reports/G0/phase0-verification.md` after the reproducible verification commands complete.

