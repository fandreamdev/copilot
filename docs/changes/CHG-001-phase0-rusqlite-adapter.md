# CHG-001: Phase 0 Repository Uses rusqlite

- Classification: C1 compatible implementation choice
- Status: Accepted for Phase 0 by ADR-002
- Date: 2026-08-04
- Affected scope: P0-04, P0-05, CI migration command

## Motivation

The execution plan's tool table names SQLx, while the authoritative architecture design section 2.3 explicitly permits “SQLx SQLite or rusqlite; use one Repository layer and do not mix them.” The Phase 0 repository uses only `rusqlite` with bundled modern SQLite. This keeps synchronous local transactions and fault-injection tests small while preserving the documented Repository boundary.

## Impact

- SRS/data contract: none; the checked-in DDL, foreign keys, WAL, JSON1, FTS5, hashes, and optimistic versions are unchanged.
- Compatibility/migration: database files are standard SQLite and do not encode driver-specific state.
- Tests: migrations run against in-memory, temporary restart, and application databases; transaction rollback and optimistic locking are covered.
- Cost/schedule: avoids introducing a second async database runtime during the PoC. No milestone delay.
- CI: `pnpm test:migrations` replaces the sample `sqlx migrate run` command and executes the same checked-in SQL through the selected driver.

## Rollback

If Phase 1 needs SQLx pooling or compile-time queries, replace only the Infrastructure Repository implementation, run both adapters against the migration fixtures, then remove `rusqlite`. Mixing drivers in production remains prohibited.

