# Phase 0 G0 Reproduction Runbook

## Automated gates

```powershell
corepack pnpm install --frozen-lockfile
corepack pnpm g0:verify
cargo run --manifest-path apps/desktop/src-tauri/Cargo.toml --example fts_benchmark
cargo run --manifest-path apps/desktop/src-tauri/Cargo.toml --example credential_probe
```

## Windows desktop walkthrough

1. Run `corepack pnpm tauri dev`; confirm the 1366x768 three-column workspace opens.
2. Place the caret mid-paragraph, enter Chinese through an IME, and confirm the caret/selection does not jump.
3. Edit the Scene, wait for the saved version indicator, close and reopen the app, and confirm the Scene is restored.
4. For crash recovery, type a unique marker and terminate the process within five seconds. Reopen and confirm the synchronous WebView recovery buffer wins over an older SQLite version.
5. Generate a Mock candidate. Confirm deltas appear only in the right panel. Edit正文 before acceptance and confirm stale-base rejection.
6. Generate again, accept, then use one-step undo and confirm the pre-acceptance document returns.
7. Open credential settings and save a disposable key. Confirm only an existence result is exposed; delete the entry after the test.

Automated tests cover the same invariants without requiring a paid model or network. Manual IME behavior must still be sampled with the team's target Windows IMEs because jsdom can validate composition/Selection transactions but not native candidate-window rendering.

