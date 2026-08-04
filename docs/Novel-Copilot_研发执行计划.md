# Novel-Copilot 研发执行计划

> 文档版本：V1.0  
> 文档状态：MVP 执行基线  
> 编制日期：2026-08-04  
> 计划周期：12 个有效研发周；单人全栈为 16～20 周  
> 上游依据：`docs` 目录内 BRD、PRD、SRS、总体架构、详细设计、数据库设计、API/流式规范

## 0.1 输入基线

| 文档 | 本计划采用内容 |
|---|---|
| [BRD](./AI网文爆款创作助手_BRD.md) | 业务目标、MVP 边界、人机协同和 Local-First 原则 |
| [PRD](./Novel-Copilot_PRD.md) | 功能优先级、用户流程、12 周阶段和里程碑剧本 |
| [SRS](./Novel-Copilot_SRS.md) | 需求 ID、数据/接口契约、NFR 和发布阈值 |
| [总体架构](./Novel-Copilot_总体架构设计文档.md) | Tauri/React/Rust/SQLite 分层、模块依赖和安全边界 |
| [详细设计](./Novel-Copilot_详细设计文档.md) | 类/组件、TipTap、Prompt、校验和降级算法 |
| [数据库设计](./Novel-Copilot_数据库与数据结构设计文档.md) | 物理表、DDL、索引、事务、迁移和恢复 |
| [API/流式规范](./Novel-Copilot_API接口与AI流式交互规范文档.md) | CRUD、四类 AI 指令、SSE/Channel、错误和幂等 |

发生冲突时按以下顺序处理：数据安全/作者控制不变量 > SRS 规范性需求 > 已接受 ADR > 数据库/API 物理契约 > 详细设计实现建议 > PRD 排期建议。任何冲突必须形成变更记录，不能由开发者临时选择。

---

# 1. 计划目标与边界

## 1.1 交付目标

在 12 个有效研发周内交付 Windows MVP Release Candidate，完成以下闭环：

```text
创建项目
→ Story Bible / Persona / Inventory
→ Volume / Chapter / Scene 规划
→ TipTap 场景写作
→ Context Preview / Prompt Assembly
→ AI 流式候选
→ Diff / 局部采纳 / 版本
→ Scene 锁定
→ 记忆候选 / 人工回写
→ 一致性校验
→ 去 AI 味 / 排版
→ TXT / Markdown / 项目包导出
```

## 1.2 MVP 范围

必须交付：

- Tauri 2 + React/TypeScript + TipTap 桌面应用；
- Rust 本地核心、SQLite WAL/FTS5、OS Credential Store；
- `projects/personas/inventories/outlines/scene_contents/token_logs` 及支持表；
- 五大核心模块和四类 AI 写作指令；
- Candidate 隔离、版本绑定、人工回写和审计；
- Provider SSE → Tauri Channel 标准流式事件；
- 本地确定性 L1/L2 校验与可降级 L3 语义校验；
- 去 AI 味检测、事实保护式润色和网文排版；
- TXT、Markdown、项目包导入导出、备份恢复；
- Golden Set、性能、恢复、安全和契约测试。

不进入 MVP：多人协作、云同步、自动发布平台、自由知识图谱画布、无人值守整书生成、训练基础模型、版权判定。

## 1.3 关键不变量

| ID | 不变量 |
|---|---|
| INV-01 | AI 输出先写 Candidate，不直接改正文/细纲/权威设定 |
| INV-02 | Scene 是生成、版本、校验、锁定和回写最小边界 |
| INV-03 | Patch 使用 `base_version + content_hash`，旧候选不可应用 |
| INV-04 | L0～L4 上下文不可静默裁剪；超限显式失败 |
| INV-05 | 数量、容量、等级、冷却、时间和版本由本地代码判定 |
| INV-06 | API Key 只存 OS Credential Store |
| INV-07 | 断网时编辑、检索、规则、排版、版本和导出可用 |

---

# 2. 计划假设与团队

## 2.1 标准团队

| 代码 | 角色 | 投入 | 主要职责 |
|---|---|---:|---|
| PO | 产品经理/Agent 产品 | 1.0 | 需求裁决、Prompt、Golden Set、验收 |
| TL | Tech Lead/架构师 | 1.0 | 架构、契约、代码评审、风险和发布门禁 |
| UX | UI/UX | 0.5～1.0 | 三栏、Diff、问题、上下文、发布交互 |
| FE-A | 前端工程师 A | 1.0 | TipTap、Scene Block、保存、Diff |
| FE-B | 前端工程师 B | 1.0 | Story Bible、Plotter、右栏任务/问题/发布 |
| BE-A | Rust/本地核心 A | 1.0 | SQLite、Repository、版本、任务、文件/密钥 |
| BE-B | Rust/本地核心 B | 1.0 | Context、Provider、检索、校验、后台 Job |
| AI | AI/Agent 工程师 | 1.0 | Prompt、Agent Schema、模型路由、评测 |
| QA | 测试工程师 | 1.0 | 契约、E2E、性能、恢复、安全、Golden Set |

团队不足时按依赖顺序减范围，不并行削弱版本/候选/回写链。单人全栈保持阶段顺序，将 P1 延后，总周期调整为 16～20 周。

## 2.2 模块责任

