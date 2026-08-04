import type { TaskStreamEvent } from "@novel-copilot/contracts";

export interface CandidateState {
  taskId: string;
  candidateId: string;
  text: string;
  lastSeq: number;
  lastEventId: number;
  status: "idle" | "running" | "completed" | "cancelled" | "failed";
  gapDetected: boolean;
  usage?: { input: number; output: number };
}

export const emptyCandidate: CandidateState = {
  taskId: "",
  candidateId: "",
  text: "",
  lastSeq: -1,
  lastEventId: -1,
  status: "idle",
  gapDetected: false
};

export function reduceTaskStream(state: CandidateState, event: TaskStreamEvent): CandidateState {
  if (state.taskId && event.task_id !== state.taskId) return state;
  if (event.id <= state.lastEventId) return state;

  const common = { ...state, taskId: event.task_id, lastEventId: event.id };
  switch (event.event) {
    case "task.status":
      return { ...common, status: event.payload.status === "cancelled" ? "cancelled" : "running" };
    case "candidate.delta":
      if (event.payload.seq <= state.lastSeq) return common;
      if (event.payload.seq !== state.lastSeq + 1) return { ...common, gapDetected: true };
      return {
        ...common,
        candidateId: event.payload.candidate_id,
        text: state.text + event.payload.text,
        lastSeq: event.payload.seq
      };
    case "candidate.snapshot":
      return {
        ...common,
        candidateId: event.payload.candidate_id,
        text: event.payload.text,
        lastSeq: event.payload.last_seq,
        gapDetected: false
      };
    case "usage.update":
      return { ...common, usage: { input: event.payload.input_tokens, output: event.payload.output_tokens } };
    case "task.completed":
      return { ...common, candidateId: event.payload.candidate_id, status: "completed" };
    case "task.failed":
      return { ...common, status: "failed" };
    default:
      return common;
  }
}

export async function hashText(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return `sha256:${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

export async function candidateIsCurrent(baseHash: string, currentText: string): Promise<boolean> {
  return baseHash === (await hashText(currentText));
}

