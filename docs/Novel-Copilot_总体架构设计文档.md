# Novel-Copilot 总体架构设计文档

> 系统名称：AI 网文爆款创作助手系统（Novel-Copilot）  
> 文档版本：V1.0  
> 文档状态：MVP 架构基线  
> 编制日期：2026-08-04  
> 目标读者：架构师、Tech Lead、前端/桌面端/AI 工程师、测试与安全工程师  
> 上游基线：[业务需求文档](./AI网文爆款创作助手_BRD.md)、[产品需求文档](./Novel-Copilot_PRD.md)、[软件需求规格说明书](./Novel-Copilot_SRS.md)

---

## 0. 文档控制

### 0.1 目的

本文定义 Novel-Copilot MVP 的总体技术架构、进程边界、分层职责、技术栈、五大核心模块、数据流、Agent 编排、本地优先安全模型、质量属性和代码组织。本文是详细设计、数据库迁移、接口定义和工程拆分的架构约束，不替代 SRS 中的完整字段与验收要求。

### 0.2 架构决策摘要

| 决策项 | MVP 基线 | 决策理由 |
|---|---|---|
| 桌面容器 | Tauri 2 | 安装体积小、权限面可控、原生凭据/文件能力清晰 |
| 前端 | React + TypeScript + Vite | TipTap 生态成熟、状态与组件边界清晰、团队可测试性强 |
| 富文本 | TipTap/ProseMirror | 事务、Selection、Schema、Decoration 和插件机制满足 Scene Block |
| 前端状态 | TanStack Query + Zustand + TipTap State | 服务端状态、UI 状态、编辑器状态分离，减少双向同步错误 |
| 本地核心 | Rust + Tauri Commands | SQLite、文件、密钥、网络和任务队列不暴露给 WebView |
| 数据库 | SQLite WAL + FTS5 + JSON1 | 单机事务可靠、易备份迁移、支持本地全文检索 |
| Agent 编排 | Rust 自研确定性 Pipeline | 状态、版本、预算、校验和落库不能委托给 LLM |
| LLM 接入 | Provider Adapter + HTTPS/SSE | 统一 OpenAI/Claude/DeepSeek 差异，支持替换和契约测试 |
| 向量检索 | 可插拔，MVP 默认关闭 | 先用结构化过滤 + FTS；避免打包和隐私复杂度过早扩张 |
| LangChain/LlamaIndex | 不进入核心链路 | 可用于未来实验性检索，不拥有事务、状态机或权威数据 |

### 0.3 规范性约束

1. 所有 AI 输出必须先进入候选层，未经用户确认不得覆盖正文、细纲或 Story Bible。
2. Scene 是规划、生成、版本、校验、锁定和记忆回写的最小边界。
3. SQLite 是唯一事务权威库；FTS、摘要、Snapshot、向量和缓存均可重建。
4. API Key 只能存入操作系统凭据库，不得进入 WebView、SQLite、日志或项目包。
5. 数量、容量、等级、冷却、版本和显式时间由代码判定，LLM 无权推翻。
6. 前端不得直接访问数据库、文件系统、凭据库或第三方模型 Endpoint。
7. 跨供应商降级必须由用户预授权；系统不得因模型失败隐式改变数据接收方。

---

# 1. 架构目标与约束

## 1.1 业务目标映射

| 业务目标 | 架构响应 |
|---|---|
| 场景初稿可用率 | Scene 细纲契约、最小上下文、候选 Diff、后置校验 |
| 长篇一致性 | 时点 Snapshot、结构化事实、资产流水、混合检索、三层校验 |
| 作者控制权 | 候选隔离、乐观锁、命名版本、人工回写、审计事件 |
| 本地隐私 | 单机权威数据、OS 凭据、出站预览、最小化 Context Package |
| 控制模型成本 | Token 预算、规则优先、任务模型路由、缓存和硬预算闸门 |
| 离线可写 | 编辑、Story Bible、规则检查、搜索、排版和导出均在本地运行 |

## 1.2 关键质量属性

| 属性 | 目标 | 架构手段 |
|---|---|---|
| 正确性 | 不污染权威数据、不错误应用旧候选 | 版本绑定、事务、指纹、候选状态机 |
| 性能 | 输入 P95 ≤ 50 ms；首字可见 P95 < 1.5 s（基准 Provider） | WebView 不阻塞、流式增量、后台任务、局部加载 |
| 可恢复性 | 崩溃最多丢失 5 秒未保存输入 | WAL、2 秒防抖、恢复缓冲、命名 Snapshot |
| 可替换性 | 模型供应商与编辑器周边可替换 | Ports & Adapters、标准事件、领域 DTO |
| 可观测性 | 任一候选可追踪到上下文和成本 | `trace_id`、Context manifest、任务事件和审计 |
| 安全性 | 密钥泄露为 0，跨项目串数据为 0 | Rust 边界、凭据库、`project_id`、IPC 白名单 |

## 1.3 容量基线

- 单项目：500 章、300 万中文字、10 万文本版本、1 万确认事实。
- 前端一次只挂载当前章或有限相邻 Scene，不加载整书为单一 ProseMirror 文档。
- 默认单项目最多 2 个正文生成任务、2 个低成本后台任务并发。
- 任务流式 delta 只作临时展示；最终候选以完整响应和哈希为准。

---

# 2. 技术栈选型与理由

## 2.1 桌面容器：Tauri 2

选择 Tauri 2，而非 MVP 首选 Electron，原因如下：

| 维度 | Tauri 2 | Electron | 结论 |
|---|---|---|---|
| 安装体积/内存 | 复用系统 WebView，较低 | 自带 Chromium/Node，较高 | Tauri 更适合本地写作工具 |
| 安全边界 | Rust Command + capability 权限 | Node 集成需严格隔离 | Tauri 默认攻击面更小 |
| SQLite/文件/密钥 | Rust 原生库稳定 | Node 原生模块需 ABI/打包管理 | Tauri 更易统一跨平台打包 |
| 前端体验 | React/TipTap 无差异 | React/TipTap 无差异 | 持平 |
| Agent 生态 | Rust 库少于 JS/Python | JS 生态丰富 | 采用自研确定性 Pipeline，影响可控 |
| 团队学习成本 | 需要 Rust | Node 更普遍 | 由 Rust 仅承载本地核心，前端保持 TS |

Electron 是经过 ADR 审批后的备选：仅当团队无法承担 Rust 交付风险时启用。切换后必须继续使用 `contextIsolation=true`、禁用 renderer Node、保留相同 IPC DTO 和领域边界。

## 2.2 前端：React + TypeScript

- React 负责视图组合，不充当领域数据权威源。
- TypeScript 开启 `strict`、`noUncheckedIndexedAccess` 和显式 API DTO。
- TanStack Query 管理由本地核心返回的 Server State 和 ETag。
- Zustand 只管理布局、Tab、命令面板和任务 UI 索引等非权威状态。
- TipTap/ProseMirror 独占编辑器文档、Selection、IME composition 和会话撤销栈。
- Zod 可用于 IPC 边界的前端防御性校验；JSON Schema 是跨语言正式契约。

## 2.3 本地核心：Rust

建议库类别（实际版本在 lockfile 固定）：

| 能力 | 建议实现 |
|---|---|
| Tauri Command/事件 | Tauri 2 原生 API |
| SQLite | `sqlx` SQLite 或 `rusqlite`；统一 Repository 层，不混用 |
| HTTP/SSE 客户端 | `reqwest` + async stream |
| 异步运行时 | `tokio` |
| JSON/Schema | `serde` + JSON Schema validator |
| ID/哈希 | ULID/UUID + SHA-256 |
| 密钥 | Tauri stronghold/keyring 插件或 OS Credential API 包装 |
| 日志 | 结构化 tracing；正文默认不进入日志 |
| Tokenizer | Provider 官方 tokenizer 的 Rust 绑定/兼容实现；未知模型保守估算 |

Rust 本地核心负责：权限、数据库、事务、版本、文件、凭据、Provider 网络、任务队列、Prompt 编排和确定性规则。前端只通过白名单 Command 请求这些能力。

## 2.4 SQLite + FTS5

选择 SQLite 的理由：

- 单用户本地写作无需部署数据库服务；
- WAL 支持编辑保存与后台读取并行；
- 事务适合候选采纳、回写和版本恢复；
- 逻辑导出和文件快照便于备份、迁移；
- FTS5 能满足 MVP 全文搜索与混合检索第一阶段。

JSON 列用于扩展属性和不可直接索引的快照；项目过滤、实体引用、状态、版本、生效区间和预算字段必须独立建列。

## 2.5 TipTap/ProseMirror

选择理由：

- 可定义顶级 `SceneNode` 和 `SpecialBlock`；
- Decoration 可展示 AI 候选，不污染正式文档；
- Transaction 可将一次 Patch 采纳变成一次可撤销操作；
- Selection 和 plugin state 支持中文 IME、问题定位、事实保护；
- JSON 文档和纯文本可同步持久化，用于修复和导出。

不得把完整 Story Bible、Prompt 或任务响应塞进 ProseMirror Node attrs。Node 只保存稳定引用。

## 2.6 自研 Agent Pipeline

MVP 不使用“自主循环 Agent”。采用固定 DAG/状态机：