| 模块 | Accountable | Responsible | Consulted |
|---|---|---|---|
| Contracts/Architecture | TL | TL、BE-A | FE-A、AI、QA |
| Story Bible/Inventory | TL | BE-A、FE-B | PO、AI、QA |
| Plotter/Trope | PO | FE-B、AI、BE-B | TL、QA |
| Workspace/TipTap | TL | FE-A、FE-B | UX、BE-A、QA |
| Context/Memory | TL | BE-B、AI | BE-A、PO、QA |
| Orchestrator/Provider | TL | BE-B、AI | FE-A、QA |
| Validation | TL | BE-A、BE-B、AI | PO、QA |
| Refiner/Formatter | PO | AI、BE-B、FE-B | QA、TL |
| Data/Backup/Migration | TL | BE-A | BE-B、QA |
| Release/Quality | TL | QA、TL | 全员 |

## 2.3 计划计量

- 1 人日 = 6 小时有效研发时间；会议、评审和支持占 20%。
- W1 是 Kickoff 后第一个完整工作周；节假日/组织休假顺延日历日期，不压缩有效周。
- 人日是任务规模，不是串行工期；同阶段按依赖并行。
- P0 闭环任务不得用加班换取跳过测试或审计。

---

# 3. 工程基线与工作方式

## 3.1 Monorepo 首版结构

```text
novel-copilot/
├── apps/desktop/src/
├── apps/desktop/src-tauri/src/
├── apps/desktop/src-tauri/migrations/
├── packages/contracts/schemas/
├── packages/editor-extensions/
├── packages/prompt-templates/
├── packages/style-rules/
├── packages/golden-set/
├── docs/
└── tooling/
```

## 3.2 工具基线

| 类别 | 选择 |
|---|---|
| Workspace | pnpm workspace |
| Desktop | Tauri 2、Rust stable、Tokio |
| Frontend | React、TypeScript strict、Vite |
| Editor | TipTap/ProseMirror |
| State | TanStack Query、Zustand、TipTap State |
| Database | SQLite、SQLx、WAL、FTS5 |
| Frontend Test | Vitest、Testing Library、Playwright |
| Rust Test | `cargo test`；可选 `cargo nextest` |
| Contract | JSON Schema Draft 2020-12、Ajv/Rust validator |
| CI | GitHub Actions 或团队现有等价系统 |

## 3.3 分支与合并

- 主干开发；短分支命名 `feat/WBS-ID-description`、`fix/WBS-ID-description`。
- PR 必须关联 WBS ID、验收条件和测试证据。
- Contracts、Migration、Prompt Template 和 Style Rule 变更需 TL + 对应领域 Owner 双审。
- 禁止在已发布 Schema/Prompt/Rule 上原地修改；创建新版本。
- PR 小于约 600 有效代码行；机械生成/迁移文件单列说明。

## 3.4 Definition of Ready

任务进入开发前必须具备：范围、输入输出、异常、依赖、验收条件、UI 状态（如适用）、Schema/表/API 引用、测试数据和 Owner。缺任一项回到 Refinement。

## 3.5 Definition of Done

代码合并、单元/契约测试通过、错误和日志脱敏、文档/Schema 同步、可观测字段齐全、QA 验收证据入库、无新增 P0/P1 缺陷。AI 功能还必须记录模型/Prompt/Context/token/成本并通过 Candidate 隔离。

---

# 4. 总体排期与依赖

## 4.1 12 周阶段

| 阶段 | 有效周 | 目标 | 退出里程碑 |
|---|---|---|---|
| Phase 0 技术验证 | W1～W2 | 工程、契约、SQLite、TipTap、Provider 流 PoC | G0 技术可行性 |
| Phase 1 本地创作骨架 | W3～W4 | 无 AI 完成设定→大纲→正文→导出 | M1 本地写作 |
| Phase 2 规划与 Context | W5～W6 | 规划 Agent、爽点、Prompt Preview | M2 结构规划 |
| Phase 3 Copilot | W7～W8 | 四指令、流式任务、候选 Diff、预算 | M3 Human-in-the-Loop |
| Phase 4 记忆与一致性 | W9～W10 | 回写、Snapshot、FTS、L1/L2/L3 | M4/M5 记忆与一致性 |
| Phase 5 净稿与发布 | W11 | 去 AI 味、排版、项目包 | M6 净稿发布 |
| Phase 6 稳定与 RC | W12 | Golden/性能/恢复/安全/签名 | G6 Release Candidate |

## 4.2 依赖图

```mermaid
flowchart LR
    C[Contracts] --> DB[SQLite/Migrations]
    C --> IPC[Typed IPC]
    DB --> VER[Version Model]
    VER --> EDIT[Scene Editor]
    DB --> SB[Story Bible/Ledger]
    SB --> SNAP[State Snapshot]
    EDIT --> PATCH[Candidate Diff/Patch]
    SNAP --> CTX[Context Builder]
    IPC --> ORCH[Orchestrator/Provider]
    CTX --> ORCH
    PATCH --> ORCH
    ORCH --> COMMANDS[Four AI Commands]
    EDIT --> LOCK[Scene Lock]
    LOCK --> MEMORY[Extract/Confirm]
    MEMORY --> SNAP
    SNAP --> VALIDATE[Consistency]
    EDIT --> REFINE[Refiner/Formatter/Export]
```

## 4.3 Gantt 基线

```mermaid
gantt
    title Novel-Copilot MVP - 12 Effective Weeks
    dateFormat  YYYY-MM-DD
    excludes weekends
    section Phase 0
    Engineering and PoC        :p0, 2026-08-10, 10d
    section Phase 1
    Local writing skeleton     :p1, after p0, 10d
    section Phase 2
    Plotter and Context        :p2, after p1, 10d
    section Phase 3
    Copilot commands           :p3, after p2, 10d
    section Phase 4
    Memory and consistency     :p4, after p3, 10d
    section Phase 5
    Refine and publish         :p5, after p4, 5d
    section Phase 6
    Stabilization and RC       :p6, after p5, 5d
```

