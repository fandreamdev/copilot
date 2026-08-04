import Ajv2020 from "ajv/dist/2020";
import cases from "../fixtures/phase0.json";
import schema from "../../contracts/schemas/golden-case-v1.json";
import { describe, expect, it } from "vitest";

const ajv = new Ajv2020({ allErrors: true });
const validate = ajv.compile(schema);

function runOfflineMock(goldenCase: (typeof cases)[number]) {
  return {
    task_id: `mock_${goldenCase.id}`,
    task_type: goldenCase.task_type,
    status: "completed",
    candidate: `[Mock] ${goldenCase.input.scene_goal}`,
    schema_version: "golden-case-v1"
  };
}

describe("Phase 0 Golden Set", () => {
  it("contains exactly ten valid, unique offline fixtures", () => {
    expect(cases).toHaveLength(10);
    expect(new Set(cases.map((item) => item.id)).size).toBe(10);
    for (const item of cases) expect(validate(item), ajv.errorsText(validate.errors)).toBe(true);
  });

  it("runs all cases through the deterministic Mock contract offline", () => {
    for (const item of cases) {
      const output = runOfflineMock(item);
      expect(output).toMatchObject({ task_id: `mock_${item.id}`, status: "completed", schema_version: "golden-case-v1" });
      expect(output.candidate).toContain(item.input.scene_goal);
    }
  });
});