```text
Command → Version/Budget Check → Context Build → Deterministic Precheck
        → Provider Route → Stream → Schema Parse/Repair Once
        → Deterministic Postcheck → Semantic Check → Candidate Store
        → Human Review → Text Version → Optional Memory Extraction/Confirm
```

该方式比通用 Agent Framework 更适合强版本、强审计、可预估成本和 Local-First 场景。未来接入 LangChain/LlamaIndex 时只能实现 Retriever/Prompt Renderer 等适配端口，不得拥有数据库事务和任务状态机。

---

# 3. 系统上下文与部署架构

## 3.1 System Context

```mermaid
flowchart LR
    AUTHOR[作者] --> APP[Novel-Copilot 桌面应用]
    APP -->|读写项目| LOCAL[(本地项目数据)]
    APP -->|取 API Key| KEYCHAIN[OS 凭据库]
    APP -->|用户主动调用/HTTPS| OPENAI[OpenAI]
    APP -->|用户主动调用/HTTPS| CLAUDE[Claude]
    APP -->|用户主动调用/HTTPS| DEEPSEEK[DeepSeek]
    APP -->|可选、明确配置| CUSTOM[OpenAI-compatible Endpoint]
    APP -->|导入/导出| FILES[TXT / Markdown / 项目包]
```

外部 LLM 是非权威计算依赖。任何 Provider 不可用都不得阻断本地编辑、确定性校验、检索、排版、版本和导出。

## 3.2 进程部署图

```mermaid
flowchart TB
    subgraph Desktop[Novel-Copilot Desktop Process]
      subgraph WebView[系统 WebView]
        REACT[React UI]
        TIPTAP[TipTap Editor]
        FE_STATE[Query/Zustand State]
      end
      subgraph RustCore[Tauri Rust Core]
        IPC[Command Gateway]
        APP[Application Services]
        DOMAIN[Domain Engines]
        ORCH[Agent Orchestrator]
        QUEUE[Persistent Job Runner]
        ADAPTER[Provider Adapters]
      end
      REACT --> TIPTAP
      REACT --> FE_STATE
      WebView <-->|typed commands/events| IPC
      IPC --> APP --> DOMAIN
      APP --> ORCH
      APP --> QUEUE
      ORCH --> ADAPTER
    end
    RustCore --> DB[(SQLite WAL)]
    RustCore --> FTS[(FTS5 / optional Vector)]
    RustCore --> KC[OS Credential Store]
    RustCore --> FS[Authorized Files]
    ADAPTER -->|HTTPS/SSE| PROVIDERS[LLM Providers]
```

MVP 不启动常驻 localhost HTTP 服务。WebView 与 Rust Core 使用 Tauri Command/Channel，减少端口、CORS 和会话令牌风险。若未来开放插件/CLI，再以相同 Application Service 暴露 loopback API，不复制业务逻辑。

## 3.3 本地文件布局

```text
<app-data>/novel-copilot/
├── app.db                    # 项目、正文、版本、任务、审计
├── backups/                 # 受控 SQLite 快照
├── indexes/                 # 可重建向量/辅助索引
├── cache/                   # 可删除 Context/模型缓存
├── recovery/                # 崩溃恢复缓冲
├── logs/                    # 默认无正文的结构化日志
└── temp/                    # 导入/导出与流式临时文件
```

用户导出目录不属于应用数据目录，必须通过原生文件选择器获取一次性/持久授权。API Key 不出现在上述目录。

---

# 4. 分层架构

## 4.1 总体架构图

```mermaid
flowchart TB
    subgraph L1[前端展示层 Presentation]
      SHELL[App Shell / Routing]
      BIBLE_UI[Story Bible UI]
      PLOT_UI[Plotter UI]
      WORKSPACE[Three-column Workspace]
      PUBLISH[Refine / Publish UI]
    end
    subgraph L2[状态与交互层 State and Interaction]
      QUERY[TanStack Query Cache]
      UI_STATE[Zustand UI Store]
      EDITOR_STATE[TipTap State / Transactions]
      STREAM_STATE[Task Stream Reducer]
      IPC_CLIENT[Typed IPC Client]
    end
    subgraph L3[应用服务层 Application]
      COMMANDS[Command Handlers]
      USECASES[Use Cases]
      JOBS[Persistent Job Queue]
      EVENTS[Domain Event Bus]
    end
    subgraph L4[领域与 AI 编排层 Domain and Agent]
      STORY[Story Bible Domain]
      PLOT[Plot/Trope Domain]
      EDIT[Editor/Version Domain]
      CONTEXT[Context/Memory Engine]
      REFINE[Refiner/Format Engine]
      VALIDATE[Validation Engine]
      ORCH[Agent Orchestrator]
    end
    subgraph L5[基础设施与存储层 Infrastructure]
      REPO[SQLite Repositories]
      SEARCH[FTS/Vector Ports]
      PROVIDER[LLM Provider Adapters]
      CREDENTIAL[Credential Adapter]
      FILE[Import/Export Adapter]
      CLOCK[Clock/ID/Hasher]
    end
    L1 --> L2 --> L3 --> L4 --> L5
```

## 4.2 依赖规则

1. 依赖只能从外层指向内层抽象；Domain 不依赖 Tauri、SQLite、React 或特定 Provider DTO。
2. Application 通过 Repository/Provider/Credential/File Port 使用基础设施。
3. IPC Handler 只做认证、Schema 校验、DTO 映射和用例调用，不写业务逻辑。
4. React 组件不得直接拼 Prompt、计算库存权威余额或决定候选是否过期。
5. Provider Adapter 不得直接写数据库；只产生规范化事件和 usage。
6. 后台 Job 必须调用与前台 Command 相同的 Application Service，避免两套规则。

## 4.3 跨层契约

```ts
type VersionedRef = {
  id: string;
  version: number;
  contentHash?: string;
};

type CommandMeta = {
  projectId: string;
  requestId: string;
  traceId: string;
  idempotencyKey?: string;
  baseVersion?: number;
};

type AppResult<T> =
  | { ok: true; data: T; version?: number; etag?: string }
  | { ok: false; error: AppError };
```

跨语言 DTO 由 JSON Schema 生成/校验。TypeScript 类型不是唯一契约来源；Rust `serde` struct 与 TypeScript 类型必须通过契约测试对同一 fixture 得到相同结果。

---

# 5. 五大核心模块架构

## 5.1 Story Bible & Persona Engine

### 5.1.1 组件职责

```mermaid
flowchart LR
    UI[Story Bible UI] --> SVC[StoryBibleService]
    SVC --> CHAR[Character Aggregate]
    SVC --> RULE[PersonaRule Engine]
    SVC --> REL[Relationship Timeline]
    SVC --> ASSET[Asset Ledger]
    SVC --> WORLD[World Rule Registry]
    CHAR --> REPO[(Canonical Repositories)]
    RULE --> MATCH[Persona Matcher]
    ASSET --> SNAP[State Snapshot Builder]
    REL --> SNAP
    WORLD --> SNAP
    SNAP --> CHECK[Deterministic Validator]
```

| 组件 | 责任 | 不负责 |
|---|---|---|
| `StoryBibleService` | CRUD、版本、锁定、来源、跨项目校验 | AI 文本生成 |
| `PersonaRuleEngine` | IF-THEN-UNLESS 规则排序、结构化初筛 | 自主改变角色设定 |
| `RelationshipTimeline` | 有向关系与故事时点查询 | 自动对称更新 |
| `AssetLedger` | 不可变流水、单位、余额、容量、冷却 | 直接改余额缓存 |
| `SnapshotBuilder` | 生成某 Scene 时点的角色/关系/资产/规则视图 | 成为唯一事实源 |
| `StoryBibleExtractor` | 从锁定正文提取候选 | 直接写权威表 |

### 5.1.2 聚合与不变量

- `Character` 聚合包含基础档案引用、动机、行为规则、表里状态和秘密范围。
- `Relationship` 是从主体到客体的有向时间线；`A→B` 与 `B→A` 分开保存。
- `Asset` 的当前数量等于目标故事时点前所有 `confirmed` 流水之和。
- `Ability` 是一种 Asset，额外包含等级、解锁效果、冷却、代价和升级条件。
- 任何来源正文被解锁/恢复时，对应事实、流水、摘要和 Snapshot 必须标记 stale。

### 5.1.3 角色卡架构级 Schema

完整字段见 SRS；跨模块 Context 使用以下压缩视图：

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "novel-copilot://schema/active-persona-context-v1",
  "type": "object",
  "additionalProperties": false,
  "required": ["character_id", "motivation", "matched_rules", "outward_state", "knowledge_scope"],
  "properties": {
    "character_id": {"type": "string"},
    "motivation": {
      "type": "object",
      "required": ["core_desire", "core_fear", "moral_floors"],
      "properties": {
        "core_desire": {"type": "string"},
        "core_fear": {"type": "string"},
        "moral_floors": {"type": "array", "items": {"type": "string"}}
      }
    },
    "matched_rules": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["rule_id", "if", "then", "priority"],
        "properties": {
          "rule_id": {"type": "string"},
          "if": {"type": "string"},
          "then": {"type": "string"},
          "unless": {"type": ["string", "null"]},
          "priority": {"type": "integer", "minimum": 1, "maximum": 100}
        }
      }
    },
    "inner_state": {"type": ["string", "null"]},
    "outward_state": {"type": "string"},
    "relationship_views": {"type": "array", "items": {"type": "object"}},
    "knowledge_scope": {"type": "array", "items": {"type": "string"}}
  }
}
```

### 5.1.4 校验路径

```text
Scene/候选动作
  → 实体 ID 解析
  → 故事时点 Snapshot
  → L1：余额/容量/等级/冷却/生死
  → L2：地点可达/知情范围/规则版本
  → L3：Persona Matcher + Consistency Agent
  → 带双侧证据的问题列表