Gantt 日期仅为以 2026-08-10 Kickoff 的工作日示例；法定节假日和团队休假由 PO/TL 在 Kickoff 时重排，不减少有效研发周。

## 4.4 人日与容量

| 阶段 | 计划人日 | 阶段技术容量 | 缓冲说明 |
|---|---:|---:|---|
| Phase 0 | 47 | 70 | PoC 不确定性缓冲 23 |
| Phase 1 | 60 | 70 | 集成/恢复缓冲 10 |
| Phase 2 | 63 | 70 | 模型/Context 调优缓冲 7 |
| Phase 3 | 63 | 70 | Provider/流式缓冲 7 |
| Phase 4 | 70 | 70 | 满负荷，禁止新增范围 |
| Phase 5 | 44 | 35 | PO/UX 与 Phase 4 尾项并行；需提前启动规则/交互准备 |
| Phase 6 | 33 + 缺陷修复 | 35 | 使用全局剩余缓冲处理缺陷 |

总计划约 380 人日，标准 7 人技术团队 12 周容量约 420 有效人日，约 40 人日为全局缓冲。Phase 5 单周任务原始估算 44 人日，必须前置以下 9 人日：P5-06 Parser 骨架在 W4 完成 3 人日，P5-01 Rule Registry 骨架在 W6 完成 3 人日，P5-09 项目包 Manifest/Schema 在 W8 完成 3 人日。W11 只保留约 35 人日实现与集成；不得挪用 Phase 6 安全和恢复测试补功能。

---

# 5. Phase 0：技术验证（W1～W2）

## 5.1 WBS

| ID | 任务 | Owner | 支持 | 人日 | 依赖 | 产物 | 验收 |
|---|---|---|---|---:|---|---|---|
| P0-01 | 初始化 pnpm/Tauri/Rust Monorepo | TL | FE-A、BE-A | 3 | 无 | 根配置、desktop app | Windows dev build 启动 |
| P0-02 | CI、lint、test、secret scan | TL | QA | 3 | P0-01 | CI workflow | 空项目所有门禁通过 |
| P0-03 | 建立 JSON Schema Registry | TL | BE-A、FE-A | 4 | P0-01 | `packages/contracts/schemas` | TS/Rust 同 fixture 通过 |
| P0-04 | 拆分 `0001_initial.sql/0002_indexes.sql` | BE-A | TL | 5 | P0-03 | migrations | 内存/临时 SQLite 全部执行 |
| P0-05 | Repository/UnitOfWork PoC | BE-A | QA | 4 | P0-04 | DB adapter | 乐观锁和事务回滚测试 |
| P0-06 | TipTap SceneBlock + 中文 IME PoC | FE-A | UX、QA | 5 | P0-01 | editor extension | 输入/Selection/IME 不跳动 |
| P0-07 | 保存、恢复、Patch/Diff PoC | FE-A | BE-A | 5 | P0-05、P0-06 | single Scene demo | 崩溃恢复≤5秒、一次撤销 |
| P0-08 | Provider Adapter + SSE/Channel PoC | BE-B | AI、FE-B | 5 | P0-01、P0-03 | mock provider | delta/usage/cancel/reconnect 通过 |
| P0-09 | OS Credential Store PoC | BE-A | TL、QA | 3 | P0-01 | credential adapter | 密钥不进 SQLite/日志 |
| P0-10 | 中文 FTS 方案评测 | BE-B | AI、QA | 4 | P0-04 | benchmark report | 召回/延迟/打包结论 |
| P0-11 | Prompt/Agent Golden Set 骨架 | AI | PO、QA | 4 | P0-03 | 10 条 fixture | 可离线跑 Mock contract |
| P0-12 | ADR/技术决策冻结 | TL | 全员 | 2 | P0-06～11 | ADR-001～008 | G0 评审签字 |

## 5.2 W1 目标

- 仓库、CI、Contracts、初始 Migration 可运行；
- Tauri/React/TipTap 空壳可启动；
- Provider Mock 能返回标准 delta；
- UX 完成三栏、Diff、问题卡低保真流程。

## 5.3 W2 目标和 G0

G0 必须同时满足：

1. 单 Scene 可编辑、保存、重启恢复；
2. Mock Provider 流式内容在右栏显示且不写正文；
3. 候选应用绑定 base hash，应用后可一次撤销；
4. 六张核心表和支持表迁移成功；
5. API Key 只存 OS Credential Store；
6. 中文 FTS 方案有记录的选型结论；
7. 无未决“换 Electron/换数据库/换编辑器”阻断项。

G0 未通过时不得进入 AI 功能开发；允许延长 Phase 0 或降级非核心 UI。

## 5.4 Phase 0 实际进度（2026-08-04）

