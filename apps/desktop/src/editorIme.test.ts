import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { SceneBlock } from "@novel-copilot/editor-extensions";
import { describe, expect, it } from "vitest";

describe("TipTap SceneBlock Chinese IME PoC", () => {
  it("keeps the Scene anchor and Selection stable around composition input", () => {
    const element = document.createElement("div");
    document.body.appendChild(element);
    const editor = new Editor({
      element,
      extensions: [StarterKit, SceneBlock],
      content: {
        type: "doc",
        content: [{
          type: "scene",
          attrs: { sceneId: "scene_phase0", textVersionId: "v1", outlineVersionId: "o1", status: "working" },
          content: [{ type: "paragraph", content: [{ type: "text", text: "冷库" }] }]
        }]
      }
    });

    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    const before = editor.state.selection.from;
    editor.view.dom.dispatchEvent(new CompositionEvent("compositionstart", { data: "门" }));
    editor.commands.insertContent("门");
    editor.view.dom.dispatchEvent(new CompositionEvent("compositionend", { data: "门" }));

    expect(editor.state.doc.textContent).toBe("冷库门");
    expect(editor.state.doc.firstChild?.type.name).toBe("scene");
    expect(editor.state.doc.firstChild?.attrs.sceneId).toBe("scene_phase0");
    expect(editor.state.selection.from).toBe(before + 1);
    editor.destroy();
  });
});