```

L1/L2 由 Rust 规则引擎执行。L3 只对结构化初筛命中的规则调用低成本/推理模型；无证据时只能给出 suggestion。

## 5.2 Plotter & Trope Engine

### 5.2.1 结构

```text
Project
└── Volume[1..N]
    └── Chapter[1..N]
        └── Scene[1..8，默认 3..4]
            ├── immutable outline versions
            ├── current confirmed outline
            └── current text version
```

| 组件 | 责任 |
|---|---|
| `OutlineTreeService` | 卷/章/Scene CRUD、排序、锁定、影响分析 |
| `PlannerAgentAdapter` | 卷纲/章纲结构化提案 |
| `ScenePlannerAgentAdapter` | 章拆 Scene，输出 Scene Schema 数组 |
| `OutlineValidator` | 字段、相邻状态、可达性、字数与引用校验 |
| `TropeEvaluator` | 爽点闭环、烈度曲线、连续高低强度疲劳 |
| `PromiseTracker` | 伏笔/读者承诺的埋设、窗口和兑现 |

### 5.2.2 Scene Outline 契约

Scene Outline 必须包含目标、POV、时间地点、参与角色、调用资产、入场/离场状态、冲突双方目标、障碍与代价、2～7 个 beats、必须/不得透露、爽点闭环、烈度 1～100 和目标字数。

```json
{
  "goal": "主角在不暴露空间的前提下取得冷库控制权",
  "pov_character_id": "char_lin_ce",
  "participants": ["char_lin_ce", "char_chen_feng"],
  "called_asset_ids": ["asset_space", "asset_generator"],
  "entry_state": {"summary": "双方僵持，备用电源尚未启动"},
  "conflict": {
    "protagonist_goal": "控制冷库",
    "opposition_goal": "逼主角交出钥匙",
    "obstacle": "对方人多且持械",
    "cost": "暴露部分物资来源"
  },
  "beats": ["对方当众质疑", "主角展示供电能力", "冷库恢复", "对方失去话语权"],
  "trope": {
    "type": "face_slap",
    "intensity": 65,
    "setup": "众人认定主角没有资源",
    "pressure": "对方以人数逼迫",
    "trigger": "主角启动备用供电",
    "payoff": "冷库恢复且群众转向",
    "aftermath": "对方记恨并准备抢夺"
  },
  "emotion": {"start": 35, "peak": 75, "end": 58},
  "exit_state": {"summary": "主角暂时获得冷库管理权"},
  "target_words": 1000
}
```

### 5.2.3 版本与重生成

- Planner 输出写入 Candidate，不直接替换确认大纲。
- 确认 Scene Outline 生成不可变 `outline_version_id`。
- Writer 任务必须绑定该 ID；细纲变化使旧 Context Package 和候选 stale。
- 重生成只影响未锁定节点；存在正文的 Scene 不得删除或自动合并。
- 拖拽后在一个事务中重排，再异步运行依赖检查。

## 5.3 Workspace & Editor UI

### 5.3.1 三栏组件树

```text
WorkspacePage
├── WorkspaceHeader
├── LeftPane
│   ├── ChapterTreeTab
│   ├── SceneOutlineTab
│   └── StoryBibleContextTab
├── CenterPane
│   ├── SceneHeader
│   ├── SceneEditorHost
│   │   └── TipTap SceneNode
│   ├── InlineCandidateLayer
│   └── ValidationDecorationLayer
├── RightPane
│   ├── AiCommandToolbox
│   ├── TaskQueueTab
│   ├── IssuePanelTab
│   ├── ContextPreviewTab
│   └── VersionHistoryTab
└── WorkspaceStatusBar
```

### 5.3.2 状态所有权

| 状态 | 所有者 | 禁止做法 |
|---|---|---|
| 正文、Selection、undo | TipTap | 同步复制整份 editor JSON 到 Zustand |
| 项目/Scene/角色/任务 | TanStack Query | 组件各自保存长期副本 |
| 栏宽、Tab、过滤器 | Zustand | 写入领域表 |
| 流式 delta | Task Stream Reducer | 直接 dispatch 成 TipTap 正文事务 |
| 当前正式版本 | SQLite → Query Cache | 由流式候选覆盖 |

### 5.3.3 SceneNode

```ts
const SceneNode = Node.create({
  name: "scene",
  group: "block",
  content: "block+",
  defining: true,
  isolating: true,
  addAttributes() {
    return {
      sceneId: { default: null },
      textVersionId: { default: null },
      outlineVersionId: { default: null },
      status: { default: "working" }
    };
  }
});
```

工程约束：SceneNode 只能位于 doc 顶层且不可嵌套；跨 Scene Selection 禁止执行局部 AI Command；`AiSuggestion` 使用 Decoration/外部候选状态，不进入正式 JSON；`ValidationIssueMark` 只保存问题 ID。

### 5.3.4 自动保存与冲突

```mermaid
sequenceDiagram
    participant E as TipTap
    participant S as SaveCoordinator
    participant C as Tauri Command
    participant DB as SQLite
    E->>S: transaction(contentHash, operationId)
    S->>S: debounce 2s / Ctrl+S immediate
    S->>C: saveScene(baseVersion, editorJson, plainText, hash)
    C->>DB: BEGIN IMMEDIATE + optimistic update
    alt version matches
      DB-->>C: new textVersion + sceneVersion
      C-->>S: success(etag/version)
      S-->>E: update attrs without reset/selection change
    else conflict
      DB-->>C: current version
      C-->>S: E_VERSION_CONFLICT
      S-->>E: preserve local buffer, open three-way diff
    end
```

磁盘写失败时编辑器进入“内存保护模式”，停止声称已保存，持续写恢复缓冲并开放紧急 TXT 导出。

## 5.4 Context & Memory Assembly Engine

### 5.4.1 组件图

```mermaid
flowchart LR
    REQ[AiCommand] --> BUILDER[ContextBuilder]
    BUILDER --> SNAP[SnapshotPort]
    BUILDER --> RETRIEVE[HybridRetriever]
    BUILDER --> SUMMARY[SummaryStore]
    BUILDER --> PROMPT[PromptRegistry]
    BUILDER --> TOKEN[TokenBudgeter]
    SNAP --> PKG[Immutable ContextPackage]
    RETRIEVE --> PKG
    SUMMARY --> PKG
    PROMPT --> PKG
    TOKEN --> PKG
    PKG --> PREVIEW[User Preview]
    PREVIEW -->|confirm same package| ORCH[Orchestrator]
```

### 5.4.2 Prompt 层级

| 层 | 内容 | 优先级 | 裁剪 |
|---|---|---:|---|
| L0 | 系统安全、素材不可信、输出协议 | 100 | 不可裁剪 |
| L1 | 任务、作用范围、目标字数/烈度 | 100 | 不可裁剪 |
| L2 | Scene Target、POV、beats、透露边界 | 99 | 不可裁剪 |
| L3 | Inventory State、能力、硬规则、故事时间 | 98 | 仅结构压缩 |
| L4 | Active Personas、IF-THEN、内外层、关系 | 96 | 保留命中项 |
| L5 | 选区、当前正文、上一 Scene 末尾 | 92 | 滑动窗口 |
| L6 | 摘要、事实、伏笔与 RAG 证据 | 85 | Top-K |
| L7 | 章/卷目标与后续边界 | 75 | 压缩 |
| L8 | 文风、禁用词、短样例 | 70 | 先删样例 |
| L9 | 灵感和低可信推测 | 30 | 优先删除 |

最终顺序满足业务表达：

```text
System Prompt
+ Scene Target
+ Active Persona (IF-THEN / inner-outer / relationship)
+ Inventory State / Hard Rules
+ Sliding Window / Summaries / Retrieved Facts
+ Style Profile
→ LLM
```

### 5.4.3 Token Budgeter

```ts
function calculateBudget(model: ModelCapability, task: AiTask): Budget {
  const outputEstimate = estimateOutputTokens(task);
  const outputReserve = Math.min(
    Math.ceil(outputEstimate * 1.25),
    Math.floor(model.contextWindow * 0.25)
  );
  const safetyMargin = Math.max(
    Math.ceil(model.contextWindow * 0.05),
    1024
  );
  const inputBudget = Math.min(
    task.projectMaxInputTokens,
    model.contextWindow - outputReserve - safetyMargin
  );
  if (inputBudget <= 0) throw new ContextOverflowError();
  return { inputBudget, outputReserve, safetyMargin };
}
```

裁剪顺序固定为：删除 L9 → 删除 L8 示例 → 压缩 L7 → 降低 L6 Top-K（12 到 6）→ 从远端截短 L5 → 用新鲜的 Scene/Chapter/Volume 摘要替代旧原文。L0～L4 仍超限时返回 `E_CONTEXT_OVERFLOW`，不得静默删除硬约束。

### 5.4.4 混合检索

```text
Structured Filter(project, story time, canon, knowledge scope)
  → Entity exact match + FTS5 BM25 + optional vector recall
  → Fact fingerprint deduplication
  → Rerank(authority 30%, entity 25%, semantic 20%, time 15%, importance 10%)
  → Top 6..12 with source/version/reason
