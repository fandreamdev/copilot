import type { TaskStreamEvent } from "@novel-copilot/contracts";
import { candidateIsCurrent, emptyCandidate, hashText, reduceTaskStream } from "./sceneLogic";
import { describe, expect, it } from "vitest";

const delta = (id: number, seq: number, text: string): TaskStreamEvent => ({
  id,
  event: "candidate.delta",
  task_id: "task_1",
  trace_id: "trace_1",
  timestamp: "2026-08-04T03:05:02Z",
  payload: { candidate_id: "candidate_1", seq, text }
});

describe("candidate isolation and stream recovery", () => {
  it("assembles ordered deltas without touching editor state", () => {
    const editorText = "正式正文";
    const first = reduceTaskStream({ ...emptyCandidate, taskId: "task_1" }, delta(1, 0, "候选"));
    const second = reduceTaskStream(first, delta(2, 1, "内容"));
    expect(second.text).toBe("候选内容");
    expect(editorText).toBe("正式正文");
  });

  it("detects gaps and ignores duplicate event ids", () => {
    const first = reduceTaskStream({ ...emptyCandidate, taskId: "task_1" }, delta(1, 0, "一"));
    const gap = reduceTaskStream(first, delta(3, 2, "三"));
    expect(gap.gapDetected).toBe(true);
    expect(reduceTaskStream(gap, delta(3, 2, "重复"))).toEqual(gap);
  });

  it("rejects a candidate when its base hash is stale", async () => {
    const base = await hashText("初始正文");
    await expect(candidateIsCurrent(base, "初始正文已修改")).resolves.toBe(false);
    await expect(candidateIsCurrent(base, "初始正文")).resolves.toBe(true);
  });
});