| ID | 状态 | 验收证据 |
|---|---|---|
| P0-01 | ✅ 完成 | pnpm/Tauri 2/React/Rust Monorepo；Windows `tauri dev` 已启动响应窗口 |
| P0-02 | ✅ 完成 | `.github/workflows/quality.yml`；lint/test/build/Clippy/secret scan 总门禁通过 |
| P0-03 | ✅ 完成 | Draft 2020-12 Schema Registry；TS/Rust 对同一 valid/invalid fixture 结果一致 |
| P0-04 | ✅ 完成 | `0001_initial.sql/0002_indexes.sql`；六核心表、支持表、FTS 迁移及重启幂等测试通过 |
| P0-05 | ✅ 完成 | Repository 事务、乐观锁、失败回滚测试通过；驱动选择见 CHG-001/ADR-002 |
| P0-06 | ✅ 完成 | TipTap `SceneBlock`、中文 composition/Selection/锚点测试和三栏 Workspace 完成 |
| P0-07 | ✅ 完成 | 700ms SQLite 自动保存、同步恢复缓冲、base hash、Diff、显式采纳和一次撤销完成 |
| P0-08 | ✅ 完成 | Mock Provider 的 SSE 解析、Tauri Channel、delta/usage/cancel/reconnect 测试通过 |
| P0-09 | ✅ 完成 | Windows Credential Manager disposable write/exist/delete 探针通过，测试条目已删除 |
| P0-10 | ✅ 完成 | 3,000 文档/500 查询基准完成；选择 FTS5 trigram，见 ADR-006/FTS 报告 |
| P0-11 | ✅ 完成 | 三题材 10 条 Golden fixture；离线 deterministic Mock contract 全部通过 |
| P0-12 | ✅ 完成 | ADR-001～008 状态 Accepted；G0 验证记录已归档 |

G0 结果：**PASS**。验收命令为 `corepack pnpm g0:verify`；工程记录、运行证据、限制和复现步骤分别见 `artifacts/test-reports/G0/phase0-verification.md`、`docs/phase0-runbook.md`。当前 P0/P1 阻断缺陷为 0，Phase 0 完成度 12/12（100%）。

---

# 6. Phase 1：本地创作骨架（W3～W4）

## 6.1 WBS

| ID | 任务 | Owner | 支持 | 人日 | 依赖 | 产物 | 验收 |
|---|---|---|---|---:|---|---|---|
| P1-01 | Project CRUD/回收区/设置 | BE-A | FE-B | 4 | P0-05 | service + UI | 创建/修改/归档/恢复 |
| P1-02 | Persona CRUD/版本/锁定 | BE-A | FE-B、AI | 6 | P0-03、P0-05 | domain + forms | IF-THEN/内外层 Schema 通过 |
| P1-03 | 有向关系矩阵与历史 | FE-B | BE-A | 5 | P1-02 | matrix UI/service | A→B/B→A 独立 |
| P1-04 | Inventory/Ability CRUD | BE-A | FE-B | 5 | P0-05 | ledger domain/UI | 不允许直接改余额 |
| P1-05 | Ledger 预览/确认/单位/容量 | BE-A | QA | 6 | P1-04 | rules + tests | 负库存/超容阻断 |
| P1-06 | Volume/Chapter/Scene 树 CRUD | FE-B | BE-A | 6 | P0-05 | outline tree | 拖拽、锁定、软删除 |
| P1-07 | Outline Version/确认 | BE-A | FE-B | 4 | P1-06 | version service | current/confirmed 唯一 |
| P1-08 | 三栏 Workspace Shell | FE-B | UX、FE-A | 5 | P0-06 | responsive workspace | 1366×768 可用 |
| P1-09 | Scene Editor 正式实现 | FE-A | BE-A | 7 | P0-07、P1-06 | SceneBlock/editor | 自动保存/历史/恢复 |
| P1-10 | Story Bible 当前 Scene 看板 | FE-B | BE-A | 4 | P1-02～06 | left panel | ID/时点数据正确 |
| P1-11 | TXT/Markdown 基础导出 | BE-A | FE-B、QA | 3 | P1-09 | export service | 不含编辑器装饰层 |
| P1-12 | M1 E2E 与恢复测试 | QA | 全员 | 5 | P1-01～11 | E2E report | M1 剧本通过 |

## 6.2 M1 验收剧本

创建末日项目 → 录入 3 个角色、2 条行为规则、1 个空间、10 项物资 → 创建 1 卷/1 章/2 Scene → 编写正文 → 强制终止应用 → 恢复输入 → 导出 TXT。

通过标准：无 AI/网络仍可完成；恢复丢失≤5秒；引用不因更名/拖拽失效；导出无 Decoration/系统字段。

---

# 7. Phase 2：Plotter 与 Context（W5～W6）

## 7.1 WBS

| ID | 任务 | Owner | 支持 | 人日 | 依赖 | 产物 | 验收 |
|---|---|---|---|---:|---|---|---|
| P2-01 | Prompt Registry/版本/校验和 | AI | BE-B、TL | 4 | P0-03 | prompt package | 已发布模板不可原地修改 |
| P2-02 | Model Profile/能力/价格设置 | BE-B | FE-B | 4 | P0-08、P0-09 | model settings | 测试连接/价格未知处理 |
| P2-03 | State Snapshot Builder v1 | BE-A | BE-B | 6 | P1-02～07 | snapshot service | 时点角色/资产可重算 |
| P2-04 | Hybrid Retriever v1 | BE-B | AI | 5 | P0-10、P2-03 | structured + FTS | 不跨项目/不取未来事实 |
| P2-05 | Token Budgeter/Tokenizer | BE-B | AI、QA | 5 | P2-02 | budget engine | L0-L4 不被裁剪 |
| P2-06 | Context Builder/Package Store | BE-B | AI | 7 | P2-01、03～05 | context service | fingerprint 稳定、stale 生效 |
| P2-07 | Context Preview UI | FE-B | FE-A、UX | 5 | P2-06 | right panel | 来源/token/费用可见 |
| P2-08 | PlannerAgent 卷/章纲 | AI | BE-B、PO | 6 | P2-01、02、06 | schemas/templates | 结构化输出/锁定项不改 |
| P2-09 | ScenePlannerAgent | AI | BE-B、PO | 6 | P2-08 | scene schema output | 默认 3～4 Scene |
| P2-10 | OutlineValidator | BE-A | AI、QA | 5 | P2-03、P2-09 | validator | 承接/可达/秘密/资产 |
| P2-11 | TropeEvaluator/情绪曲线 | AI | FE-B、PO | 5 | P1-07 | trope service/UI | 闭环/烈度疲劳提示 |
| P2-12 | M2 契约/E2E/成本测试 | QA | 全员 | 5 | P2-01～11 | report | M2 剧本通过 |

