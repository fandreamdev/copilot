export type SceneStatus = "working" | "accepted" | "locked";

export interface SceneDocument {
  type: "scene";
  attrs: {
    sceneId: string;
    textVersionId: string;
    outlineVersionId: string;
    status: SceneStatus;
  };
  content: Record<string, unknown>[];
}

export interface StreamEnvelope<T extends string, P> {
  id: number;
  event: T;
  task_id: string;
  trace_id: string;
  timestamp: string;
  payload: P;
}

export type TaskStreamEvent =
  | StreamEnvelope<"task.status", { status: string; provider: string; model: string }>
  | StreamEnvelope<"candidate.delta", { candidate_id: string; seq: number; text: string }>
  | StreamEnvelope<"candidate.snapshot", { candidate_id: string; last_seq: number; text: string; content_hash: string }>
  | StreamEnvelope<"usage.update", { input_tokens: number; output_tokens: number }>
  | StreamEnvelope<"task.completed", { candidate_id: string; last_seq: number; content_hash: string; is_truncated: boolean }>
  | StreamEnvelope<"task.failed", { error: { code: string; message: string; retryable: boolean } }>
  | StreamEnvelope<"heartbeat", Record<string, never>>;

export interface PersistedScene {
  scene_id: string;
  content_json: Record<string, unknown>;
  plain_text: string;
  version: number;
  content_hash: string;
  saved_at: string;
}

