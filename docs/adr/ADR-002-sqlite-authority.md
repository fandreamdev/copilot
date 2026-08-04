# ADR-002: SQLite as the Authoritative Transaction Store

- Status: Accepted
- Date: 2026-08-04
- Decision owner: TL/BE-A baseline

Use bundled SQLite with WAL, foreign keys, JSON1, FTS5, and one Repository abstraction (`rusqlite` in the Phase 0 implementation). Browser storage is only a short-lived recovery buffer.

Alternatives considered: embedded document stores, PostgreSQL, and mixed SQL libraries. They add deployment or transaction ambiguity without improving the single-user MVP.

Consequences: migrations are explicit and forward-only; failure recovery uses backups and transactions. Multi-user collaboration requires a future architecture change. Replacing SQLite requires export/import parity before rollback.

