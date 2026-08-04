# ADR-005: Deterministic Agent Pipeline

- Status: Accepted
- Date: 2026-08-04
- Decision owner: TL/AI baseline

Keep orchestration, state transitions, Schema validation, budgets, and writes in deterministic application code. Providers only emit normalized events and candidates.

Alternatives considered: an agent framework owning tools and transactions. This would make authoritative state transitions difficult to audit.

Consequences: the team maintains adapters and orchestration. Prompt and Schema versions remain traceable. The Phase 0 offline Mock is the contract reference and can be replaced without changing application state rules.

