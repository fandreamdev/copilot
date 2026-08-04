# Novel-Copilot 详细设计文档

> 文档版本：V1.0  
> 文档状态：MVP 详细设计基线  
> 编制日期：2026-08-04  
> 上游基线：[SRS](./Novel-Copilot_SRS.md)、[总体架构设计](./Novel-Copilot_总体架构设计文档.md)  
> 配套文档：[数据库与数据结构设计](./Novel-Copilot_数据库与数据结构设计文档.md)、[API 与 AI 流式交互规范](./Novel-Copilot_API接口与AI流式交互规范文档.md)

---

# 1. 设计范围与约束

## 1.1 目标

本文把五大核心模块细化为可编码的组件、接口、状态机和算法。实现基线为 Tauri 2 + React/TypeScript + TipTap + Rust 本地核心 + SQLite；所有跨语言 DTO 以 JSON Schema 为正式契约。

## 1.2 不变量

1. AI 输出只写候选，用户采纳后才创建正式正文版本。
2. Scene 是正文、细纲、Patch、校验和 Snapshot 的最小边界。
3. `base_version + content_hash` 同时保护正文写入和 Patch 应用。
4. 硬规则由本地代码判断；语义 Agent 只能增加有证据的问题。
5. Context Preview 与调用绑定同一个不可变 `context_package_id`。
6. API Key 不进入前端持久状态、SQLite、日志或项目包。

## 1.3 模块依赖

```mermaid
flowchart LR
    WS[Workspace] --> ED[Editor/Version]
    WS --> SB[Story Bible]
    WS --> PL[Plotter]
    WS --> CTX[Context Engine]
    CTX --> SB
    CTX --> PL
    CTX --> MEM[Memory/Retrieval]
    CTX --> ORCH[Agent Orchestrator]
    ORCH --> VAL[Validation]
    VAL --> SB
    RF[Refiner/Format] --> ED
    ED --> MEM
```

依赖通过 Application Port 实现，模块不得直接读取其他模块的数据库表。

---

# 2. 公共设计

## 2.1 标识、版本和时间

```ts
type EntityId = string;       // ULID
type Version = number;        // 从 1 单调递增
type ContentHash = `sha256:${string}`;
type UtcTimestamp = string;   // ISO-8601 UTC

interface VersionGuard {
  baseVersion: Version;
  baseContentHash?: ContentHash;
}
```

故事顺序使用 `volume.sort_order/chapter.sort_order/scene.sort_order`；实体引用只能用 ID。显示名、更名和拖拽不得改变引用。

## 2.2 应用错误

```ts
interface AppError {
  code: string;
  message: string;
  retryable: boolean;
  details?: Record<string, string | number | boolean | null>;
  requestId: string;
  traceId: string;
}
```

`details` 禁止包含正文全文、Prompt、密钥、Authorization 或本机用户名路径。

## 2.3 Repository 与事务

```ts
interface UnitOfWork {
  transaction<T>(work: (tx: TransactionContext) => Promise<T>): Promise<T>;
}

interface VersionedRepository<T> {
  get(projectId: string, id: string): Promise<T | null>;
  update(entity: T, expectedVersion: number, tx: TransactionContext): Promise<T>;
}
```

事务内禁止 LLM、embedding、文件和外部网络 I/O。事务外产生的候选在事务内重新检查版本。

## 2.4 领域事件

```ts
type DomainEvent =
  | { type: "SceneTextVersionCreated"; projectId: string; sceneId: string; versionId: string }
  | { type: "SceneLocked"; projectId: string; sceneId: string; sceneContentId: string }
  | { type: "OutlineConfirmed"; projectId: string; sceneId: string; outlineVersionId: string }
  | { type: "CanonicalEntityChanged"; projectId: string; entityType: string; entityId: string }
  | { type: "LedgerEntryConfirmed"; projectId: string; assetId: string; sceneId: string };
```

事件驱动缓存失效；可靠异步工作必须另写 `background_jobs`，不能只依赖内存事件。

---

# 3. Story Bible & Persona Engine 详细设计

## 3.1 类图

```mermaid
classDiagram
    class StoryBibleService {
      +createCharacter(command)
      +updateCharacter(command)
      +confirmCandidate(command)
      +getSceneView(sceneId)
    }
    class Character {
      +CharacterId id
      +Motivation motivation
      +PersonaRule[] rules
      +PersonaState[] states
      +Secret[] secrets
    }
    class PersonaRuleEngine {
      +matchRules(character, sceneSignals)
      +resolvePrecedence(rules)
      +detectConflicts(rules)
    }
    class RelationshipTimeline {
      +getDirectedView(from, to, scene)
      +appendChange(change)
    }
    class AssetLedger {
      +preview(entry)
      +confirm(entry)
      +balanceAt(assetId, sceneId)
    }
    class SnapshotBuilder {
      +build(projectId, sceneId)
      +invalidateBySource(sourceId)
    }
    StoryBibleService --> Character
    StoryBibleService --> PersonaRuleEngine
    StoryBibleService --> RelationshipTimeline
    StoryBibleService --> AssetLedger
    SnapshotBuilder --> RelationshipTimeline
    SnapshotBuilder --> AssetLedger
```