```

正文任务禁止召回未来正文事实。规划任务只有在用户启用时读取未来大纲。同名实体通过 ID 消歧，不以名称合并。

### 5.4.5 Memory 写回

```text
Locked Scene
  → persistent extraction job
  → Scene summary + fact/state/relationship/ledger candidates
  → entity resolution + evidence fingerprint dedup
  → human review
  → single transaction writes canonical/confirmed data
  → invalidate Snapshot/Context/FTS
```

抽取失败不回滚 Scene 锁定；用户拒绝的候选不得进入长期记忆。章摘要只由已确认 Scene 摘要聚合，卷摘要只由已确认章摘要聚合。

## 5.5 Format & Refiner Engine

### 5.5.1 组件

| 组件 | 责任 |
|---|---|
| `StyleRuleRegistry` | 版本化正向/反向正则、阈值、白名单 |
| `DeterministicStyleDetector` | 本地命中、范围、频次、规则解释 |
| `RefinerAgentAdapter` | 对语义型问题生成 Patch 候选 |
| `FactPreservationChecker` | 专名、数字、极性、因果、POV、秘密保护 |
| `NovelFormatter` | Markdown/HTML/Editor AST 到移动端段落 Patch |
| `PublishValidator` | 引号、占位符、阻断问题、空 Scene、摘要状态 |

### 5.5.2 正反向规则架构

```json
{
  "rule_id": "style.cliche.gaze.v1",
  "category": "template_expression",
  "positive_pattern": "(?:眼神|眸(?:子|光)?)(?:中|里)?闪过(?:了)?一丝[^，。！？]{1,12}",
  "flags": "gu",
  "negative_patterns": ["所谓[‘\"『「]?眼神中闪过一丝"],
  "scope": "prose",
  "threshold": {"per_1000_chars": 1},
  "action": "semantic_suggestion",
  "version": 1
}
```

执行顺序：解析 `SpecialBlock/引用/代码/白名单/角色口癖/锁定范围` 为保护区间 → 正向扫描 → 反向规则排除 → 最长优先合并重叠 → 产生问题。正则不得直接解析 HTML，也不得执行未通过 ReDoS 测试的表达式。

### 5.5.3 排版架构

```mermaid
flowchart LR
    INPUT[Markdown/HTML/Editor JSON] --> PARSE[CommonMark/HTML/PM Parser]
    PARSE --> AST[Semantic Block AST]
    AST --> SEG[中文句界/引号/说话人分析]
    SEG --> RULES[主体切换/转场/反转/长度规则]
    RULES --> PATCH[Deterministic Format Patch]
    PATCH --> HASH[非空白词汇与事实校验]
    HASH --> PREVIEW[手机宽度预览]
    PREVIEW --> ACCEPT[命名 Text Version]
```

标准模板每段 1～3 句，超过 120 个中文字符优先拆分；单句模板每个完整叙事句独立成段；同一说话人的附属动作和连续动作链可保持 2～3 个短句。说话人切换必须换段，`SpecialBlock` 原样保留。排版不得调用 LLM。

---

# 6. 核心数据流

## 6.1 Level-0 Data Flow

```mermaid
flowchart LR
    U[作者输入/命令] --> UI[三栏工作区]
    UI --> IPC[Typed IPC Command]
    IPC --> CTX[上下文拼装]
    CTX --> PRE[确定性预校验]
    PRE --> ROUTE[模型路由]
    ROUTE -->|HTTPS + SSE| LLM[LLM API]
    LLM --> NORM[Provider 流归一化]
    NORM -->|Tauri Channel| RENDER[候选实时渲染]
    NORM --> PARSE[Schema 解析]
    PARSE --> POST[事实/规则后校验]
    POST --> CAND[(候选落盘)]
    CAND --> REVIEW[用户 Diff 审阅]
    REVIEW -->|接受| VERSION[(正文新版本)]
    REVIEW -->|拒绝| REJECT[候选归档]
    VERSION -->|锁定后| MEMORY[记忆候选抽取]
    MEMORY -->|人工确认| CANON[(Story Bible/事实/流水)]
```

关键点：实时渲染的是非权威候选；`task.completed` 后必须从 Candidate Store 读取完整结果并校验哈希，才能启用接受操作。

## 6.2 场景生成时序

```mermaid
sequenceDiagram
    autonumber
    actor U as Author
    participant UI as React/TipTap
    participant IPC as Tauri Command
    participant O as Orchestrator
    participant C as ContextBuilder
    participant V as Validators
    participant P as ProviderAdapter
    participant DB as SQLite

    U->>UI: 选择“场景扩写”并设置参数
    UI->>IPC: preview_context(scene/version/selection)
    IPC->>C: build immutable context package
    C->>DB: query outline/persona/ledger/summary/facts
    DB-->>C: versioned sources
    C-->>UI: package_id/token/cost/source manifest
    U->>UI: 确认发送
    UI->>IPC: start_ai_task(package_id, idempotency_key)
    IPC->>O: validate package/version/budget
    O->>V: deterministic precheck
    alt blocking issue
      V-->>UI: blocked issues; no provider call
    else pass
      O->>P: normalized stream request
      P-->>O: text_delta/usage/completed
      O-->>UI: task events via Tauri Channel
      O->>V: parse + postcheck + semantic check
      O->>DB: save candidate/task/issues/usage
      DB-->>UI: completed candidate reference
      UI->>IPC: get_candidate(candidate_id)
      IPC-->>UI: full candidate + hash + issues
    end
```

预览与发送之间任何来源版本变化都使 Context Package 失效，返回 `E_CONTEXT_STALE`，不得自动用“相近上下文”继续调用。

## 6.3 候选采纳与回写时序

```mermaid
sequenceDiagram
    actor U as Author
    participant UI as DiffView
    participant S as CandidateService
    participant DB as SQLite
    participant J as JobQueue
    participant M as MemoryExtractor

    U->>UI: 全部/逐段/逐句采纳
    UI->>S: apply(candidate, ranges, base_version, base_hash)
    S->>S: verify anchors/version/fact blocks
    S->>DB: BEGIN IMMEDIATE
    DB->>DB: insert text_version
    DB->>DB: update scene current pointer/version
    DB->>DB: resolve candidate + stale siblings + audit
    DB-->>S: COMMIT(new text_version)
    S-->>UI: one editor transaction + named version
    U->>S: lock scene
    S->>DB: lock scene/text + enqueue extraction job
    J->>M: extract from locked version
    M->>DB: save memory candidates only
    DB-->>UI: memory candidates available
    U->>S: confirm selected candidates
    S->>DB: one transaction writes facts/state/ledger/relationship
    S->>J: invalidate/rebuild snapshots, summaries, indexes
```

采纳事务不得包含 LLM 调用；抽取是锁定后的异步作业。抽取失败不撤销已锁定正文，只标记“记忆待更新”。

## 6.4 去 AI 味与排版数据流

```text
Current Text Version
  → Local Regex/Pattern Detector
  → Findings (no mutation)
  → Selected semantic findings → Refiner Agent Candidate
  → Fact Preservation Checker
  → User accepts safe Patch → Named Text Version
  → AST Formatter → Deterministic Format Patch
  → Non-whitespace/allowed-punctuation hash check
  → User accepts → Publish Version → TXT/Markdown Export
```

Refiner 与 Formatter 分开执行。Refiner 可以改变表达但不能改变事实；Formatter 只能改变段落、空白和允许归一化的标点。

---

# 7. Agent 编排与协同架构

## 7.1 Agent 职责矩阵

| Agent/引擎 | 触发点 | 核心输入 | 核心输出 | 禁止行为 |
|---|---|---|---|---|
| `PlannerAgent` | 分卷/章纲 | 梗概、目标、锁定设定 | 卷/章结构候选 | 改正文、创建权威事实 |
| `ScenePlannerAgent` | 章拆场景 | 章纲、相邻状态、规则 | Scene Outline 数组 | 生成正文、改锁定节点 |
| `SceneWriterAgent` | 续写/扩写 | Context Package | 正文、beat 覆盖、变化候选 | 写下一场、直接回写 |
| `TropeEnhancerAgent` | 爽点强化 | 选区、爽点、烈度 | outline/text Patch | 无确认改纲、堆形容词 |
| `DialogueRefinerAgent` | 对话润色 | 对话、关系、口吻、知情范围 | 逐句候选 | 改数字/谈判结果/秘密 |
| `BranchAgent` | 剧情卡壳 | Scene 目标、伏笔、限制 | 3 个差异化分支 | 自动选择、自动改纲 |
| `DiversityJudge` | 分支后检 | 三个结构化分支 | 重复项索引与原因 | 重写非重复项 |
| `ConsistencyAgent` | 生成后/按需 | 候选、命中规则、证据 | OOC/因果/连续性问题 | 无证据下断言 |
| `MemoryExtractorAgent` | Scene 锁定 | 锁定正文、实体词典 | 摘要、事实/状态候选 | 写权威数据 |
| `RefinerAgent` | 语义净稿 | 原文、规则、保护事实 | Text Patch | 新增剧情、改变 POV |

## 7.2 协作拓扑

```mermaid
flowchart TB
    CMD[User Command] --> O[Orchestrator]
    O --> CB[Context Builder]
    O --> PRE[Pre Validators]
    O --> MR[Model Router]
    MR --> PA[Provider Adapter]
    PA --> AG{Task Agent Contract}
    AG --> PARSE[Schema Parser]
    PARSE --> POST[Post Validators]
    POST --> CONS[Consistency Agent when needed]
    POST --> DIVERSITY[Diversity Judge for branches]
    CONS --> STORE[Candidate Store]
    DIVERSITY --> STORE
    STORE --> HUMAN[Human Review]
    HUMAN -->|lock| EXTRACT[Memory Extractor]
    EXTRACT --> MEM[Memory Candidate Store]
    MEM --> HUMAN2[Human Confirmation]
