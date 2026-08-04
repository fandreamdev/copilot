# G0 Phase 0 Verification Record

- Review date: 2026-08-04
- Result: PASS
- Gate: G0 technical feasibility
- Reproduction: `corepack pnpm g0:verify`

## Automated evidence

| Gate | Result | Evidence |
|---|---|---|
| TypeScript strict/lint | PASS | all 4 workspace projects |
| Frontend/contract tests | PASS | 12 tests: contracts 3, Golden 2, desktop 7 |
| Rust tests | PASS | 11 tests: migrations, restart, transaction, lock, contract, SSE/provider |
| Rust format/Clippy | PASS | `cargo fmt --check`; all targets with `-D warnings` |
| Production frontend build | PASS | Vite build, largest chunk 400.69 kB |
| Secret scan | PASS | 94 tracked files; no key/private-key/bearer patterns |
| Windows credential store | PASS | disposable write/exist/delete probe; entry removed |
| Chinese FTS benchmark | PASS | trigram selected; full expected-result recall in smoke corpus |

## G0 acceptance

1. Single Scene edit/save/restart recovery: PASS. TipTap SceneBlock, synchronous recovery buffer, SQLite save, and idempotent restart migrations are tested.
2. Mock Provider stream isolated in the right panel: PASS. delta/usage/completed events never mutate the editor before acceptance.
3. Candidate base hash and one-step undo: PASS. stale hash rejection and pre-acceptance snapshot restoration are tested.
4. Six core tables and support tables: PASS. `projects/personas/inventories/outlines/scene_contents/token_logs` plus AI/audit support tables migrate successfully.
5. API Key only in OS Credential Store: PASS. Windows Credential Manager probe succeeded; no plaintext read command exists.
6. Chinese FTS decision recorded: PASS. FTS5 trigram selected in ADR-006 and benchmark report.
7. Container/database/editor blockers: PASS. ADR-001 through ADR-008 are Accepted; no replacement decision remains open.

## Runtime evidence

- `tauri dev` built `target/debug/novel-copilot.exe` and opened a responsive `Novel-Copilot` Windows window.
- Application data created `novel-copilot.db`, `-wal`, and `-shm` under the Tauri application data directory.
- Browser rendering at 1366x768 returned HTTP 200 and is captured in `workspace-1366x768.png`.
- Native IME candidate-window behavior remains in the repeatable manual runbook because jsdom verifies composition/Selection transactions but cannot render a Windows IME candidate window.

Engineering gate sign-off: Phase 0 implementation satisfies P0-01 through P0-12 and the seven G0 technical criteria. Phase 1 work may begin subject to product scheduling.
