# ADR-007: Tauri Channel Inbound and Provider SSE Outbound

- Status: Accepted
- Date: 2026-08-04
- Decision owner: TL/BE-B baseline

Use vendor SSE at the provider boundary, normalize frames in Rust, and deliver monotonic task events to the WebView through Tauri Channel. Do not expose a local HTTP port.

Alternatives considered: WebView direct provider calls and localhost SSE. Both expose credentials or expand the local attack surface.

Consequences: event IDs support replay and gap detection; snapshots recover missing deltas. Cancellation is an explicit state transition. A future loopback API must reuse the same application service and event schema.