## 3.2 领域类型

```ts
interface Motivation {
  coreDesire: string;
  coreFear: string;
  moralFloors: string[];
  sacrificable: string[];
  nonSacrificable: string[];
}

interface PersonaRule {
  id: string;
  characterId: string;
  ifDescription: string;
  ifTags: string[];
  thenTendency: string;
  behaviorTags: string[];
  unlessDescription?: string;
  unlessTags: string[];
  priority: number; // 1..100
  category: "survival" | "motivation" | "promise" | "relationship" | "surface";
  effectiveFromSceneId?: string;
  effectiveToSceneId?: string;
  status: "active" | "disabled";
}

interface PersonaState {
  trueCognition: string;
  trueEmotion: string;
  outwardAttitude: string;
  outwardBehavior: string;
  hiddenReason?: string;
  leakSignals: string[];
  knowerIds: string[];
  povPolicy: "pov_only" | "omniscient_allowed" | "behavior_only";
}
```

## 3.3 IF-THEN 规则处理

```text
输入：当前 Scene 的参与者、目标、风险、事件标签、关系和资产变化
1. 按生效区间过滤 active 规则。
2. 使用 ifTags 与 Scene/action tags 做确定性初筛。
3. 检查 unlessTags；明确命中时排除规则。
4. 对自然语言条件调用 PersonaMatcher；失败回退标签结果并标低置信度。
5. 按 category precedence 排序：survival > motivation > promise > relationship > surface。
6. 同 category 再按 priority 降序。
7. 结论相反且优先级相同时产生规则配置冲突。
8. 返回命中规则 ID、证据、置信度和注入用压缩文本。
```

```ts
function compareRulePrecedence(a: PersonaRule, b: PersonaRule): number {
  const rank = { survival: 5, motivation: 4, promise: 3, relationship: 2, surface: 1 };
  return rank[b.category] - rank[a.category] || b.priority - a.priority;
}
```

## 3.4 表里双层可见性

```ts
function buildPersonaVisibility(
  state: PersonaState,
  povCharacterId: string | null,
  subjectCharacterId: string,
  narrativeMode: "first_person" | "third_person_limited" | "omniscient"
): { decisionContext: string; writableContext?: string; outwardContext: string } {
  const mayWriteInner =
    narrativeMode === "omniscient" && state.povPolicy === "omniscient_allowed" ||
    povCharacterId === subjectCharacterId && state.povPolicy !== "behavior_only";

  return {
    decisionContext: `${state.trueCognition}\n${state.trueEmotion}`,
    writableContext: mayWriteInner ? `${state.trueCognition}\n${state.trueEmotion}` : undefined,
    outwardContext: `${state.outwardAttitude}\n${state.outwardBehavior}`
  };
}
```

非 POV 角色内心可以影响模型的行为决策，但放在“不可直接叙述”区；Writer 输出后检查直接心理陈述。

## 3.5 有向关系

- `(from_character_id, to_character_id, effective_from_scene)` 定位一条关系版本。
- A→B 和 B→A 独立查询、独立变化。
- 单 Scene 任一数值变化绝对值 >20，必须绑定强事件或保留为 proposed。
- Context 只加载参与角色间的边，不加载全矩阵。

## 3.6 资产流水与 Snapshot

```ts
interface LedgerEntryDraft {
  assetId: string;
  delta: DecimalString;
  unit: string;
  effectiveSceneId: string;
  reason: string;
  sourceTextVersionId?: string;
  evidenceHash?: string;
}

async function previewLedgerEntry(entry: LedgerEntryDraft): Promise<LedgerPreview> {
  const asset = await assetRepo.require(entry.assetId);
  const delta = unitService.convert(entry.delta, entry.unit, asset.unit);
  const before = await ledgerRepo.balanceAt(asset.id, entry.effectiveSceneId);
  const after = decimalAdd(before, delta);
  if (asset.quantityMode === "exact" && decimalLt(after, "0")) {
    throw domainError("E_NEGATIVE_BALANCE");
  }
  await capacityValidator.checkProjected(asset, delta, entry.effectiveSceneId);
  return { before, delta, after, warnings: [] };
}
```

Snapshot 构建步骤：查询目标 Scene 的故事顺序 → 获取该时点有效角色版本/关系/规则 → 汇总 confirmed 流水 → 计算能力等级/冷却 → 计算容量各维度 → 规范化排序 → 生成 `source_fingerprint`。Snapshot 只缓存结果，失效后可重建。

## 3.7 主要异常

| 异常 | 处理 |
|---|---|
| 同名实体歧义 | 返回候选 ID，要求用户选择，不按名称合并 |
| 单位不兼容 | `E_UNIT_MISMATCH`，不创建 confirmed 流水 |
| 负库存/超容 | blocking；生成前不调用模型 |
| 未解锁/冷却中 | blocking；提供当前等级/解除时点证据 |
| 关系大幅变化无证据 | 保留 proposed，不能确认 |
| 来源正文恢复 | 派生事实/流水/Snapshot stale，排队重建 |

