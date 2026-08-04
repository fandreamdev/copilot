import type { PersistedScene, TaskStreamEvent } from "@novel-copilot/contracts";
import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { hashText } from "./sceneLogic";

const SCENE_ID = "scene_phase0";
const STORAGE_KEY = `novel-copilot:recovery:${SCENE_ID}`;

export interface SceneSaveInput {
  scene_id: string;
  content_json: Record<string, unknown>;
  plain_text: string;
  expected_version: number;
  content_hash: string;
}

export interface RecoveryRecord extends PersistedScene {
  recovery_at: string;
}

export function writeRecovery(input: Omit<SceneSaveInput, "content_hash">): void {
  const record: RecoveryRecord = {
    scene_id: input.scene_id,
    content_json: input.content_json,
    plain_text: input.plain_text,
    version: input.expected_version,
    content_hash: "pending",
    saved_at: new Date().toISOString(),
    recovery_at: new Date().toISOString()
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(record));
}

export function readRecovery(): RecoveryRecord | null {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as RecoveryRecord;
  } catch {
    return null;
  }
}

export async function loadScene(): Promise<PersistedScene | null> {
  const recovery = readRecovery();
  if (!isTauri()) return recovery;
  const persisted = await invoke<PersistedScene | null>("load_scene", { sceneId: SCENE_ID });
  if (recovery && (!persisted || recovery.recovery_at > persisted.saved_at)) return recovery;
  return persisted;
}

export async function saveScene(input: Omit<SceneSaveInput, "content_hash">): Promise<PersistedScene> {
  const request: SceneSaveInput = { ...input, content_hash: await hashText(input.plain_text) };
  if (isTauri()) {
    const saved = await invoke<PersistedScene>("save_scene", { request });
    localStorage.removeItem(STORAGE_KEY);
    return saved;
  }
  const saved: PersistedScene = {
    scene_id: input.scene_id,
    content_json: input.content_json,
    plain_text: input.plain_text,
    version: input.expected_version + 1,
    content_hash: request.content_hash,
    saved_at: new Date().toISOString()
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...saved, recovery_at: saved.saved_at }));
  return saved;
}

export async function streamMock(
  taskId: string,
  onEvent: (event: TaskStreamEvent) => void
): Promise<void> {
  if (isTauri()) {
    const channel = new Channel<TaskStreamEvent>();
    channel.onmessage = onEvent;
    await invoke("start_mock_stream", { taskId, prompt: "冷库门缓缓打开。", onEvent: channel });
    return;
  }

  const pieces = ["门外传来", "急促的脚步声，", "主角握紧手电，", "没有贸然出声。"];
  onEvent(envelope(0, "task.status", taskId, { status: "running", provider: "mock", model: "phase0" }) as TaskStreamEvent);
  for (const [index, text] of pieces.entries()) {
    await new Promise((resolve) => setTimeout(resolve, 45));
    onEvent(envelope(index + 1, "candidate.delta", taskId, { candidate_id: `candidate_${taskId}`, seq: index, text }) as TaskStreamEvent);
  }
  onEvent(envelope(5, "usage.update", taskId, { input_tokens: 18, output_tokens: 31 }) as TaskStreamEvent);
  onEvent(envelope(6, "task.completed", taskId, {
    candidate_id: `candidate_${taskId}`,
    last_seq: 3,
    content_hash: await hashText(pieces.join("")),
    is_truncated: false
  }) as TaskStreamEvent);
}

export async function cancelMock(taskId: string): Promise<void> {
  if (isTauri()) await invoke("cancel_mock_stream", { taskId });
}

export async function replayMock(taskId: string, lastEventId: number): Promise<TaskStreamEvent[]> {
  if (!isTauri()) return [];
  return invoke<TaskStreamEvent[]>("replay_mock_stream", {
    taskId,
    prompt: "冷库门缓缓打开。",
    lastEventId
  });
}

export async function saveCredential(provider: string, credential: string): Promise<void> {
  if (!isTauri()) throw new Error("请在桌面应用中使用系统凭据库");
  await invoke("store_credential", { provider, credential });
}

function envelope(id: number, event: string, taskId: string, payload: unknown) {
  return {
    id,
    event,
    task_id: taskId,
    trace_id: `trace_${taskId}`,
    timestamp: new Date().toISOString(),
    payload
  };
}
