# ADR-001: Tauri 2 and Rust Core

- Status: Accepted
- Date: 2026-08-04
- Decision owner: TL baseline

Use Tauri 2 with a React WebView and a Rust trusted core. Do not open a localhost service in MVP.

Alternatives considered: Electron/Node and a browser-only application. Both weaken the intended local SQLite, credential, file-permission, and process boundary.

Consequences: Windows requires WebView2 and Rust build tooling. IPC remains capability-limited and typed. A future container change must preserve Scene, Candidate, credential, and audit invariants and requires a superseding ADR.