---

# 4. Plotter & Trope Engine 详细设计

## 4.1 组件

| 类/服务 | 方法 | 责任 |
|---|---|---|
| `OutlineTreeService` | `create/move/lock/delete` | 卷章 Scene 树与排序事务 |
| `OutlineVersionService` | `saveCandidate/confirm/restore` | 不可变细纲版本 |
| `SceneDecomposeUseCase` | `execute(command)` | 调 ScenePlanner、校验、保存候选 |
| `OutlineValidator` | `validate(outline, snapshot)` | Schema、承接、可达、资产、秘密 |
| `TropeEvaluator` | `evaluate(scene/chapter)` | 爽点闭环与烈度曲线 |
| `PromiseTracker` | `plant/progress/payoff/abandon` | 伏笔和读者承诺 |

## 4.2 树操作

```ts
async function reorderScenes(command: ReorderCommand): Promise<void> {
  await uow.transaction(async tx => {
    const chapter = await chapterRepo.require(command.projectId, command.chapterId, tx);
    versionGuard.require(chapter.version, command.baseVersion);
    const scenes = await sceneRepo.listByChapter(chapter.id, tx);
    assertSameMembers(scenes.map(x => x.id), command.orderedSceneIds);
    await sceneRepo.resequence(chapter.id, command.orderedSceneIds, tx);
    await jobRepo.enqueue("outline_dependency_check", { chapterId: chapter.id }, tx);
  });
}
```

排序使用一次事务重新编号。已含正文的 Scene 可移动但不可删除；移动后 Context 和相邻状态校验失效。

## 4.3 Scene 细纲确认

```mermaid
stateDiagram-v2
    [*] --> Draft
    Draft --> Candidate: Agent/手工保存
    Candidate --> Invalid: Schema/硬规则失败
    Candidate --> Confirmed: 用户确认且无 blocking
    Confirmed --> Locked: 用户锁定
    Confirmed --> Superseded: 新版本确认
    Locked --> Confirmed: 解锁并记录原因
```

确认条件：目标、POV、参与者、入/离场状态、冲突双方目标、障碍/代价、2～7 beats、情绪 1～100、目标字数齐全；角色可达、资产可用、秘密范围无 blocking。

## 4.4 爽点闭环算法

```ts
function evaluateTrope(t: TropeSpec): TropeIssue[] {
  const issues: TropeIssue[] = [];
  for (const field of ["setup", "pressure", "trigger", "payoff", "aftermath"] as const) {
    if (!t[field]?.trim()) issues.push({ code: `TROPE_MISSING_${field.toUpperCase()}` });
  }
  if (t.type === "face_slap" && !t.wrongBeliefBasis) {
    issues.push({ code: "TROPE_UNJUSTIFIED_OPPONENT", severity: "warning" });
  }
  if (t.crossScene && !t.payoffWindow) {
    issues.push({ code: "TROPE_MISSING_PAYOFF_WINDOW", severity: "blocking" });
  }
  return issues;
}
```

连续三个 Scene 烈度 ≥80 或连续五个 ≤30 产生节奏建议。烈度映射冲突规模、见证范围、收益和代价，不映射为感叹号数量。

---

# 5. Workspace & Editor UI 详细设计

## 5.1 三栏组件树

```text
WorkspacePage
├── WorkspaceHeader
├── LeftPane
│   ├── ChapterTree
│   ├── SceneOutlinePanel
│   └── StoryBibleContextPanel
├── CenterPane
│   ├── SceneToolbar
│   ├── SceneEditorHost
│   ├── CandidateDiffOverlay
│   └── ValidationDecorationLayer
├── RightPane
│   ├── AiCommandToolbox
│   ├── TaskQueuePanel
│   ├── IssuePanel
│   ├── ContextPreviewPanel
│   └── VersionHistoryPanel
└── WorkspaceStatusBar
```

## 5.2 状态同步

| 状态 | 所有者 | 更新 |
|---|---|---|
| Editor doc/selection/composition/undo | TipTap | ProseMirror Transaction |
| 项目、Scene、版本、任务、问题 | TanStack Query | Typed IPC + ETag |
| 栏宽、Tab、过滤器 | Zustand | 项目 UI 设置防抖保存 |
| 流式候选 | TaskStreamReducer | `(task,candidate,seq)` 归并 |

```ts
async function switchScene(nextSceneId: string): Promise<void> {
  await saveCoordinator.flushActiveScene();
  streamSubscriptions.unsubscribeView(activeSceneId); // 不取消任务
  const bootstrap = await queryClient.fetchQuery(sceneBootstrapQuery(nextSceneId));
  const recovery = await recoveryBuffer.get(nextSceneId);
  editorHost.hydrate(recovery?.isNewerThan(bootstrap) ? recovery : bootstrap.textVersion);
  workspaceStore.setActiveSceneAtomically(bootstrap);
}
```

后台事件不得覆盖 dirty editor。保存成功只更新版本属性，不通过 `setContent` 重置编辑器，以保护 Selection 和 IME。