## 7.2 M2 验收

输入 300 字梗概 → 生成 3 卷 → 首章拆 4 Scene → 每场含状态变化、爽点、情绪和目标字数 → 锁定一场后重生成其他场 → Preview 显示正确角色/资产/上下文和费用。

必须证明：锁定项不变；未来正文事实未召回；Context source version 改变后旧 Preview 被拒绝。

---

# 8. Phase 3：Copilot 指令（W7～W8）

## 8.1 WBS

| ID | 任务 | Owner | 支持 | 人日 | 依赖 | 产物 | 验收 |
|---|---|---|---|---:|---|---|---|
| P3-01 | AI Task 状态机/持久队列 | BE-B | BE-A | 6 | P2-06 | task service | 幂等/恢复/终态合法 |
| P3-02 | 标准流事件/StreamAccumulator | BE-B | FE-A | 5 | P0-08、P3-01 | Channel events | seq/snapshot/hash |
| P3-03 | TaskStreamReducer/任务面板 | FE-B | FE-A | 5 | P3-02 | task UI | 重连/缺口/终态 |
| P3-04 | Candidate Store/Diff/Patch | BE-A | FE-A | 7 | P1-09、P3-01 | candidate service | 旧基线禁止应用 |
| P3-05 | 场景扩写/续写 | AI | BE-B、FE-A | 5 | P3-01～04 | command + schema | 不越作用范围 |
| P3-06 | 爽点强化 | AI | BE-B、FE-B | 5 | P2-11、P3-04 | outline/text proposal | 改纲先确认 |
| P3-07 | 对话润色 | AI | BE-B、FE-A | 5 | P1-02、P3-04 | segment patches | 数字/秘密/结果不变 |
| P3-08 | 三分支预测/DiversityJudge | AI | BE-B、PO | 5 | P2-04、P3-01 | branch output | 三项差异且有代价 |
| P3-09 | Budget Guard/token_logs | BE-A | BE-B、FE-B | 4 | P2-02、P3-01 | cost service/UI | 重试成本可见 |
| P3-10 | 取消、超时、429/5xx 重试 | BE-B | QA | 5 | P3-01、02 | failure policy | 最大次数正确 |
| P3-11 | 快捷菜单/参数 Popover | FE-A | UX、FE-B | 5 | P3-05～08 | Bubble/Slash/Toolbox | 跨 Scene 禁用 |
| P3-12 | M3 E2E/Provider Contract | QA | 全员 | 6 | P3-01～11 | report | Human-in-the-Loop 通过 |

## 8.2 M3 验收

在 Scene 2 选区扩写，同时编辑 Scene 3；流返回后候选不会抢焦点。修改 Scene 2 基线后，旧候选必须 stale；正常候选可逐段采纳并一次撤销。429、5xx、断流、取消和解析修复次数与成本日志正确。

---

# 9. Phase 4：记忆与一致性（W9～W10）

## 9.1 WBS

| ID | 任务 | Owner | 支持 | 人日 | 依赖 | 产物 | 验收 |
|---|---|---|---|---:|---|---|---|
| P4-01 | Scene Lock/Unlock 事务 | BE-A | FE-A、QA | 4 | P1-09、P3-04 | scene service | blocking 时不可锁定 |
| P4-02 | Background Job 租约/恢复 | BE-A | BE-B | 4 | P3-01 | job runner | 崩溃后幂等重跑 |
| P4-03 | MemoryExtractorAgent | AI | BE-B、PO | 6 | P4-01、02 | schema/prompt | 只写候选 |
| P4-04 | EntityResolver/事实去重 | BE-B | AI | 5 | P1-02、P2-04 | resolver | 同名不误合并 |
| P4-05 | Memory Review/确认事务 | FE-B | BE-A、QA | 6 | P4-03、04 | review UI/service | 高风险逐项确认 |
| P4-06 | Scene/Chapter/Volume 摘要 | AI | BE-B | 5 | P4-03 | summary jobs | 只由已锁定下级聚合 |
| P4-07 | Snapshot 失效/重建 v2 | BE-A | BE-B | 5 | P2-03、P4-05 | invalidation | 恢复正文后正确 stale |
| P4-08 | FTS 索引/重建/降级 | BE-B | QA | 4 | P0-10、P4-02 | FTS jobs | current accepted only |
| P4-09 | L1 确定性校验 | BE-A | QA | 6 | P1-05、P4-07 | validators | 数量/容量/等级/冷却 |
| P4-10 | L2 时点/知情/可达校验 | BE-B | BE-A、QA | 6 | P4-07、08 | validators | 死亡/未来/泄密 |
| P4-11 | PersonaMatcher/L3 一致性 | AI | BE-B、PO | 7 | P4-03、09、10 | validator agent | 双侧证据/置信降级 |
| P4-12 | Issue Panel/解决动作 | FE-B | FE-A、UX | 5 | P4-09～11 | issue UI | 忽略仅当前版本 |
| P4-13 | M4/M5 Golden/E2E | QA | 全员 | 7 | P4-01～12 | report | 记忆与一致性剧本通过 |

