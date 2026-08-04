import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import sceneSchema from "../schemas/editor-scene-block-v1.json";
import eventSchema from "../schemas/task-stream-event-v1.json";
import validScene from "../fixtures/editor-scene-block.valid.json";
import validEvent from "../fixtures/task-stream-event.valid.json";
import invalidEvent from "../fixtures/task-stream-event.invalid.json";
import { describe, expect, it } from "vitest";

const ajv = new Ajv2020({ allErrors: true });
addFormats(ajv);

describe("JSON Schema registry", () => {
  it("accepts the shared SceneBlock fixture", () => {
    expect(ajv.validate(sceneSchema, validScene), ajv.errorsText()).toBe(true);
  });

  it("accepts the shared provider event fixture", () => {
    expect(ajv.validate(eventSchema, validEvent), ajv.errorsText()).toBe(true);
  });

  it("rejects malformed provider events", () => {
    expect(ajv.validate(eventSchema, invalidEvent)).toBe(false);
  });
});