## 5.3 TipTap Scene Block

```ts
import { Node, mergeAttributes } from "@tiptap/core";

export const SceneBlock = Node.create({
  name: "scene",
  group: "block",
  content: "block+",
  defining: true,
  isolating: true,

  addAttributes() {
    return {
      sceneId: { default: null, validate: (v: unknown) => typeof v === "string" },
      textVersionId: { default: null },
      outlineVersionId: { default: null },
      status: { default: "working" }
    };
  },

  parseHTML() { return [{ tag: "section[data-scene-id]" }]; },
  renderHTML({ HTMLAttributes }) {
    return ["section", mergeAttributes(HTMLAttributes, {
      "data-scene-id": HTMLAttributes.sceneId,
      "data-node-type": "scene"
    }), 0];
  }
});
```

需增加 ProseMirror `appendTransaction` 守卫：禁止嵌套 Scene、禁止普通删除 Scene 锚点、禁止跨 Scene AI 命令。业务元数据只存引用，不嵌入完整角色卡/Prompt。

Scene Block 持久化 JSON Schema：

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "novel-copilot://schema/editor-scene-block-v1",
  "type": "object",
  "additionalProperties": false,
  "required": ["type", "attrs", "content"],
  "properties": {
    "type": {"const": "scene"},
    "attrs": {
      "type": "object",
      "additionalProperties": false,
      "required": ["sceneId", "textVersionId", "outlineVersionId", "status"],
      "properties": {
        "sceneId": {"type": "string", "minLength": 1},
        "textVersionId": {"type": "string", "minLength": 1},
        "outlineVersionId": {"type": "string", "minLength": 1},
        "status": {"enum": ["working", "accepted", "locked"]}
      }
    },
    "content": {
      "type": "array",
      "minItems": 1,
      "items": {"type": "object"}
    }
  }
}
```

## 5.4 候选 Decoration

```ts
interface CandidateDecorationState {
  candidateId: string;
  baseTextHash: ContentHash;
  from: number;
  to: number;
  streamedText: string;
  status: "streaming" | "completed" | "stale" | "failed";
}
```

候选使用 Decoration 或右栏预览，不修改正式 doc。只有 `applyCandidate` 成功返回新版本后，前端以单个 Transaction 插入/替换文本，并在 transaction meta 写 `candidateId/newVersionId`。

## 5.5 Patch 应用

```ts
async function applyCandidate(cmd: ApplyCandidateCommand): Promise<AppliedVersion> {
  const current = editorSnapshot();
  if (current.hash !== cmd.baseTextHash) throw appError("E_PATCH_STALE");
  validateRanges(cmd.ranges, current.doc);

  const result = await ipc.applyAiCandidate({
    ...cmd,
    baseVersion: current.version,
    baseTextHash: current.hash
  });

  editor.commands.command(({ tr, dispatch }) => {
    for (const patch of sortDescending(result.patches)) {
      tr.replaceWith(patch.from, patch.to, schema.text(patch.text));
    }
    tr.setMeta("candidate-accept", result.sceneContentId);
    dispatch?.(tr);
    return true;
  });
  return result;
}
```

后端是 Patch 权威执行者，前端 Transaction 仅重现后端返回结果。锚点失效时不做模糊匹配，转为独立候选比较。

## 5.6 自动保存

- 普通输入 2 秒防抖；`Ctrl+S` 立即 flush。
- `client_operation_id` 保证重试不重复建版本。
- 自动保存可在 30 秒窗口合并；AI 采纳、净稿、排版、锁定、解锁、恢复必须命名版本。
- 冲突时保留本地文本，加载 base/local/server 三方 Diff。
- 写失败进入内存保护，恢复缓冲最多每 2 秒更新，提供紧急 TXT 导出。

---

# 6. Context & Prompt Pipeline 详细设计

## 6.1 组件类图

```mermaid
classDiagram
    class ContextBuilder {
      +build(request, capability) ContextPackage
    }
    class StateSnapshotPort {
      +atScene(projectId, sceneId)
    }
    class HybridRetriever {
      +retrieve(query, filters, limit)
    }
    class TokenBudgeter {
      +allocate(layers, capability, task)
    }
    class SummaryResolver {
      +freshest(scope, sourceVersions)
    }
    class PromptRegistry {
      +render(taskType, templateVersion, context)
    }
    class ContextPackageStore {
      +saveImmutable(package)
      +requireReady(id)
      +markStaleBySource(source)
    }
    ContextBuilder --> StateSnapshotPort
    ContextBuilder --> HybridRetriever
    ContextBuilder --> TokenBudgeter
    ContextBuilder --> SummaryResolver
    ContextBuilder --> PromptRegistry
    ContextBuilder --> ContextPackageStore