## 9.2 M4 记忆闭环

Scene 2 使用 1 台发电机并揭露秘密 → 锁定 → 抽取流水/秘密候选 → 用户确认 → Scene 3 Snapshot 显示余额减少、知情者增加。拒绝候选不得影响下一 Scene；恢复 Scene 2 历史正文后变更必须 stale 并重建。

## 9.3 M5 一致性

分别构造：超量取物、空间超容、越级能力、冷却未结束、死亡角色出场、非知情者泄密、无理由违反高优先级 Persona 规则。

验收：L1/L2 硬冲突可定位并阻断；L3 有正文证据 A、设定证据 B 和置信度；无证据/低置信降为 suggestion；L3 故障不丢候选。

---

# 10. Phase 5：净稿与发布（W11）

## 10.1 WBS

| ID | 任务 | Owner | 支持 | 人日 | 依赖 | 产物 | 验收 |
|---|---|---|---|---:|---|---|---|
| P5-01 | Style Rule Registry/版本 | BE-B | AI、PO | 3 | P0-03 | rule package | 正反向规则可发布 |
| P5-02 | 本地去 AI 味检测 | BE-B | QA | 4 | P5-01 | detector | 白名单/范围/频次正确 |
| P5-03 | RefinerAgent/文本 Patch | AI | BE-B | 4 | P3-04、P5-02 | refine task | 不新增剧情 |
| P5-04 | FactPreservationChecker | BE-A | AI、QA | 5 | P4-09、P5-03 | checker | 专名/数字/极性/因果 |
| P5-05 | Refiner Review UI | FE-B | UX、FE-A | 4 | P5-02～04 | review UI | safe-only/逐项/撤销 |
| P5-06 | Markdown/HTML/PM AST Parser | BE-B | QA | 3 | P1-09 | semantic AST | SpecialBlock 保留 |
| P5-07 | NovelFormatter/手机预览 | BE-B | FE-B、QA | 5 | P5-06 | format engine/UI | 10万字≤2秒、不改词 |
| P5-08 | 发布检查 | BE-A | FE-B、QA | 3 | P4-12、P5-07 | publish validator | 阻断/强制导出审计 |
| P5-09 | 项目包导出/导入 | BE-A | QA | 5 | P0-04、P5-08 | manifest/checksum | 重导入引用/哈希一致 |
| P5-10 | 备份/只读恢复 | BE-A | TL、QA | 4 | P4-02、P5-09 | recovery flow | 损坏库可导出/恢复 |
| P5-11 | M6 E2E | QA | 全员 | 4 | P5-01～10 | report | 10章净稿发布通过 |

## 10.2 M6 验收

对 10 章执行套话检测 → 事实保护净稿 → 标准/单句排版 → 发布检查 → TXT/Markdown/项目包导出 → 新环境导入。

通过标准：排版非允许词汇变化为 0；事实保护 ≥95%；项目包不含密钥/OS 路径；实体、正文、版本、引用和 SHA-256 一致。

---

# 11. Phase 6：稳定与 Release Candidate（W12）

## 11.1 WBS

| ID | 任务 | Owner | 支持 | 人日 | 依赖 | 产物 | 验收 |
|---|---|---|---|---:|---|---|---|
| P6-01 | Golden Set 扩充到 100+ | AI | PO、QA | 5 | P4-13、P5-11 | fixed dataset | 三题材覆盖 |
| P6-02 | 大项目性能测试 | QA | FE-A、BE-A、BE-B | 5 | 全功能 | benchmark | 达 SRS P95 |
| P6-03 | 崩溃/断网/磁盘满/损坏 | QA | BE-A | 4 | P5-10 | recovery report | 正式正文不损坏 |
| P6-04 | Prompt Injection/项目隔离 | QA | TL、BE-B | 4 | 全功能 | security report | 跨项目/注入阻断 |
| P6-05 | Secret/日志/项目包扫描 | TL | QA、BE-A | 3 | P5-09 | scan report | API Key 泄露 0 |
| P6-06 | Provider 契约全矩阵 | QA | BE-B、AI | 4 | P3-10 | adapter report | 401/429/5xx/断流/取消 |
| P6-07 | DB Migration/备份恢复演练 | BE-A | QA、TL | 3 | P5-10 | migration report | 失败回滚/只读导出 |
| P6-08 | P0/P1 缺陷清零 | 各 Owner | QA | 变量 | P6-01～07 | defect report | 阻断缺陷 0 |
| P6-09 | Windows 签名安装包 | TL | BE-A | 3 | P6-08 | RC installer | Win10/11 安装/升级 |
| P6-10 | Release Notes/限制/隐私说明 | PO | TL、QA | 2 | P6-01～09 | release package | G6 评审通过 |

## 11.2 G6 发布门禁

| 类别 | 必须达到 |
|---|---|
| 功能 | 五模块端到端闭环，所有 P0 完成 |
| 缺陷 | P0/P1 阻断缺陷 0；P2 有已知限制和 Owner |
| 硬约束 | 确定性集合遵守率 ≥98% |
| 冲突 | 严重冲突召回 ≥85%，误报 ≤20% |
| 细纲 | 必须 beats 覆盖 ≥90% |
| 抽取 | 事实抽取准确 ≥90% |
| 净稿 | 事实保护 ≥95% |
| 分支 | 核心事件/选择差异 ≥90% |
| Schema | 首次 ≥95%，修复后 ≥99% |
| 性能 | 输入≤50ms、保存≤200ms、Context 缓存≤500ms、格式化≤2s |
| 恢复 | 未保存输入损失≤5s；正式正文不损坏 |
| 安全 | 密钥泄露 0、跨项目读取 0、项目包危险导入阻断 |