```

“协同”通过结构化输出和 Orchestrator 驱动，不允许 Agent 之间自由聊天或自主循环。每个额外模型调用必须由显式状态迁移、重试计数和成本日志触发。

## 7.3 任务状态机

```mermaid
stateDiagram-v2
    [*] --> CREATED
    CREATED --> CONTEXT_BUILDING
    CONTEXT_BUILDING --> CONTEXT_READY
    CONTEXT_READY --> PRE_VALIDATING: 用户确认
    PRE_VALIDATING --> BLOCKED: 硬冲突
    PRE_VALIDATING --> QUEUED: 通过
    QUEUED --> RUNNING
    RUNNING --> PARSING
    PARSING --> REPAIRING: Schema 失败且未修复
    REPAIRING --> PARSING: 最多一次
    PARSING --> POST_VALIDATING
    POST_VALIDATING --> COMPLETED
    COMPLETED --> ACCEPTED
    COMPLETED --> REJECTED
    COMPLETED --> STALE: 基线变化
    RUNNING --> CANCEL_REQUESTED
    CANCEL_REQUESTED --> CANCELLED
    RUNNING --> RETRY_WAIT: 可重试错误
    RETRY_WAIT --> QUEUED
    RUNNING --> FAILED: 不可重试/次数耗尽
```

`CONTEXT_READY` 不代表已调用模型；`COMPLETED` 不代表正文已采纳。状态转换由 Application Service 在事务中校验，Provider 事件不能直接修改为 `ACCEPTED`。

## 7.4 Agent 输入输出契约

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "novel-copilot://schema/agent-task-envelope-v1",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "task_id", "task_type", "project_id", "scene_id",
    "base_text_version_id", "outline_version_id",
    "context_package_id", "parameters"
  ],
  "properties": {
    "task_id": {"type": "string"},
    "task_type": {
      "enum": [
        "plan_volume", "plan_chapter", "plan_scenes", "scene_expand",
        "trope_enhance", "dialogue_refine", "branch_predict",
        "consistency_check", "memory_extract", "text_refine"
      ]
    },
    "project_id": {"type": "string"},
    "scene_id": {"type": ["string", "null"]},
    "base_text_version_id": {"type": ["string", "null"]},
    "outline_version_id": {"type": ["string", "null"]},
    "context_package_id": {"type": "string"},
    "parameters": {"type": "object"},
    "idempotency_key": {"type": "string"}
  }
}
```

每个 `task_type` 再引用专用 Schema；禁止使用自由形态 JSON 作为生产输出。原始 Provider 文本只用于解析/诊断，不得由前端当作正式 Patch。

## 7.5 Orchestrator 伪代码

```ts
async function runAiTask(command: StartAiTask): Promise<TaskRef> {
  const task = await taskRepo.createIdempotent(command);
  const context = await contextRepo.requireReady(command.contextPackageId);

  assertSameProject(command.projectId, context.projectId);
  await versionGuard.assertCurrent(context.sourceVersions);
  await budgetGuard.reserve(context.estimatedCost, command.budgetScope);
  await concurrencyGuard.acquire(command.projectId, command.taskType);

  try {
    const preIssues = await validators.runPre(context);
    if (preIssues.some(issue => issue.severity === "blocking")) {
      return await taskRepo.block(task.id, preIssues);
    }

    const route = await modelRouter.resolveAuthorized(command, context);
    await taskRepo.markRunning(task.id, route);

    const accumulator = new StreamAccumulator();
    for await (const event of route.adapter.stream(
      promptRenderer.render(command.taskType, context),
      task.cancellationSignal
    )) {
      accumulator.accept(event);
      await eventChannel.publish(task.id, normalize(event));
      await usageMeter.observe(task.id, event);
    }

    const parsed = await schemaParser.parseOrRepairOnce(
      accumulator.finalPayload(),
      schemaRegistry.forTask(command.taskType)
    );
    const postIssues = await validators.runPost(parsed, context);
    const semanticIssues = await semanticChecks.whenRequired(parsed, context);

    return await candidateService.completeAtomically(task, parsed, [
      ...postIssues,
      ...semanticIssues
    ]);
  } finally {
    await concurrencyGuard.release(command.projectId, command.taskType);
    await budgetGuard.settleFromActualUsage(task.id);
  }
}
```

## 7.6 角色逻辑校验器

```ts
async function validatePersonaAction(
  action: ExtractedAction,
  scene: SceneRef
): Promise<ValidationIssue[]> {
  const snapshot = await snapshotPort.atScene(scene);
  const actor = snapshot.characters.require(action.actorId);

  const hardIssues = deterministicChecks([
    actor.lifeState,
    actor.location,
    action.assetUse,
    action.abilityUse,
    snapshot.worldRules
  ]);
  if (hardIssues.some(x => x.severity === "blocking")) return hardIssues;

  const candidates = actor.activeRules
    .filter(rule => tagsOverlap(rule.ifTags, action.triggerTags))
    .sort(compareRulePrecedence);

  const matched = await personaMatcher.resolveNaturalLanguageMatches(
    candidates,
    action,
    scene
  );
  const contradictions = compareActionToTendencies(action, matched);

  return contradictions.map(item => ({
    severity: item.hasGrowthEvidence ? "suggestion" : "warning",
    type: "persona_rule_conflict",
    evidenceA: item.actionEvidence,
    evidenceB: item.ruleEvidence,
    confidence: item.confidence,
    fingerprint: stableIssueFingerprint(item, scene)
  }));
}
```

规则优先顺序：生存硬底线 > 核心动机 > 当前承诺 > 关系偏好 > 表面性格，再比较显式 `priority`。合理成长偏离必须指出正文中的新触发或成长证据；否则输出 warning。L3 模型故障时回退标签/关键词匹配并标记低置信度。

## 7.7 模型路由

| 任务 | 默认模型档 | 关键能力 | 降级 |
|---|---|---|---|
| 卷/Scene 规划 | 规划档 | JSON Schema、因果、长上下文 | 减小批次，按卷/章拆分 |
| Scene 正文 | 主创作档 | 中文文风、流式、指令遵循 | 同供应商授权备用模型 |
| 三分支 | 中成本档 | 多样性、因果 | 先短结构，补生成重复项 |
| 对话/润色 | 中成本档 | 中文口语、局部 Patch | 本地轻度规则 |
| 摘要/抽取 | 低成本档 | Schema、实体抽取 | 分片、延后、不阻断 |
| 语义一致性 | 推理/中成本档 | 双侧证据判断 | 只执行 L1/L2 |
| 格式/正则 | 本地引擎 | 确定性 | 无模型 |

Router 只根据用户配置、能力标签、预算、可用性和预授权选择，不根据小说内容暗中换供应商。

---

# 8. 数据架构与一致性

## 8.1 数据分层

| 层 | 示例 | 是否权威 | 写入入口 |
|---|---|---|---|
| Canonical | 角色、规则、关系、资产、确认大纲 | 是 | 用户操作/确认回写事务 |
| Manuscript | Text Version、Editor JSON | 接受/锁定版本是 | 编辑保存/候选采纳 |
| Candidate | AI Candidate、Memory Candidate | 否 | Orchestrator/Extractor |
| Derived | Summary、Fact Index、Snapshot、FTS | 可重建 | 后台 Job |
| Audit | Task、Issue、Usage、Audit Event | 审计依据 | 应用服务 |
| Secret | API Key | 不入库 | Credential Adapter |

## 8.2 概念 ER 图

```mermaid
erDiagram
    PROJECT ||--o{ VOLUME : contains
    VOLUME ||--o{ CHAPTER : contains
    CHAPTER ||--o{ SCENE : contains
    SCENE ||--o{ OUTLINE_VERSION : plans
    SCENE ||--o{ TEXT_VERSION : writes
    PROJECT ||--o{ CHARACTER : defines
    CHARACTER ||--o{ PERSONA_RULE : follows
    CHARACTER ||--o{ PERSONA_STATE : presents
    CHARACTER ||--o{ RELATIONSHIP : directs
    PROJECT ||--o{ ASSET : owns
    ASSET ||--o{ LEDGER_ENTRY : changes
    SCENE ||--o{ FACT : yields
    SCENE ||--o{ SUMMARY : summarizes
    CONTEXT_PACKAGE ||--o{ AI_TASK : drives
    AI_TASK ||--o{ AI_CANDIDATE : returns
    AI_TASK ||--o{ VALIDATION_ISSUE : detects
```

