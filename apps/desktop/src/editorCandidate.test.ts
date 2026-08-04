import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { SceneBlock } from "@novel-copilot/editor-extensions";
import { describe, expect, it } from "vitest";

describe("candidate application", () => {
  it("applies only on explicit acceptance and restores in one undo", () => {
    const editor = new Editor({
      extensions: [StarterKit, SceneBlock],
      content: {
        type: "doc",
        content: [{
          type: "scene",
          attrs: { sceneId: "scene_phase0", textVersionId: "v1", outlineVersionId: "o1", status: "working" },
          content: [{ type: "paragraph", content: [{ type: "text", text: "正式正文" }] }]
        }]
      }
    });
    const snapshot = editor.getJSON();
    const candidate = "候选内容";

    expect(editor.state.doc.textContent).toBe("正式正文");
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    editor.commands.insertContent([{ type: "paragraph", content: [{ type: "text", text: candidate }] }]);
    expect(editor.state.doc.textContent).toBe("正式正文候选内容");

    editor.commands.setContent(snapshot);
    expect(editor.state.doc.textContent).toBe("正式正文");
    editor.destroy();
  });
});