任一发布门禁未达到不得标记 RC。PO 无权单独豁免数据损坏、密钥、候选污染或跨项目隔离问题。

---

# 12. 测试执行矩阵

## 12.1 每阶段测试

| 测试 | P0 | P1 | P2 | P3 | P4 | P5 | P6 |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| Domain Unit | ● | ● | ● | ● | ● | ● | ● |
| TS/Rust Contract | ● | ● | ● | ● | ● | ● | ● |
| SQLite Integration | ● | ● | ● | ● | ● | ● | ● |
| TipTap Component/IME | ● | ● |  | ● |  | ● | ● |
| Provider Mock | ● |  | ● | ● | ● | ● | ● |
| E2E |  | ● | ● | ● | ● | ● | ● |
| Golden Set | 10 | 10 | 25 | 40 | 75 | 100 | 100+ |
| Performance | Smoke | Smoke | Context | Stream | Big project | Format | Full |
| Recovery/Security | PoC | Save |  | Stream | Jobs | Package | Full |

## 12.2 CI 命令基线

实现仓库后统一提供以下入口；CI 不允许各包自定义不可发现命令：

```powershell
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test
pnpm test:contracts
pnpm test:e2e
cargo fmt --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
sqlx migrate run --database-url $env:NOVEL_COPILOT_TEST_DB_URL
```

付费模型 Golden 回归不进入每个 PR；每日或 Release Pipeline 受预算控制执行。PR 使用 Provider Mock。

## 12.3 测试数据

固定三类项目：末日囤货、二次元同人、武侠/修仙。大项目 fixture 包含 500 章、300 万字、10 万正文版本、1 万事实；敏感内容全部为合成数据。

---

# 13. 质量和评审节奏

## 13.1 会议

| 节奏 | 会议 | 时长 | 输出 |
|---|---|---:|---|
| 每日 | Standup | 15 分钟 | 阻塞/当天目标 |
| 每周一 | Sprint Planning/Refinement | 60 分钟 | 本周 Ready 任务 |
| 每周三 | 技术/契约评审 | 45 分钟 | ADR/Schema/API 决策 |
| 每周五 | Demo + Quality Review | 60 分钟 | 可运行增量、指标、缺陷 |
| 阶段末 | Gate Review | 90 分钟 | 进入/不进入下一阶段 |

## 13.2 每周状态报告

```text
完成的 WBS / 验收证据
下周 WBS / Owner
里程碑燃尽与人日偏差
P0/P1/P2 缺陷数量和老化时间
性能/质量指标趋势
Token/费用与采纳率
风险触发与决策请求
范围变更
```

## 13.3 Code Review 清单

- 是否跨越 Domain/Application/Infrastructure 依赖边界；
- 是否携带 project/version/hash/idempotency；
- 是否可能让 Candidate 直写权威层；
- 事务内是否存在网络/模型/文件 I/O；
- 日志/错误是否可能包含正文、Prompt、密钥或路径；
- 是否补充单元/契约/恢复测试；
- Schema/Migration/Prompt/Rule 是否版本化。

---

# 14. 风险、触发器与应对

| ID | 风险 | Owner | 触发条件 | 预防 | 触发后动作 |
|---|---|---|---|---|---|
| R-01 | Rust/Tauri 能力不足 | TL | P0 PoC 延迟>3日 | P0 先验证 | 评估 Electron ADR，不改契约 |
| R-02 | TipTap 中文 IME/大文档不稳 | FE-A | 输入P95>50ms/丢选区 | Scene 局部挂载 | 缩小挂载范围、隔离流式 UI |
| R-03 | 中文 FTS 召回不足 | BE-B | 基准召回低于目标 | 比较三方案 | 采用预切词或受支持 tokenizer |
| R-04 | Provider 协议漂移 | BE-B | 契约测试失败 | Adapter/Mock | 禁用故障 Adapter，保留本地功能 |
| R-05 | Context 漏硬约束 | AI | Golden 硬约束下降 | L0-L4 不裁剪 | 阻断发布，回滚 Prompt/Router |
| R-06 | L3 误报过高 | AI | 误报>20% | 双证据/阈值 | 降为 suggestion，不阻断候选 |
| R-07 | 版本/候选竞态 | BE-A | stale Patch 被接受 | hash/事务测试 | P0 缺陷，立即冻结发布 |
| R-08 | SQLite 版本膨胀 | BE-A | fixture 超容量/打开慢 | 合并自动保存 | 清理策略/归档，不删引用版本 |
| R-09 | 模型成本超预算 | PO | 每千采纳字超预算 | Preview/Guard | 降模型/缩 Context/暂停低采纳任务 |
| R-10 | 密钥/正文泄露 | TL | scan/抓包命中 | Keychain/脱敏 | P0 安全事件，撤销密钥、冻结发布 |
| R-11 | 项目包损坏/攻击 | BE-A | Zip Slip/Hash 用例失败 | 临时目录/校验 | 禁用导入，修复前仅 TXT 导入 |
| R-12 | 范围膨胀 | PO | 新功能挤占 P0 | 变更控制 | P2/后续版本，不占闭环资源 |

---

# 15. 范围和变更控制

## 15.1 变更分类