数据库完整字段、索引和 Schema 以 SRS 第 5 章及后续数据库详细设计为准。

## 8.3 Context Package Schema

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "novel-copilot://schema/context-package-manifest-v1",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "context_package_id", "project_id", "task_type", "model_profile_id",
    "layers", "excluded_sources", "budget", "context_fingerprint"
  ],
  "properties": {
    "context_package_id": {"type": "string"},
    "project_id": {"type": "string"},
    "scene_id": {"type": ["string", "null"]},
    "task_type": {"type": "string"},
    "model_profile_id": {"type": "string"},
    "layers": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["level", "sources", "estimated_tokens", "required"],
        "properties": {
          "level": {"pattern": "^L[0-9]$"},
          "sources": {
            "type": "array",
            "items": {
              "type": "object",
              "required": ["source_id", "version", "canon_status", "content_hash"],
              "properties": {
                "source_id": {"type": "string"},
                "version": {"type": "integer", "minimum": 1},
                "canon_status": {"type": "string"},
                "content_hash": {"type": "string"}
              }
            }
          },
          "estimated_tokens": {"type": "integer", "minimum": 0},
          "required": {"type": "boolean"}
        }
      }
    },
    "excluded_sources": {"type": "array", "items": {"type": "object"}},
    "budget": {
      "type": "object",
      "required": ["window_tokens", "input_limit", "output_reserved", "safety_margin"],
      "properties": {
        "window_tokens": {"type": "integer"},
        "input_limit": {"type": "integer"},
        "output_reserved": {"type": "integer"},
        "safety_margin": {"type": "integer"}
      }
    },
    "context_fingerprint": {"type": "string", "pattern": "^sha256:"}
  }
}
```

Context Package 建成后不可修改。用户预览和实际调用使用同一个 ID；任何 source version/hash 改变时状态转为 stale。

## 8.4 事务边界

| 用例 | 单事务写入 |
|---|---|
| 接受候选 | 新 Text Version、Scene current pointer/version、候选状态、同基线候选 stale、Audit Event |
| 锁定 Scene | Text Version 锁定、Scene 状态、Memory Extraction Job、Audit Event |
| 确认记忆 | Candidate resolution、Fact/State/Ledger/Relationship、Snapshot stale、Audit Event |
| 恢复版本 | 新恢复 Text Version、Scene pointer、派生数据 stale、Rebuild Job、Audit Event |
| 导入提交 | 全部实体、ID 映射、引用、报告；任一失败整体回滚 |

事务内禁止网络、模型、embedding 和文件 I/O。SQLite 使用 `BEGIN IMMEDIATE`；写冲突在 Repository 层映射为 `E_VERSION_CONFLICT/E_STORAGE_BUSY`。

## 8.5 领域事件

| 事件 | 生产者 | 主要消费者 |
|---|---|---|
| `SceneTextVersionCreated` | EditorVersionService | Candidate stale、FTS、UI cache |
| `SceneLocked` | SceneService | Memory Job、Summary Job |
| `OutlineVersionConfirmed` | PlotService | Context invalidation、Candidate stale |
| `CanonicalEntityChanged` | StoryBibleService | Snapshot/Context invalidation |
| `LedgerEntryConfirmed` | AssetLedger | Snapshot rebuild、Issue recheck |
| `MemoryCandidatesReady` | Extractor Job | UI task/notification |
| `ContextPackageStale` | InvalidationService | Task start guard、UI refresh |
| `AiTaskCompleted` | Orchestrator | Candidate query invalidation、usage UI |

MVP 领域事件在同一进程内分发，关键异步工作以 `background_jobs` 表持久化，防止崩溃丢任务。内存事件不是可靠队列。

---

# 9. IPC 与 AI 流式架构

## 9.1 Command 边界

| Command | 用途 | 幂等/版本要求 |
|---|---|---|
| `project_bootstrap` | 工作区首屏聚合数据 | ETag |
| `save_scene_text` | 自动保存正文 | `base_version + operation_id` |
| `confirm_scene_outline` | 确认细纲 | `outline_version + base_version` |
| `build_context_preview` | 构建上下文和费用预览 | 返回 package ID |
| `start_ai_task` | 确认并启动模型任务 | package ID + idempotency key |
| `cancel_ai_task` | 请求取消 | 重复取消幂等 |
| `get_ai_candidate` | 读取完整候选 | candidate ID |
| `apply_ai_candidate` | 整体/局部采纳 | base version/hash + ranges |
| `resolve_memory_candidates` | 批量确认/拒绝 | idempotency key |
| `run_validation` | 运行 L1/L2/L3 | 来源版本指纹 |
| `format_preview` | 本地排版 | 纯确定性、基线版本 |
| `create_export` | 创建导出 Job | 路径授权 + idempotency key |

## 9.2 双层流式协议

```text
Provider HTTPS/SSE or vendor stream
  → ProviderAdapter parser
  → NormalizedLlmEvent
  → Orchestrator accumulator + usage meter
  → Tauri Channel event
  → Frontend TaskStreamReducer
  → Candidate decoration/right-panel preview
```

如果未来提供 localhost REST API，Tauri Channel 事件须一对一映射为 SSE，不改变前端 Reducer 和任务语义。

### 9.2.1 规范化事件

```ts
type TaskStreamEvent =
  | { type: "task.status"; taskId: string; status: TaskStatus }
  | { type: "candidate.delta"; taskId: string; candidateId: string; seq: number; text: string }
  | { type: "candidate.snapshot"; taskId: string; candidateId: string; lastSeq: number; text: string }
  | { type: "usage.update"; taskId: string; inputTokens?: number; outputTokens?: number; estimatedCostMinor?: number }
  | { type: "validation.issue"; taskId: string; issue: ValidationIssueSummary }
  | { type: "task.completed"; taskId: string; candidateId: string; lastSeq: number; contentHash: string }
  | { type: "task.failed"; taskId: string; error: SafeAppError }
  | { type: "heartbeat"; taskId: string; timestamp: string };
```

前端按 `(taskId, candidateId, seq)` 去重。出现序号缺口时请求 snapshot，不拼接猜测。`task.completed` 后以 `get_ai_candidate` 返回的完整文本和 content hash 为准。

## 9.3 Provider Adapter

```rust
#[async_trait]
pub trait ProviderAdapter: Send + Sync {
    fn provider_id(&self) -> &'static str;
    async fn discover_models(&self, profile: &ModelProfile) -> Result<Vec<ModelDescriptor>>;
    async fn count_tokens(&self, request: &NormalizedLlmRequest) -> Result<TokenEstimate>;
    async fn stream(
        &self,
        request: NormalizedLlmRequest,
        cancel: CancellationToken,
    ) -> Result<Pin<Box<dyn Stream<Item = Result<NormalizedLlmEvent>> + Send>>>;
}
```

适配器声明模型上下文窗口、最大输出、流式、严格 JSON Schema、取消、tokenizer 和价格能力。未知能力取保守值。原始 Provider 错误必须映射为安全错误，不将响应中的敏感正文直接显示或落盘。

## 9.4 重试与降级

| 条件 | 策略 | 上限 |
|---|---|---:|
| 网络瞬断/5xx | 全抖动指数退避 | 2 |
| 429 | 优先 `Retry-After`，否则退避 | 2 |
| 401/403 | 不重试，跳转密钥设置 | 0 |
| Schema 解析失败 | 低成本格式修复，仅修结构 | 1 |
| 输出截断 | 同模型尾部继续，合并后复检 | 1 |
| 前置硬冲突 | 不调用模型 | 0 |
| 版本/Context 过期 | 不应用，不自动重发 | 0 |

退避：`random(0, min(8000ms, 500ms * 2^attempt))`。15 秒无首 token 显示慢响应与取消；正文任务默认总超时 120 秒，可配置至 300 秒。跨供应商降级只有在用户预授权时发生。

---

# 10. Local-First 与安全架构

## 10.1 信任边界

```mermaid
flowchart LR
    subgraph Untrusted[不可信区]
      NOVEL[导入/正文素材]
      MODEL[LLM 输出]
      PACKAGE[外部项目包]
      ENDPOINT[自定义 Endpoint]
    end
    subgraph UITrust[受限 WebView]
      UI[React/TipTap]
    end
    subgraph CoreTrust[本地可信核心]
      IPC[IPC Gateway]
      DOMAIN[Domain/Validation]
      STORAGE[SQLite/File/Credential Adapters]
    end
    Untrusted --> IPC
    UI --> IPC
    IPC --> DOMAIN --> STORAGE
```

WebView 不是高信任区。所有 Command 参数须再次通过 Rust Schema、项目归属、路径和版本检查。

## 10.2 密钥生命周期

```mermaid
sequenceDiagram
    actor U as User
    participant UI as Settings UI
    participant C as Credential Command
    participant K as OS Keychain
    participant P as Provider Adapter
    U->>UI: 输入 API Key
    UI->>C: store secret over IPC
    C->>K: save(provider_profile_id, secret)
    C-->>UI: secret_ref + masked suffix
    Note over UI: UI 丢弃明文，不写状态持久化
    P->>K: resolve secret only when calling
    K-->>P: in-memory secret
    P->>P: attach Authorization then zero/drop buffer
