import { readRecovery, writeRecovery } from "./desktopApi";
import { describe, expect, it } from "vitest";

describe("crash recovery buffer", () => {
  it("writes edits synchronously so recovery loss stays below five seconds", () => {
    writeRecovery({ scene_id: "scene_phase0", content_json: { type: "doc" }, plain_text: "刚刚输入", expected_version: 2 });
    expect(readRecovery()?.plain_text).toBe("刚刚输入");
    expect(readRecovery()?.version).toBe(2);
  });
});
