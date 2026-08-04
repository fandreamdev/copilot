import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { App } from "./App";

describe("Phase 0 workspace smoke", () => {
  it("renders editor and isolated candidate panel", async () => {
    render(<App />);
    expect(await screen.findByLabelText("场景正文编辑器")).toBeInTheDocument();
    expect(screen.getByRole("complementary", { name: "候选与问题" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "生成后续" })).toBeEnabled();
  });
});