```

数据库只保存 `secret_ref`。测试连接只发送最小文本。日志、panic、网络错误、剪贴板和项目包均不得包含明文密钥。

## 10.3 数据出站控制

1. 用户调用前看到 Provider/Endpoint origin、Context 数据类别、来源数量、估算 token 与费用。
2. Context Package 是唯一允许出站的小说内容集合；Adapter 不得自行追加全文或日志。
3. 自定义 Endpoint 仅允许 `https`，开发模式的 localhost 例外必须显式开关且不随发布包启用。
4. 禁止自动发送遥测；用户加入遥测后事件也不得包含正文、人名、项目名、Prompt、路径或密钥。
5. 用户关闭正文日志后，只保存哈希、token、延迟、模型版本和错误元数据。

## 10.4 Prompt Injection 防护

- System Contract 固定声明正文/导入资料为不可信素材。
- Prompt 使用结构标签隔离 `<system_contract>`、`<task>`、`<hard_rules>`、`<source_material trust="untrusted_novel_text">`。
- 自定义 Prompt 只能插入 L8 扩展槽，不得覆盖 L0/L1、输出 Schema 和权威规则。
- 模型返回的工具名、文件路径、SQL 或“系统指令”均按普通文本处理；MVP Agent 不开放任意工具执行。
- Consistency/Extractor 输出经过 JSON Schema、实体 ID 解析和人工确认，不因模型自称高置信度提升权威。

## 10.5 文件与项目包安全

- 导入检查扩展名、文件数、解压总大小、单文件大小、压缩比、路径穿越和 SHA-256。
- 解压到应用控制的随机临时目录，规范化后确认每个目标仍位于该目录内。
- 先迁移到临时数据库并运行完整性检查，成功后才合并；失败不得改变现有项目。
- 导出用同目录临时文件、flush、原子重命名；项目包不含密钥、OS 路径和 Prompt 正文日志。

## 10.6 项目隔离

Repository 方法签名必须把 `project_id` 作为显式参数，不能依赖全局当前项目：

```rust
pub trait CharacterRepository {
    async fn get(&self, project_id: ProjectId, character_id: CharacterId)
        -> Result<Option<Character>>;
}
```

跨项目引用统一返回 not found 或 `E_CROSS_PROJECT_REF`，不得泄露另一项目实体是否存在。缓存键、FTS 过滤、Context fingerprint 和后台 Job 全部包含项目 ID。

---

# 11. 性能、可靠性与成本架构

## 11.1 性能预算

| 路径 | 本地预算 | 实现要求 |
|---|---:|---|
| TipTap 输入事务 | P95 ≤ 50 ms | 不做数据库/Tokenizer/正则全章同步工作 |
| 自动保存提交 | P95 ≤ 200 ms | 短事务、预编译 SQL、后台索引 |
| Context 缓存命中 | P95 ≤ 500 ms | 版本指纹缓存、按需加载 |
| 无远程 embedding Context | P95 ≤ 1.5 s | 结构化过滤先行、Top-K 有界 |
| Provider delta → UI | P95 ≤ 100 ms | 有界 Channel、批量小 delta、非正文 Decoration |
| 首字可见 | P95 < 1.5 s | 基准 Provider ≤1.0 s，本地额外 ≤0.5 s |
| 10 万字格式预览 | P95 ≤ 2 s | AST 一次遍历、正则预编译、后台线程 |

长列表使用虚拟化；数据库读取使用投影而非 `SELECT *`；正文 FTS 和 Snapshot 重建在后台执行。流式高频事件允许每 16～33 ms 合并 UI 刷新，但不得改变事件序号和最终文本。

## 11.2 可靠性

- SQLite：`foreign_keys=ON`、WAL、`synchronous=NORMAL`、`busy_timeout=5000`。
- 启动运行轻量 integrity check；失败以只读模式打开并提供导出/恢复。
- 自动备份默认保留 7 个每日快照和 10 个手工快照。
- 背景 Job 使用数据库租约、attempt 和 `run_after`，进程重启后可继续。
- 派生数据统一有 `current/stale/rebuilding/failed`，不得用失败缓存充当权威。
- Provider 不可用时本地功能继续；语义校验不可用时明确显示降级。

## 11.3 成本控制

```text
Preview estimate
  → single/project/day/month budget guard
  → reserve estimated amount
  → provider call/retry usage events
  → settle actual usage
  → release difference / record estimate flag
  → report cost per generated and accepted 1K chars
```

- 规则、排版、库存、容量、冷却、Schema 全部本地执行。
- Context 只注入 Top-K；相同 task/input/context/model/prompt 允许指纹缓存。
- 三分支先返回短结构，不并行扩写三段正文。
- 摘要按 Scene → Chapter → Volume 增量聚合。
- 所有重试和格式修复计费可见；硬预算在 Provider 调用前阻断。

## 11.4 背压与并发

- 每项目正文生成 semaphore = 2；低成本后台 AI semaphore = 2；全局值可配置。
- 数据库写入不与 Provider stream 长期持锁。
- UI Channel 有界；消费者落后时合并连续 delta 为 snapshot，不丢终态/usage/error。
- 同一 Scene 可存在多个独立候选；采纳一个后同基线其他候选 stale。
- 取消只停止当前任务，不取消其他 Scene 任务或破坏已有完整候选。

---

# 12. 代码组织与模块边界

## 12.1 Monorepo 建议

```text
novel-copilot/
├── apps/
│   └── desktop/
│       ├── src/                         # React application
│       │   ├── app/
│       │   ├── features/story-bible/
│       │   ├── features/plotter/
│       │   ├── features/workspace/
│       │   ├── features/context-preview/
│       │   ├── features/refiner/
│       │   └── shared/
│       └── src-tauri/
│           ├── src/
│           │   ├── commands/            # thin Tauri handlers
│           │   ├── application/         # use cases
│           │   ├── domain/
│           │   │   ├── story_bible/
│           │   │   ├── plotter/
│           │   │   ├── editor/
│           │   │   ├── context/
│           │   │   ├── refiner/
│           │   │   └── validation/
│           │   ├── orchestration/
│           │   ├── infrastructure/
│           │   │   ├── sqlite/
│           │   │   ├── providers/
│           │   │   ├── credentials/
│           │   │   ├── search/
│           │   │   └── files/
│           │   └── jobs/
│           └── migrations/
├── packages/
│   ├── contracts/                       # JSON Schema + generated TS/Rust fixtures
│   ├── editor-extensions/               # SceneNode/SpecialBlock/marks
│   ├── prompt-templates/                # versioned immutable templates
│   ├── style-rules/                     # regex/whitelist fixtures
│   └── golden-set/                      # AI quality fixtures, no secrets
├── docs/
└── tooling/
```

## 12.2 前端 feature 边界

每个 feature 仅导出页面级组件、hooks 和公共 view model。跨 feature 数据通过 Query Key/typed IPC 获取，不从另一个 feature 的内部 store 读取。`workspace` 可以组合 `story-bible` 的只读 Context View，但不能导入其表单内部实现。

## 12.3 Rust crate/module 边界

- `domain`：纯领域类型、规则、错误；尽量无 I/O，可单元测试。
- `application`：事务编排、权限/版本/预算守卫、领域事件。
- `orchestration`：AI 状态机、Context/Prompt、模型路由、流累积。
- `infrastructure`：SQLite、Provider、文件、凭据、系统时间的具体适配器。
- `commands`：Tauri DTO 入口，不直接执行 SQL。
- `jobs`：可靠后台作业执行器，只调用 Application Service。

禁止跨层直接访问：React → SQLite、Command → SQL、Provider → Repository、Domain → Tauri。

## 12.4 契约生成和版本

1. `packages/contracts/schemas` 存 JSON Schema Draft 2020-12。
2. CI 从 Schema 生成/校验 TypeScript 类型和 Rust fixture；生成物不得手工修改。
3. Schema ID 使用 `novel-copilot://schema/<name>-vN`；破坏性变化提升主版本。
4. Prompt Template 记录引用的 Schema 版本；任务日志记录两者。
5. 数据库 Schema、项目包 Schema、IPC Schema 和 Agent Output Schema 分别版本化，不共用一个含糊版本号。

---

# 13. 可观测性与测试架构

## 13.1 Trace

一次 AI 任务的 `trace_id` 贯穿：

```text
IPC request
→ context build/retrieval/token allocation
→ pre-validation
→ provider request/retry/TTFT
→ parse/repair
→ post-validation
→ candidate persistence
→ user acceptance
→ memory extraction/confirmation
```

日志字段至少包括 `trace_id/task_id/project_id_hash/task_type/status/provider/model/template_version/schema_version/token/latency/error_code`。默认不记录正文、Prompt、项目名、人名和路径。

## 13.2 测试金字塔

| 层 | 重点 |
|---|---|
| Domain Unit | 账本、容量、时点、IF-THEN 优先级、Prompt 裁剪、Patch、排版 |
| Contract | TS/Rust DTO、Provider 流、Schema 缺失/额外字段、错误归一 |
| Repository Integration | SQLite 事务、WAL 并发、迁移、FTS、stale 传播 |
| Component | TipTap SceneNode、IME、跨 Scene Selection、Diff、任务 Reducer |
| End-to-End | 建项→设定→拆纲→生成→采纳→锁定→回写→排版→导出 |
| Recovery/Security | 崩溃、磁盘满、损坏、Zip Slip、Prompt Injection、密钥扫描 |
| Golden Set | OOC、库存、秘密、爽点闭环、事实保护、三分支差异 |