```

## 6.2 Pipeline 状态机

```mermaid
stateDiagram-v2
    [*] --> REQUESTED
    REQUESTED --> VERSION_CHECKED
    VERSION_CHECKED --> SNAPSHOT_READY
    SNAPSHOT_READY --> RETRIEVED
    RETRIEVED --> LAYERS_ASSEMBLED
    LAYERS_ASSEMBLED --> TOKEN_COUNTED
    TOKEN_COUNTED --> TRIMMED: 超预算且可裁剪
    TRIMMED --> TOKEN_COUNTED
    TOKEN_COUNTED --> READY: 预算内
    TOKEN_COUNTED --> OVERFLOW: L0-L4 超限
    READY --> USED: 用户确认启动任务
    READY --> STALE: 来源版本变化
    READY --> EXPIRED: TTL 到期
```

## 6.3 层级与预算

| 层 | 内容 | 不可变策略 |
|---|---|---|
| L0 | 系统安全、输出协议、素材不可信 | 不裁剪 |
| L1 | 任务、范围、目标长度/烈度 | 不裁剪 |
| L2 | Scene Target、POV、beats、透露边界 | 不裁剪 |
| L3 | Inventory/Ability/Hard Rules/Time | 只压缩字段 |
| L4 | Active Persona/IF-THEN/关系/内外层 | 保留命中规则 |
| L5 | 选区、当前正文、相邻正文 | 滑动窗口 |
| L6 | 摘要、事实、伏笔/RAG | Top-K 6～12 |
| L7 | 章卷目标、后续边界 | 压缩 |
| L8 | 文风、禁用词、样例 | 先删样例 |
| L9 | 灵感、低可信建议 | 首删 |

```ts
function allocateTokenBudget(model: ModelCapability, task: TaskSpec): TokenBudget {
  const estimate = estimateOutput(task);
  const outputReserved = Math.min(Math.ceil(estimate * 1.25), Math.floor(model.window * 0.25));
  const safetyMargin = Math.max(Math.ceil(model.window * 0.05), 1024);
  const inputLimit = Math.min(task.projectInputLimit, model.window - outputReserved - safetyMargin);
  if (inputLimit <= 0) throw appError("E_CONTEXT_OVERFLOW");
  return { inputLimit, outputReserved, safetyMargin };
}
```

## 6.4 组装伪代码

```ts
async function buildContext(req: ContextRequest): Promise<ContextPackage> {
  await versionGuard.assertCurrent(req.sourceVersions);
  const snapshot = await snapshotPort.atScene(req.projectId, req.sceneId);
  const layers = await buildRequiredLayers(req, snapshot); // L0..L4
  compactAndDeduplicate(layers);

  const budget = allocateTokenBudget(req.model, req.task);
  if (tokenizer.count(layers.required) > budget.inputLimit) {
    throw appError("E_CONTEXT_OVERFLOW", layerUsage(layers));
  }

  const retrieved = await retriever.retrieve({
    projectId: req.projectId,
    storyPoint: snapshot.storyPoint,
    entityIds: req.entityIds,
    knowledgeScope: snapshot.knowledgeScope,
    forbidFutureFacts: req.task.kind === "manuscript"
  });

  addOptionalLayers(layers, req, retrieved); // L5..L9
  trimInOrder(layers, ["L9", "L8_EXAMPLES", "L7_DETAILS", "L6_LOW_SCORE", "L5_DISTANT"]);
  const manifest = canonicalizeManifest(layers, budget);
  return contextStore.saveImmutable({ ...manifest, fingerprint: sha256(manifest) });
}
```

## 6.5 滑动窗口与摘要

1. 必保留选区、前后完整段落和上一 Scene 结尾衔接段。
2. 按段落/句界向前扩展，禁止切断 Unicode、引号对或 `SpecialBlock`。
3. 远端原文依次降级为最新 `Scene Summary → Chapter Summary → Volume Summary`。
4. 摘要源版本任一变化即 stale；stale 摘要只能作低可信建议，不能作硬事实。
5. 摘要服务失败时使用确认事实 + 截短原文，不阻断写作。

## 6.6 混合检索

```text
结构化过滤(project, effective range, canon, knowledge scope)
→ Entity exact + FTS5 BM25 + optional vector
→ fact fingerprint 去重
→ score = authority*.30 + entity*.25 + semantic*.20 + temporal*.15 + importance*.10
→ Top 20 重排 → 注入 6..12
```

硬规则结构化命中强制加入。正文任务禁止未来事实；同名实体不做字符串合并。

---

# 7. Agent Orchestrator 与角色校验详细设计

## 7.1 Orchestrator 组件

| 组件 | 输入 | 输出 |
|---|---|---|
| `TaskService` | AI Command | 幂等 Task、状态迁移 |
| `ContextGuard` | package ID | 当前/过期判断 |
| `BudgetGuard` | 估算费用、额度 | reserve/settle |
| `ConcurrencyGuard` | project/task type | semaphore lease |
| `ModelRouter` | 能力、预算、预授权 | Provider + model route |
| `PromptRenderer` | template + package | Provider request |
| `StreamAccumulator` | normalized events | 完整响应、usage、hash |
| `SchemaParser` | 响应、Schema | parsed result/repair |
| `CandidateService` | parsed + issues | 原子保存候选和任务终态 |

## 7.2 任务执行

```ts
async function executeTask(taskId: string): Promise<void> {
  const task = await taskRepo.require(taskId);
  const context = await contextStore.requireReady(task.contextPackageId);
  await contextGuard.assertCurrent(context);
  await budgetGuard.reserve(task, context.estimatedCost);
  const lease = await concurrencyGuard.acquire(task.projectId, task.taskType);

  try {
    const preIssues = await validatorPipeline.pre(context);
    if (hasBlocking(preIssues)) return void await taskService.block(task, preIssues);

    const route = await modelRouter.resolve(task, context);
    await taskService.transition(task.id, "RUNNING", route.auditData);
    const result = await streamAndAccumulate(task, route, context);
    const parsed = await schemaParser.parseOrRepairOnce(result.payload, task.outputSchemaId);
    const postIssues = await validatorPipeline.post(parsed, context);
    await candidateService.complete(task, parsed, result.usage, postIssues);
  } catch (error) {
    await failurePolicy.handle(task, normalizeError(error));
  } finally {
    await lease.release();
    await budgetGuard.settle(task.id);
  }
}
```

## 7.3 三层校验

| 层 | 内容 | 引擎 | 结果 |
|---|---|---|---|
| L1 | Schema、数量、容量、等级、冷却、生死、显式时间 | 本地确定性 | blocking/warning |
| L2 | 地点可达、时点状态、知情范围、规则版本 | 本地查询/规则 | blocking/warning |
| L3 | IF-THEN 行为、OOC、关系突变、隐性因果 | Consistency Agent | warning/suggestion |

L1/L2 故障且任务涉及对应硬约束时不得批量采纳或锁定。L3 故障保留候选并标记“语义校验未完成”。

## 7.4 正文动作抽取

角色校验先把候选正文转为动作候选：

```json
{
  "action_id": "act_01",
  "actor_id": "char_lin_ce",
  "verb": "abandon_rescue",
  "target_ids": ["char_child_01"],
  "trigger_tags": ["innocent_at_risk", "self_caused"],
  "decision_tags": ["retreat", "protect_secret"],
  "evidence_quote": "林策转身就走，没有再看被困的孩子。",
  "evidence_range": {"from": 212, "to": 235}
}
```

动作抽取结果仍是派生数据，必须保留正文范围。实体歧义时不作 OOC 断言。

## 7.5 角色 IF-THEN 违反判断

```ts
async function detectPersonaViolations(
  action: ActionCandidate,
  scene: SceneContext
): Promise<ValidationIssue[]> {
  const character = scene.snapshot.characters.get(action.actorId);
  if (!character) return [suggestion("PERSONA_ACTOR_UNRESOLVED", action.evidence)];

  const active = character.rules.filter(rule => isEffective(rule, scene.storyPoint));
  const preselected = active.filter(rule => overlap(rule.ifTags, action.triggerTags));
  const matched = await personaMatcher.match(preselected, action, scene);
  const applicable = matched
    .filter(x => !x.unlessMatched)
    .sort((a, b) => compareRulePrecedence(a.rule, b.rule));

  const issues: ValidationIssue[] = [];
  for (const match of applicable) {
    const compatibility = behaviorCompatibility(action.decisionTags, match.rule.behaviorTags);
    if (compatibility !== "contradiction") continue;

    const growthEvidence = findGrowthOrNewTriggerEvidence(
      scene.currentText,
      match.rule,
      action.evidenceRange
    );
    issues.push({
      type: "persona_rule_conflict",
      severity: match.rule.category === "survival" && !growthEvidence ? "warning" : "suggestion",
      message: growthEvidence ? "角色偏离有成长/新触发依据" : "角色行为与高优先级规则相反且缺少依据",
      evidenceA: action.evidence,
      evidenceB: ruleEvidence(match.rule),
      confidence: combineConfidence(match.confidence, compatibility),
      fingerprint: issueFingerprint(scene, action, match.rule)
    });
  }
  return deduplicateIssues(issues);
}
```

判定要求：

- 规则是倾向，不是剧本；不得因一次不同选择自动 blocking。
- 生存底线/明确禁区若由可判定事实违反，可提升为 blocking。
- 语义问题必须有正文证据 A 和设定证据 B。
- 置信度 <0.65 降为 suggestion；无定位范围不展示为可执行问题。
- “强制接受”必须记录理由，且只忽略当前来源版本。

## 7.6 四类写作 Agent 特化

| task type | 前置校验 | 输出后校验 |
|---|---|---|
| `scene_expand` | Scene/选区、版本、硬规则 | 选区外不变、beat、事实、越界下一 Scene |
| `trope_enhance` | 爽点闭环、允许改纲范围 | outline/text Patch 分离、收益/代价合法 |
| `dialogue_refine` | 单 Scene 对话、说话人映射 | 数字、秘密、谈判结果、称呼口吻 |
| `branch_predict` | Scene 目标、影响范围 | 恰好 3 项、代价/后果、核心事件差异 |

分支相似度由结构标签 Jaccard + embedding（可用时）+ 角色选择签名判断。两个分支核心事件或选择相同则仅补生成重复项一次。

---

# 8. Format & Refiner Engine 详细设计

## 8.1 规则模型

```ts
interface StyleRule {
  id: string;
  category: string;
  positivePattern: string;
  flags: "gu";
  negativePatterns: string[];
  scope: "prose" | "dialogue" | "all";
  threshold: { per1000Chars?: number; consecutive?: number };
  action: "detect" | "deterministic_patch" | "semantic_suggestion";
  priority: number;
  version: number;
}
```

## 8.2 检测流程

```ts
function detectStyleIssues(text: string, rules: StyleRule[], context: DetectContext): Finding[] {
  const protectedRanges = rangeParser.collect(text, [
    context.specialBlocks,
    context.userLockedRanges,
    context.characterCatchphrases,
    context.projectWhitelist,
    context.properNouns
  ]);
  const findings: Finding[] = [];
  for (const rule of rules.sort((a, b) => b.priority - a.priority)) {
    const positive = safeRegex(rule.positivePattern, rule.flags);
    const exclusions = rule.negativePatterns.flatMap(p => rangesOf(text, safeRegex(p, rule.flags)));
    for (const match of matchesOf(text, positive)) {
      if (overlapsAny(match.range, protectedRanges) || overlapsAny(match.range, exclusions)) continue;
      findings.push(toFinding(rule, match));
    }
  }
  return longestMatchFirstDedup(applyFrequencyThresholds(findings, text.length));
}
```

规则在发布前做 ReDoS 测试；单规则扫描 10 万字超过 50 ms 时运行期禁用并记录错误。

## 8.3 事实保护式润色

```text
原文 + findings + strength + protected facts
→ Refiner Agent 返回范围明确的 Patch
→ 实体/数字/单位比较
→ 极性比较（有/无、能/不能、死/活）
→ 因果结果/谈判结果比较
→ POV/知情范围比较
→ Scene beats 覆盖比较
→ 阻断不安全 Patch，保存其余候选
```

保护检查不可用时禁用“全部接受”，允许用户逐项人工审阅。

## 8.4 网文排版

Markdown 用 CommonMark AST，HTML 用安全 HTML Parser；禁止 regex 解析 HTML。

```ts
function formatNovel(ast: DocumentNode, profile: FormatProfile): FormatPatch[] {
  const output: BlockNode[] = [];
  for (const block of ast.blocks) {
    if (isSpecialBlock(block)) { output.push(block); continue; }
    const sentences = segmentChinese(block, { preservePairedQuotes: true });
    const annotated = annotateSentenceFlow(sentences); // speaker/subject/transition/reversal
    output.push(...paragraphize(annotated, profile));
  }
  const patches = diffBlocks(ast.blocks, normalizePunctuation(output));
  assertWordsUnchangedExceptAllowedPunctuation(ast, apply(ast, patches));
  return patches;
}
```

标准模板每段 1～3 句、120 中文字符优先拆分；单句模板按完整叙事句分段；同主体连续动作可保留 2～3 短句。引号未闭合时跳过该范围并产生发布问题。

---

# 9. 异常、重试与降级

## 9.1 Failure Policy

| 异常 | 自动处理 | 最大次数 | 最终状态 |
|---|---|---:|---|
| 网络瞬断/5xx | 全抖动指数退避 | 2 | `FAILED` 或成功 |
| 429 | `Retry-After` 优先 | 2 | `FAILED` |
| 401/403 | 不重试，提示凭据 | 0 | `FAILED` |
| 首 token 超 15 秒 | 提示慢响应，不自动重试 | 0 | 继续/取消 |
| 总超时 | 取消，保留完整流片段候选 | 0 | `CANCELLED/FAILED` |
| JSON 解析失败 | 结构修复 | 1 | `FAILED(E_OUTPUT_PARSE)` |
| 输出截断 | 同模型尾部继续 | 1 | completed/truncated |
| Context 超长 | 按固定顺序裁剪 | 本地循环 | `E_CONTEXT_OVERFLOW` |
| 硬规则冲突 | 不调用模型 | 0 | `BLOCKED` |
| 版本过期 | 不应用/不自动重发 | 0 | `STALE` |

```ts
function retryDelay(attempt: number, retryAfterMs?: number): number {
  if (retryAfterMs !== undefined) return retryAfterMs;
  return Math.random() * Math.min(8000, 500 * 2 ** attempt);
}
```

## 9.2 Token 超长降级

```text
1. 规范化去重 L0-L4；结构字段压缩。
2. 删除 L9。
3. 删除 L8 示例，保留风格规则。
4. L7 只保留章卷目标、承诺、禁止越界。
5. L6 Top-K 从 12 降至 6。
6. L5 从远到近按段落边界截短。
7. 用 current 摘要替代远端原文。
8. L0-L4 仍超限：失败，不静默换供应商。
```

## 9.3 Provider 降级

顺序：同供应商预设备用模型 → 缩小任务范围 → 低优先任务延后 → 本地规则替代轻度润色 → 只保留 L1/L2 校验。跨供应商仅在用户预授权后允许；模型窗口/tokenizer 变化必须重建 Context Package。

## 9.4 数据与编辑器故障

| 故障 | 处理 |
|---|---|
| SQLite busy | 最长 5 秒退避；保留编辑器 dirty 状态 |
| 磁盘满 | 内存保护、停止“已保存”状态、紧急导出 |
| 非法 editor JSON | Schema migration；失败则纯文本只读恢复 |
| FTS/Snapshot 失败 | 标记 failed/stale，回退结构化查询，后台重建 |
| App 崩溃 | 最新版本 + recovery buffer 合并提示 |
| SSE/Channel 断流 | 按 last seq 获取 snapshot/最终候选 |

---

# 10. 并发、缓存与后台任务

## 10.1 并发

- 单项目正文任务 semaphore 2；低成本后台 AI semaphore 2。
- 同一 Scene 可并存多个候选；采纳一个后同基线候选 stale。
- 保存事务不与流式请求共持锁。
- Scene 切换只取消视图订阅，不取消后台任务。

## 10.2 缓存键

```text
Context Cache = task_type + input_hash + source_versions + model_capability + prompt_version
Snapshot Cache = project_id + scene_id + canonical_source_fingerprint
AI Result Cache = task_type + context_fingerprint + parameters + model + temperature + schema_version
```

硬规则或正文版本变化按来源反向索引失效。缓存命中不得绕过预算、权限和当前版本检查。

## 10.3 Background Job

```ts
interface BackgroundJob {
  id: string;
  projectId: string;
  type: "memory_extract" | "summary_rebuild" | "snapshot_rebuild" | "fts_reindex" | "export";
  payload: Record<string, unknown>;
  status: "queued" | "running" | "retry_wait" | "completed" | "failed";
  attempts: number;
  runAfter: string;
  leaseUntil?: string;
}
```

Worker 以租约领取 Job；崩溃后租约超时重新排队。Job 必须幂等，使用来源版本/指纹避免重复回写。

---

# 11. 关键测试设计

## 11.1 组件测试

| 组件 | 必测用例 |
|---|---|
| Persona Rule | 优先级、UNLESS、冲突规则、低置信回退 |
| Asset Ledger | 负数、小数、单位换算、多维容量、撤销来源 |
| Outline | 重排、锁定、正文 Scene 删除阻断、相邻状态 |
| TipTap | IME、Scene 锚点、跨 Scene 选区、单事务采纳、三方 Diff |
| Context | 硬层不裁剪、未来事实、知情范围、摘要 stale、稳定 fingerprint |
| Orchestrator | 幂等、取消、429、解析修复、旧基线候选 |
| Refiner | 白名单、事实保护、正反向 regex、特殊块 |
| Formatter | 引号、对话换人、单句成段、词汇哈希不变 |

## 11.2 状态机属性

- `ACCEPTED` 候选不能再次接受。
- `STALE` 候选不能生成正式版本。
- `CONTEXT_READY` 前/用户确认前 Provider 调用次数为 0。
- blocking 预校验时 Provider 调用次数为 0。
- 任何正式 Text Version 都能追踪到 parent/reason/source task。
- 任何 confirmed ledger/fact 都能追踪到人工操作或正文证据。

## 11.3 性能

输入事务 P95 ≤50 ms；保存提交 P95 ≤200 ms；Context 缓存命中 P95 ≤500 ms；Provider delta 到 UI P95 ≤100 ms；10 万字格式预览 P95 ≤2 秒。测试在大项目 fixture 和并行流式任务下执行。

---

# 12. 实现清单

## 12.1 前端

- [ ] Typed IPC client 与统一错误处理。
- [ ] Query Key/ETag 与 Zustand UI Store。
- [ ] SceneBlock、SpecialBlock、Issue Mark、Protected Fact Mark。
- [ ] SaveCoordinator、RecoveryBuffer、ThreeWayDiff。
- [ ] TaskStreamReducer、候选 Decoration、四类 AI Command 表单。
- [ ] Story Bible Context Panel、Outline Tree、Issue/History/Context Panel。
- [ ] Refiner Review、手机宽度 Format Preview、Export UI。

## 12.2 本地核心

- [ ] UnitOfWork、Repository、迁移、FTS 和后台 Job Runner。
- [ ] StoryBible、PersonaRule、Relationship、AssetLedger、Snapshot。
- [ ] OutlineTree、OutlineVersion、TropeEvaluator、PromiseTracker。
- [ ] ContextBuilder、Retriever、TokenBudgeter、PromptRegistry。
- [ ] TaskService、ModelRouter、Provider Adapter、StreamAccumulator。
- [ ] L1/L2/L3 Validators、CandidateService、MemoryExtractor。
- [ ] StyleDetector、FactPreservationChecker、NovelFormatter、Exporter。
- [ ] Credential、日志脱敏、备份恢复和项目包安全。

## 12.3 完成定义

组件通过单元/契约/集成测试；跨语言 Schema fixture 一致；AI 输出不直写权威层；旧版本 Patch 被拒绝；密钥扫描为 0；离线核心写作可用；性能、恢复和 Golden Set 达到 SRS 门槛。
