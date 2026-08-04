# ADR-004: Candidate and Manuscript Isolation

- Status: Accepted
- Date: 2026-08-04
- Decision owner: TL/AI baseline

All model output remains Candidate state until explicit acceptance. Acceptance checks the base text SHA-256 and creates a new manuscript version; one-step undo restores the preceding editor snapshot.

Alternatives considered: live insertion and background overwrite. Both can corrupt authoritative text and interrupt IME/Selection.

Consequences: acceptance adds one user action. Stale candidates are rejected rather than fuzzily applied. Candidate state can be discarded without changing manuscript state.

