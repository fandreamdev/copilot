# ADR-008: Credentials Only in the OS Store

- Status: Accepted
- Date: 2026-08-04
- Decision owner: TL/BE-A baseline

Store provider API keys through the `keyring` adapter backed by Windows Credential Manager. Commands permit write, existence checks, and delete, but never return plaintext to the WebView.

Alternatives considered: SQLite encryption, environment files, and browser storage. Each risks backup, log, bundle, or project-package leakage.

Consequences: project migration does not carry credentials and users reconfigure them on a new device. Logs contain provider IDs and safe error codes only. The disposable probe deletes its test entry after verification.