| 级别 | 示例 | 审批 |
|---|---|---|
| C0 文案/无行为 | 提示文案、测试数据 | PO/Owner |
| C1 兼容行为 | 新可选字段、非破坏 UI | TL + PO |
| C2 契约/数据 | Schema、API、Migration、状态机 | TL + PO + QA |
| C3 架构/范围 | 换容器/数据库、云同步、多人 | 架构评审；MVP 默认拒绝 |

## 15.2 变更记录

每项 C1+ 必须记录：动机、影响的 SRS/WBS、兼容性、数据迁移、测试、成本、里程碑偏差和回滚。不得口头修改 API/Schema/Prompt。

---

# 16. 需求到执行追踪

| 能力 | SRS | 设计 | WBS | 验收 |
|---|---|---|---|---|
| Persona/IF-THEN/内外层 | SRS-SB-001～004 | 详细设计 3 | P1-02/03、P4-11 | M1/M5 |
| Inventory/Ability | SRS-SB-005～009 | 详细设计 3.6 | P1-04/05、P4-09 | M1/M4/M5 |
| 卷章 Scene/爽点 | SRS-PLT-001～009 | 详细设计 4 | P1-06/07、P2-08～11 | M2 |
| 三栏/TipTap/版本 | SRS-EDT-001～008 | 详细设计 5 | P0-06/07、P1-08～10 | M1/M3 |
| Context/Prompt | SRS-CTX-001～008 | 详细设计 6 | P2-01～07 | M2/M3 |
| 四类 AI 指令 | PRD FR-ED-04～07 | API 7 | P3-05～08/11 | M3 |
| Memory/Validation | SRS-SB/CTX | 详细设计 7 | P4-01～12 | M4/M5 |
| Refiner/Format | SRS-RFN-001～007 | 详细设计 8 | P5-01～08 | M6 |
| 数据/成本 | SRS 第5/6章 | 数据库设计 | P0-04/05、P3-09 | 全阶段 |
| 安全/恢复 | NFR-SEC/PERF | 总体架构 10/11 | P5-09/10、P6-02～07 | G6 |

---

# 17. Kickoff 后十个工作日清单

## Day 1

- TL：确认 W1 起止、团队名单、权限、技术决策 Owner。
- PO：冻结 MVP/P0，建立决策和风险台账。
- UX：交付三栏、Diff、上下文、问题卡流程草图。
- 全员：完成开发环境和仓库访问。

## Day 2

- 建 Monorepo、Tauri/React/Rust 空壳；
- 建 CI skeleton；
- 把数据库文档 SQL 拆为 migration；
- 建 contracts/schema 目录和命名规则。

## Day 3

- 执行 migration/rollback 测试；
- 实现 Typed IPC hello/health；
- 实现 SceneBlock 最小扩展；
- Mock Provider 返回 `task.status/candidate.delta/completed`。

## Day 4

- 实现单 Scene 保存和 content hash；
- 实现 OS Credential Store 写/测试连接；
- 建 Provider Event fixture；
- 建首 5 条 Golden Case。

## Day 5

- W1 Demo：创建 Scene → 输入 → 保存 → Mock 流显示；
- 评审 Contracts/Migration/SceneBlock；
- 清除 W1 阻塞，W2 任务 Ready。

## Day 6～7

- 完成 Patch/Diff/一次撤销；
- 完成 WAL/乐观锁/事务回滚；
- 完成流取消/断流/snapshot；
- 执行中文 FTS 三方案基准。

## Day 8

- 强制终止恢复测试；
- IME/Selection/流式并发测试；
- Secret scan 和日志脱敏测试；
- Golden Set 增至 10 条。

## Day 9

- 修复 PoC 阻断问题；
- 冻结首版 JSON Schema、DDL 和 Provider Event；
- 输出 FTS 选型、Container/DB/Editor ADR。

## Day 10

- G0 Review；
- 现场跑单 Scene 保存、恢复、流式、候选采纳、密钥检查；
- 通过后创建 Phase 1 Sprint Backlog；未通过项明确 Owner 和顺延影响。

---

# 18. 交付物目录

| 交付物 | 目标路径 |
|---|---|
| JSON Schema | `packages/contracts/schemas/*.json` |
| SQLite Migration | `apps/desktop/src-tauri/migrations/*.sql` |
| Rust Domain/Application | `apps/desktop/src-tauri/src/domain|application` |
| Provider Adapter | `apps/desktop/src-tauri/src/infrastructure/providers` |
| Prompt Template | `packages/prompt-templates/<task>/<version>` |
| Style Rules | `packages/style-rules/<version>` |
| TipTap Extensions | `packages/editor-extensions` |
| Golden Set | `packages/golden-set` |
| E2E/性能/安全报告 | `artifacts/test-reports/<milestone>` |
| ADR | `docs/adr/ADR-*.md` |
| Release Package | `artifacts/release/<version>` |

---

# 19. 最终 Definition of Done

1. 所有 P0 WBS 完成并有验收证据；
2. 六个里程碑剧本全部自动化或形成可重复的人工脚本；
3. Candidate、版本、回写和审计链不可绕过；
4. SQLite Migration、备份、恢复、项目包往返通过；
5. Provider、Prompt、Schema、Context、token、成本可追踪；
6. 断网、429、5xx、超时、解析失败、磁盘满、数据库损坏不造成正式正文丢失；
7. Golden Set、性能、事实保护和分支差异达到 SRS 门槛；
8. SQLite、日志、项目包、错误栈、前端 bundle 中 API Key 泄露为 0；
9. Windows 10/11、中文 IME、目标分辨率通过；
10. 已知限制、数据出站、隐私和成本策略在产品内可见。