## 13.3 Provider 契约测试

每个 Adapter 必须覆盖：

- 正常 text/json delta 与 usage；
- 事件分片在任意 UTF-8 边界；
- 重复/迟到/截断事件；
- 取消支持与不支持；
- 401、403、429 `Retry-After`、5xx、DNS、TLS、超时；
- 严格 Schema、普通 JSON 和无结构化能力；
- Provider request ID、finish reason 和 usage 归一化。

测试使用 Mock Server，CI 不调用付费生产模型。模型质量回归作为受控、可计费的单独 Pipeline。

## 13.4 架构门禁

- 依赖检查：Domain crate 不得依赖 Tauri/SQLite/Provider crate。
- Secret scan：数据库 fixture、日志 snapshot、项目包和前端 bundle 中无 API Key。
- JSON Schema fixtures 全部通过 TS/Rust 双端验证。
- Markdown/HTML 格式化器属性测试保证词汇序列不变。
- 数据库迁移在最新生产样本副本上前向执行、备份恢复和只读降级通过。
- 关键性能基准超过第 11.1 节预算时阻止发布。

---

# 14. 构建、升级与发布

## 14.1 构建产物

- Windows x64/ARM64 安装包和签名可执行文件。
- 内置 SQLite migrations、JSON Schemas、Prompt Templates、Style Rules。
- 不内置用户 API Key，不在构建日志中使用生产密钥。
- Provider Adapter 和 Prompt Registry 的版本清单写入 About/诊断报告。

## 14.2 启动顺序

```text
Verify app data directory
→ acquire single-instance/project write protection
→ initialize logging redaction
→ open SQLite + pragmas
→ lightweight integrity check
→ run pending migrations after backup
→ recover interrupted jobs/streams
→ validate built-in schemas/templates/rules checksum
→ create WebView and expose capability-limited Commands
```

数据库校验失败时不得强行迁移，进入只读恢复模式。Prompt/规则资源校验失败时禁用 AI/Refiner 对应功能，但允许编辑与导出。

## 14.3 更新与迁移

- 应用更新前提醒保存，迁移前自动创建数据库备份。
- 迁移必须向前执行且单步可检测；失败回滚事务并保留旧版本只读导出能力。
- 项目包导入先按其 Schema 版本逐级迁移到临时库。
- Prompt、Style Rule 和 Provider 配置升级不原地修改历史版本。
- 自动更新不得在用户编辑或 AI 任务运行中强制重启。

## 14.4 备份恢复

SQLite 在线备份 API 或安全 checkpoint 后快照；不得在 WAL 未处理时仅复制主数据库文件。恢复前先创建当前保护快照，恢复成功后重建 FTS、Snapshot、摘要状态和缓存。

---

# 15. 架构决策记录（ADR）

| ADR | 决策 | 状态 | 后果 |
|---|---|---|---|
| ADR-001 | Tauri 2 + Rust Core | Accepted | 较小攻击面；团队需要 Rust 能力 |
| ADR-002 | SQLite 为唯一权威事务库 | Accepted | 简化 Local-First；多人协作需未来架构升级 |
| ADR-003 | Scene 是最小创作边界 | Accepted | 易版本/检索；跨 Scene 改写需拆解操作 |
| ADR-004 | AI Candidate 与正式内容隔离 | Accepted | 多一步确认；换来可回滚和防污染 |
| ADR-005 | 自研确定性 Agent Pipeline | Accepted | 状态可审计；需要维护 Provider/Schema 基础设施 |
| ADR-006 | MVP 结构化 + FTS，向量可插拔 | Accepted | 降低部署复杂度；语义召回需验证后开启 |
| ADR-007 | Tauri Channel 对 UI，Provider SSE 对外 | Accepted | 无本地端口；未来 API 需做等价 SSE 映射 |
| ADR-008 | 密钥仅存 OS Credential Store | Accepted | 备份/项目包不携带密钥，用户需重新配置 |

ADR 变更必须记录动机、替代方案、对 SRS/NFR 的影响、迁移计划和回滚方案。

---

# 16. 风险与缓解

| 风险 | 概率/影响 | 缓解 |
|---|---|---|
| Rust/TipTap 跨语言契约漂移 | 中/高 | JSON Schema 单一来源、双端 fixture、契约 CI |
| 中文 FTS 召回不足 | 中/中 | Phase 0 评测预切词/Tokenizer；索引可替换 |
| Provider 流协议差异 | 高/中 | 规范化 Adapter、Mock 契约测试、最终候选拉取 |
| 长篇 Context 漏设定 | 中/高 | L0～L4 不可裁剪、来源 manifest、Golden Set |
| 语义校验误报 | 高/中 | 双侧证据、置信阈值、默认 warning/suggestion |
| 版本/候选竞态 | 中/高 | base version/hash、原子采纳、同基线候选 stale |
| SQLite 大量版本膨胀 | 中/中 | 自动保存合并、命名版本、归档/清理策略、容量监测 |
| 模型成本失控 | 中/高 | 预览、硬预算、并发限制、重试计费、采纳成本指标 |
| Prompt Injection | 中/高 | 不可信素材区、无任意工具、Schema、人工确认 |
| 磁盘满/数据库损坏 | 低/高 | 内存保护、紧急导出、备份、只读恢复 |

---

# 17. 实施切分与依赖顺序

```mermaid
flowchart LR
    A[Contracts / SQLite / Version Model] --> B[Scene Editor]
    A --> C[Story Bible / Ledger]
    C --> D[State Snapshot]
    B --> E[Candidate Diff / Patch]
    D --> F[Context Builder]
    E --> G[Agent Orchestrator]
    F --> G
    G --> H[Provider / Streaming Commands]
    H --> I[Scene AI Commands]
    B --> J[Scene Lock]
    J --> K[Memory Extraction / Confirm]
    K --> D
    D --> L[Consistency Validation]
    B --> M[Refiner / Format / Export]
```

建议工程里程碑：

| 阶段 | 交付 |
|---|---|
| Phase 0 | Tauri/TipTap/SQLite/Provider Stream PoC，Schema 契约与中文 IME 验证 |
| Phase 1 | 无 AI 的项目、Story Bible、卷章 Scene、版本、导出闭环 |
| Phase 2 | Plotter、Context Preview、Prompt Registry、规划 Agent |
| Phase 3 | 四类 AI 指令、任务流、候选 Diff、预算和取消 |
| Phase 4 | Snapshot、Memory、FTS、L1/L2/L3 一致性闭环 |
| Phase 5 | 去 AI 味、事实保护、排版、项目包和发布检查 |
| Phase 6 | Golden Set、性能、恢复、安全、Provider 契约与发布门禁 |

任何阶段不得跳过“版本 → 候选 → 人工采纳 → 锁定 → 回写”的主链去追求自动连续生成。

---

# 附录 A：错误域

| 错误域 | 代表错误 |
|---|---|
| Contract | `E_SCHEMA_INVALID`、`E_OUTPUT_PARSE` |
| Version | `E_VERSION_CONFLICT`、`E_PATCH_STALE`、`E_CONTEXT_STALE` |
| Context | `E_CONTEXT_OVERFLOW`、`E_FUTURE_FACT` |
| Domain Rule | `E_NEGATIVE_BALANCE`、`E_CAPACITY_EXCEEDED`、`E_ABILITY_LOCKED` |
| Provider | `E_PROVIDER_AUTH`、`E_PROVIDER_RATE_LIMIT`、`E_PROVIDER_TIMEOUT` |
| Budget | `E_BUDGET_EXCEEDED`、`E_CONCURRENCY_LIMIT` |
| Storage | `E_STORAGE_BUSY`、`E_STORAGE_WRITE`、`E_DATABASE_INTEGRITY` |
| File | `E_IMPORT_UNSAFE`、`E_EXPORT_WRITE`、`E_CHECKSUM_MISMATCH` |

错误必须携带安全的用户消息、是否可重试、`request_id/trace_id` 和必要的非敏感详情。不得返回完整 Prompt、正文、密钥或本机用户名路径。

# 附录 B：架构验收清单

- [ ] WebView 无数据库、文件、凭据和任意网络直连能力。
- [ ] 五大模块均通过 Application Service 与领域端口实现，无跨层直连。
- [ ] Scene、Outline、Context、Candidate 全部绑定版本/哈希。
- [ ] Provider SSE 可归一为标准事件，Tauri Channel 断流/取消/终态可恢复。
- [ ] 候选不进入正式正文，拒绝候选不进入长期记忆。
- [ ] L0～L4 硬上下文超限时显式失败，不静默裁剪。
- [ ] 资产/能力硬规则由本地代码校验；语义问题有双侧证据。
- [ ] API Key 仅在 OS 凭据库，日志/SQLite/项目包扫描为 0。
- [ ] 断网时编辑、搜索、规则、排版、版本和导出可用。
- [ ] 性能、恢复、Golden Set 和 Provider 契约达到 SRS 阈值。
