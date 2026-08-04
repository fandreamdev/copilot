import { useCallback, useEffect, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { SceneBlock } from "@novel-copilot/editor-extensions";
import { Check, KeyRound, LoaderCircle, PanelRightClose, Play, RotateCcw, Save, Square, Undo2, X } from "lucide-react";
import type { PersistedScene } from "@novel-copilot/contracts";
import { cancelMock, loadScene, replayMock, saveCredential, saveScene, streamMock, writeRecovery } from "./desktopApi";
import { candidateIsCurrent, emptyCandidate, hashText, reduceTaskStream } from "./sceneLogic";

const sceneId = "scene_phase0";
const initialContent = {
  type: "doc",
  content: [
    {
      type: "scene",
      attrs: {
        sceneId,
        textVersionId: "content_phase0_draft",
        outlineVersionId: "outline_phase0_v1",
        status: "working"
      },
      content: [{ type: "paragraph", content: [{ type: "text", text: "冷库门缓缓打开。" }] }]
    }
  ]
};

type SaveState = "loading" | "saved" | "dirty" | "saving" | "error";

export function App() {
  const [version, setVersion] = useState(0);
  const versionRef = useRef(0);
  const [saveState, setSaveState] = useState<SaveState>("loading");
  const [candidate, setCandidate] = useState(emptyCandidate);
  const [candidateBaseHash, setCandidateBaseHash] = useState("");
  const [candidateError, setCandidateError] = useState("");
  const [undoSnapshot, setUndoSnapshot] = useState<Record<string, unknown> | null>(null);
  const [credentialOpen, setCredentialOpen] = useState(false);
  const [credential, setCredential] = useState("");
  const [credentialStatus, setCredentialStatus] = useState("");
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const applyingRemote = useRef(false);

  const persist = useCallback(async (document: Record<string, unknown>, text: string) => {
    setSaveState("saving");
    try {
      const saved: PersistedScene = await saveScene({
        scene_id: sceneId,
        content_json: document,
        plain_text: text,
        expected_version: versionRef.current
      });
      versionRef.current = saved.version;
      setVersion(saved.version);
      setSaveState("saved");
    } catch {
      setSaveState("error");
    }
  }, []);

  const editor = useEditor({
    extensions: [StarterKit, SceneBlock],
    content: initialContent,
    editorProps: { attributes: { class: "scene-editor", "aria-label": "场景正文编辑器" } },
    onUpdate: ({ editor: currentEditor }) => {
      if (applyingRemote.current) return;
      const document = currentEditor.getJSON() as Record<string, unknown>;
      const text = currentEditor.getText();
      setSaveState("dirty");
      writeRecovery({ scene_id: sceneId, content_json: document, plain_text: text, expected_version: versionRef.current });
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => void persist(document, text), 700);
    }
  });

  useEffect(() => {
    if (!editor) return;
    let active = true;
    void loadScene().then((scene) => {
      if (!active) return;
      if (scene?.content_json) {
        applyingRemote.current = true;
        editor.commands.setContent(scene.content_json);
        applyingRemote.current = false;
        versionRef.current = scene.version;
        setVersion(scene.version);
      }
      setSaveState("saved");
    }).catch(() => setSaveState("error"));
    return () => { active = false; };
  }, [editor]);

  useEffect(() => () => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
  }, []);

  const generate = async () => {
    if (!editor || candidate.status === "running") return;
    const taskId = `phase0_${Date.now()}`;
    setCandidateBaseHash(await hashText(editor.getText()));
    setCandidateError("");
    setCandidate({ ...emptyCandidate, taskId, status: "running" });
    await streamMock(taskId, (event) => setCandidate((state) => reduceTaskStream(state, event)));
  };

  const applyCandidate = async () => {
    if (!editor || !candidate.text) return;
    if (!(await candidateIsCurrent(candidateBaseHash, editor.getText()))) {
      setCandidateError("正文已变化，候选已过期。请重新生成。");
      return;
    }
    setUndoSnapshot(editor.getJSON() as Record<string, unknown>);
    editor.commands.focus("end");
    editor.commands.insertContent([{ type: "paragraph", content: [{ type: "text", text: candidate.text }] }]);
    setCandidateError("");
  };

  const undoCandidate = () => {
    if (!editor || !undoSnapshot) return;
    editor.commands.setContent(undoSnapshot);
    setUndoSnapshot(null);
  };

  const storeCredential = async () => {
    setCredentialStatus("");
    try {
      await saveCredential("mock-openai-compatible", credential);
      setCredential("");
      setCredentialStatus("已写入系统凭据库");
    } catch (error) {
      setCredentialStatus(error instanceof Error ? error.message : "凭据写入失败");
    }
  };

  const recoverStream = async () => {
    const replay = await replayMock(candidate.taskId, candidate.lastEventId);
    for (const event of replay) setCandidate((state) => reduceTaskStream(state, event));
  };

  const saveLabel: Record<SaveState, string> = {
    loading: "正在恢复",
    dirty: "待保存",
    saving: "正在保存",
    saved: `已保存 v${version}`,
    error: "保存失败"
  };

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand-block">
          <span className="brand-mark">NC</span>
          <div><strong>Novel-Copilot</strong><span>Phase 0 / 冷库入口</span></div>
        </div>
        <div className={`save-indicator ${saveState}`}>
          {saveState === "saving" || saveState === "loading" ? <LoaderCircle size={15} className="spin" /> : <Save size={15} />}
          {saveLabel[saveState]}
        </div>
        <button className="icon-button" title="配置模型凭据" aria-label="配置模型凭据" onClick={() => setCredentialOpen((open) => !open)}>
          <KeyRound size={18} />
        </button>
      </header>

      {credentialOpen && (
        <div className="credential-bar">
          <label htmlFor="credential">OpenAI-compatible API Key</label>
          <input id="credential" type="password" value={credential} onChange={(event) => setCredential(event.target.value)} autoComplete="off" />
          <button className="command-button" disabled={!credential} onClick={() => void storeCredential()}><Check size={16} />保存</button>
          <span role="status">{credentialStatus}</span>
          <button className="icon-button" title="关闭" aria-label="关闭凭据设置" onClick={() => setCredentialOpen(false)}><X size={17} /></button>
        </div>
      )}

      <div className="workspace">
        <aside className="left-panel" aria-label="故事圣经">
          <div className="panel-heading"><div><span className="eyebrow">Story Bible</span><h2>当前场景</h2></div></div>
          <section className="context-section">
            <h3>场景契约</h3>
            <dl>
              <div><dt>目标</dt><dd>确认冷库是否安全</dd></div>
              <div><dt>视角</dt><dd>林默 / 第三人称限知</dd></div>
              <div><dt>时点</dt><dd>断电后第 3 天 21:40</dd></div>
            </dl>
          </section>
          <section className="context-section">
            <h3>参与者</h3>
            <div className="entity-row"><span className="avatar">林</span><div><strong>林默</strong><small>谨慎 · 手电剩余 42%</small></div></div>
            <div className="entity-row"><span className="avatar muted">周</span><div><strong>周婧</strong><small>在入口警戒</small></div></div>
          </section>
          <section className="context-section">
            <h3>硬约束</h3>
            <ul className="rule-list"><li>冷库门不能从内部反锁</li><li>不得透露备用仓位置</li></ul>
          </section>
        </aside>

        <section className="editor-panel">
          <div className="editor-header">
            <div><span className="eyebrow">Scene 01</span><h1>冷库入口</h1></div>
            <div className="editor-meta"><span>工作稿</span><span>自动恢复 &lt; 5s</span></div>
          </div>
          <EditorContent editor={editor} />
          <footer className="editor-footer">
            <span>{editor?.getText().length ?? 0} 字</span>
            <span>UTF-8</span>
            <span>SceneBlock</span>
          </footer>
        </section>

        <aside className="right-panel" aria-label="候选与问题">
          <div className="panel-heading">
            <div><span className="eyebrow">Copilot</span><h2>候选草稿</h2></div>
            <PanelRightClose size={18} aria-hidden="true" />
          </div>
          <div className="task-toolbar">
            <button className="command-button primary" disabled={candidate.status === "running"} onClick={() => void generate()}>
              <Play size={16} />生成后续
            </button>
            {candidate.status === "running" && (
              <button className="icon-button" title="取消生成" aria-label="取消生成" onClick={() => void cancelMock(candidate.taskId)}><Square size={16} /></button>
            )}
          </div>
          <div className={`candidate-surface ${candidate.status}`} aria-live="polite">
            {candidate.text ? <p>{candidate.text}</p> : <div className="empty-candidate">等待场景候选</div>}
            {candidate.status === "running" && <LoaderCircle size={16} className="spin stream-spinner" />}
          </div>
          {candidate.text && (
            <div className="diff-preview">
              <span className="eyebrow">Append diff</span>
              <p><ins>{candidate.text}</ins></p>
            </div>
          )}
          {candidateError && <div className="issue-message" role="alert">{candidateError}</div>}
          <div className="candidate-actions">
            <button className="command-button primary" disabled={candidate.status !== "completed"} onClick={() => void applyCandidate()}><Check size={16} />采纳候选</button>
            <button className="command-button" disabled={!undoSnapshot} onClick={undoCandidate}><Undo2 size={16} />撤销采纳</button>
          </div>
          <section className="issue-section">
            <div className="section-title"><h3>问题</h3><span>0 阻断</span></div>
            <div className="issue-ok"><Check size={16} /><span>场景硬约束未发现冲突</span></div>
          </section>
          {candidate.gapDetected && <button className="command-button" onClick={() => void recoverStream()}><RotateCcw size={16} />恢复流缺口</button>}
        </aside>
      </div>
    </main>
  );
}
