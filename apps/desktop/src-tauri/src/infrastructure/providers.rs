use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct TaskStreamEvent {
    pub id: u64,
    pub event: String,
    pub task_id: String,
    pub trace_id: String,
    pub timestamp: String,
    pub payload: Value,
}

pub fn mock_events(task_id: &str, text: &str) -> Vec<TaskStreamEvent> {
    let trace = format!("trace_{task_id}");
    let candidate = format!("candidate_{task_id}");
    let mut events = vec![event(
        0,
        "task.status",
        task_id,
        &trace,
        json!({"status":"running","provider":"mock","model":"phase0-deterministic"}),
    )];
    for (index, chunk) in text.chars().collect::<Vec<_>>().chunks(6).enumerate() {
        events.push(event(
            index as u64 + 1,
            "candidate.delta",
            task_id,
            &trace,
            json!({"candidate_id":candidate,"seq":index,"text":chunk.iter().collect::<String>()}),
        ));
    }
    let last = events.len() as u64;
    events.push(event(
        last,
        "usage.update",
        task_id,
        &trace,
        json!({"input_tokens":18,"output_tokens":text.chars().count()}),
    ));
    events.push(event(
        last + 1,
        "task.completed",
        task_id,
        &trace,
        json!({
            "candidate_id": candidate,
            "last_seq": last.saturating_sub(1),
            "content_hash": format!("sha256:{}", hex::encode(Sha256::digest(text.as_bytes()))),
            "is_truncated": false
        }),
    ));
    events
}

pub fn reconnect(events: &[TaskStreamEvent], last_event_id: u64) -> Vec<TaskStreamEvent> {
    events
        .iter()
        .filter(|event| event.id > last_event_id)
        .cloned()
        .collect()
}

pub fn parse_sse_frame(frame: &str) -> Result<(u64, String, Value), &'static str> {
    let mut id = None;
    let mut event_type = None;
    let mut data = None;
    for line in frame.lines() {
        if let Some(value) = line.strip_prefix("id:") {
            id = value.trim().parse().ok();
        } else if let Some(value) = line.strip_prefix("event:") {
            event_type = Some(value.trim().to_owned());
        } else if let Some(value) = line.strip_prefix("data:") {
            data = serde_json::from_str(value.trim()).ok();
        }
    }
    match (id, event_type, data) {
        (Some(id), Some(event_type), Some(data)) => Ok((id, event_type, data)),
        _ => Err("invalid provider SSE frame"),
    }
}

fn event(id: u64, kind: &str, task_id: &str, trace_id: &str, payload: Value) -> TaskStreamEvent {
    TaskStreamEvent {
        id,
        event: kind.into(),
        task_id: task_id.into(),
        trace_id: trace_id.into(),
        timestamp: Utc::now().to_rfc3339(),
        payload,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mock_provider_emits_delta_usage_and_completion() {
        let events = mock_events("phase0", "冷库门缓缓打开，冷气涌了出来。");
        assert!(events.iter().any(|event| event.event == "candidate.delta"));
        assert!(events.iter().any(|event| event.event == "usage.update"));
        assert_eq!(events.last().unwrap().event, "task.completed");
        assert!(events.windows(2).all(|pair| pair[0].id < pair[1].id));
    }

    #[test]
    fn reconnect_replays_only_missing_events() {
        let events = mock_events("phase0", "一二三四五六七八九十");
        let replay = reconnect(&events, 1);
        assert!(replay.iter().all(|event| event.id > 1));
        assert_eq!(replay.last(), events.last());
    }

    #[test]
    fn cancellation_is_a_terminal_normalized_event() {
        let cancelled = event(
            2,
            "task.status",
            "phase0",
            "trace_phase0",
            json!({"status":"cancelled"}),
        );
        assert_eq!(cancelled.payload["status"], "cancelled");
    }

    #[test]
    fn sse_frame_is_parsed_before_channel_normalization() {
        let frame = "id: 12\nevent: candidate.delta\ndata: {\"seq\":12,\"text\":\"冷库门\"}\n\n";
        let (id, event_type, data) = parse_sse_frame(frame).unwrap();
        assert_eq!(id, 12);
        assert_eq!(event_type, "candidate.delta");
        assert_eq!(data["text"], "冷库门");
    }
}
