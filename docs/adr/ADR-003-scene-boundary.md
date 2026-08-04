# ADR-003: Scene as the Smallest Creative Boundary

- Status: Accepted
- Date: 2026-08-04
- Decision owner: TL/FE-A baseline

Represent each editable Scene as an isolating, defining TipTap `SceneBlock` linked by stable IDs to outline and text versions.

Alternatives considered: chapter-wide documents and unconstrained paragraph ranges. Both make version binding, retrieval, and candidate staleness less reliable.

Consequences: cross-Scene commands must be decomposed. Scene anchors cannot be removed by ordinary text edits. A migration back to chapter documents would need lossless stable-ID mapping.

