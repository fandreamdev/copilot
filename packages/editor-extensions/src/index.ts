import { Node, mergeAttributes } from "@tiptap/core";

export const SceneBlock = Node.create({
  name: "scene",
  group: "block",
  content: "block+",
  defining: true,
  isolating: true,

  addAttributes() {
    return {
      sceneId: { default: null, validate: (value: unknown) => typeof value === "string" && value.length > 0 },
      textVersionId: { default: null },
      outlineVersionId: { default: null },
      status: { default: "working" }
    };
  },

  parseHTML() {
    return [{ tag: "section[data-scene-id]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "section",
      mergeAttributes(HTMLAttributes, {
        "data-scene-id": HTMLAttributes.sceneId,
        "data-node-type": "scene"
      }),
      0
    ];
  }
});

