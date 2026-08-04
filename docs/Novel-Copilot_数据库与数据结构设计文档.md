# Novel-Copilot 数据库与数据结构设计文档

> 文档版本：V1.0  
> 文档状态：MVP 数据基线  
> 编制日期：2026-08-04  
> 上游基线：[SRS](./Novel-Copilot_SRS.md)、[总体架构](./Novel-Copilot_总体架构设计文档.md)、[详细设计](./Novel-Copilot_详细设计文档.md)  
> 配套接口：[API 与 AI 流式交互规范](./Novel-Copilot_API接口与AI流式交互规范文档.md)

---

# 1. 数据库选型与存储策略

## 1.1 选型

MVP 使用 SQLite 3.42+，启用 WAL、外键、JSON1 和 FTS5。SQLite 是唯一权威事务库；向量索引、Snapshot、摘要、FTS 和缓存均为可重建派生数据。

```sql
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA busy_timeout = 5000;
PRAGMA temp_store = MEMORY;
```

## 1.2 数据分层

| 层 | 表 | 权威 | 可重建 |
|---|---|---|---|
| Canonical | `projects/personas/relationships/inventories/inventory_ledger/outlines/outline_versions` | 是 | 否 |
| Manuscript | `scene_contents` | accepted/locked 版本是 | 否 |
| Candidate | `ai_candidates/memory_candidates` | 否 | 可清理 |
| Derived | `facts/summaries/state_snapshots/manuscript_fts` | 部分约束 | 是 |
| Audit | `ai_tasks/token_logs/validation_issues/audit_events` | 审计 | 不建议 |
| Secret | 无表 | API Key 不入库 | 存 OS 凭据库 |

## 1.3 通用约定

- ID：应用层生成 ULID，SQLite `TEXT PRIMARY KEY`。
- 时间：UTC ISO-8601 `TEXT`，应用层展示本地时区。
- 乐观锁：可变实体含 `version INTEGER NOT NULL DEFAULT 1`。
- JSON：`TEXT NOT NULL CHECK(json_valid(column))`，写入前再用 JSON Schema 校验。
- 软删除：`status/deleted_at`；被引用实体不得物理删除。
- 故事顺序：`sort_order INTEGER`；引用只用 ID。
- 精确数量：使用 `INTEGER value + INTEGER scale`，数值为 `value / 10^scale`；同一资产流水先换算到资产固定 scale。
- 费用：最小货币单位整数 `cost_minor` + `currency`，不使用浮点金额。
- 日志：默认不存 Prompt/响应正文；按用户设置存哈希或加密本地内容。

## 1.4 文件边界

```text
<app-data>/novel-copilot/
├── app.db
├── backups/
├── indexes/
├── cache/
├── recovery/
└── temp/
```

附件和导出文件走文件系统；数据库只存受控路径令牌/相对引用。API Key 不得写入任何目录或表。

## 1.5 上游逻辑实体到物理表映射

| SRS/总体架构逻辑名 | 本文物理表 | 说明 |
|---|---|---|
| Character / Persona | `personas` | `personas` 是角色聚合物理表，不再另建 `characters` |
| Asset / Ability / Container | `inventories` | 统一物品、空间、能力和货币 |
| Ledger Entry | `inventory_ledger` | 不可变库存/能力状态流水 |
| Volume / Chapter / Scene | `outlines` | 邻接表，以 `node_type` 区分三级节点 |
| Scene Outline Version | `outline_versions` | 所有层级均可版本化，Scene 使用完整 Scene Schema |
| Text Version | `scene_contents` | 每行一个不可变 Scene 正文版本 |
| AI Usage/Cost | `token_logs` | 每个 Provider attempt 一行 |

代码和迁移只能采用本文物理表名；领域层继续使用 `Character/Asset/TextVersion` 等业务概念。禁止同时创建同义的 `characters/assets/text_versions` 表。

---

# 2. ER 图

```mermaid
erDiagram
    PROJECTS ||--o{ PERSONAS : defines
    PROJECTS ||--o{ INVENTORIES : owns
    INVENTORIES ||--o{ INVENTORY_LEDGER : changes
    PERSONAS ||--o{ RELATIONSHIPS : directs
    PROJECTS ||--o{ OUTLINES : contains
    OUTLINES ||--o{ OUTLINES : parent_of
    OUTLINES ||--o{ OUTLINE_VERSIONS : versions
    OUTLINES ||--o{ SCENE_CONTENTS : writes
    SCENE_CONTENTS ||--o{ FACTS : yields
    SCENE_CONTENTS ||--o{ MEMORY_CANDIDATES : extracts
    PROJECTS ||--o{ CONTEXT_PACKAGES : builds
    CONTEXT_PACKAGES ||--o{ AI_TASKS : drives
    AI_TASKS ||--o{ AI_CANDIDATES : returns
    AI_TASKS ||--o{ TOKEN_LOGS : consumes
    AI_TASKS ||--o{ VALIDATION_ISSUES : detects
    PROJECTS ||--o{ SUMMARIES : derives
    PROJECTS ||--o{ STATE_SNAPSHOTS : caches
```

`outlines` 使用邻接表统一表示 Volume/Chapter/Scene；只有 `node_type='scene'` 的节点可以关联 `scene_contents`、Scene Snapshot 和正文 AI 任务。

---

# 3. 核心表 DDL

## 3.1 元数据和项目

```sql
CREATE TABLE app_meta (
  key               TEXT PRIMARY KEY,
  value             TEXT NOT NULL,
  updated_at        TEXT NOT NULL
) STRICT;

CREATE TABLE projects (
  id                TEXT PRIMARY KEY,
  name              TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 200),
  genre             TEXT NOT NULL CHECK(length(trim(genre)) >= 1),
  premise           TEXT NOT NULL DEFAULT '',
  target_words      INTEGER CHECK(target_words IS NULL OR target_words > 0),
  narrative_mode    TEXT NOT NULL DEFAULT 'third_person_limited'
                    CHECK(narrative_mode IN ('first_person','third_person_limited','omniscient')),
  status            TEXT NOT NULL DEFAULT 'active'
                    CHECK(status IN ('draft','active','archived','trashed')),
  settings_json     TEXT NOT NULL DEFAULT '{}'
                    CHECK(json_valid(settings_json)),
  schema_version    INTEGER NOT NULL DEFAULT 1 CHECK(schema_version >= 1),
  version           INTEGER NOT NULL DEFAULT 1 CHECK(version >= 1),
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  deleted_at        TEXT
) STRICT;
```

`settings_json` 保存字数统计、布局、预算、默认模型配置引用、排版模板等非关系型设置；密钥只保存 OS 凭据引用，禁止保存明文。

## 3.2 personas：结构化角色卡

```sql
CREATE TABLE personas (
  id                  TEXT PRIMARY KEY,
  project_id          TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  name                TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 100),
  disambiguation      TEXT NOT NULL DEFAULT '',
  role_type           TEXT NOT NULL
                      CHECK(role_type IN ('protagonist','major_support','antagonist','minor')),
  aliases_json        TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(aliases_json)),
  identity_json       TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(identity_json)),
  motivation_json     TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(motivation_json)),
  goals_json          TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(goals_json)),
  voice_json          TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(voice_json)),
  behavior_rules_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(behavior_rules_json)),
  inner_outer_json    TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(inner_outer_json)),
  secrets_json        TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(secrets_json)),
  canon_status        TEXT NOT NULL DEFAULT 'canonical'
                      CHECK(canon_status IN ('canonical','proposed','inferred','stale')),
  status              TEXT NOT NULL DEFAULT 'active'
                      CHECK(status IN ('active','inactive')),
  lock_state          TEXT NOT NULL DEFAULT 'unlocked'
                      CHECK(lock_state IN ('unlocked','locked')),
  version             INTEGER NOT NULL DEFAULT 1 CHECK(version >= 1),
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL,
  deleted_at          TEXT
) STRICT;

CREATE TABLE persona_versions (
  id                TEXT PRIMARY KEY,
  persona_id        TEXT NOT NULL REFERENCES personas(id) ON DELETE RESTRICT,
  version_no        INTEGER NOT NULL CHECK(version_no >= 1),
  snapshot_json     TEXT NOT NULL CHECK(json_valid(snapshot_json)),
  content_hash      TEXT NOT NULL,
  change_reason     TEXT NOT NULL DEFAULT '',
  source_type       TEXT NOT NULL
                    CHECK(source_type IN ('user','agent','import','memory','restore')),
  source_id         TEXT,
  created_at        TEXT NOT NULL,
  UNIQUE(persona_id, version_no),
  UNIQUE(persona_id, content_hash)
) STRICT;

CREATE TABLE persona_rule_index (
  persona_id        TEXT NOT NULL REFERENCES personas(id) ON DELETE CASCADE,
  rule_id           TEXT NOT NULL,
  category          TEXT NOT NULL
                    CHECK(category IN ('survival','motivation','promise','relationship','surface')),
  priority          INTEGER NOT NULL CHECK(priority BETWEEN 1 AND 100),
  if_tags_text      TEXT NOT NULL DEFAULT '',
  unless_tags_text  TEXT NOT NULL DEFAULT '',
  effective_from_outline_id TEXT REFERENCES outlines(id) ON DELETE RESTRICT,
  effective_to_outline_id   TEXT REFERENCES outlines(id) ON DELETE RESTRICT,
  status            TEXT NOT NULL CHECK(status IN ('active','disabled')),
  PRIMARY KEY(persona_id, rule_id)
) STRICT;
```

`behavior_rules_json` 是权威完整规则；`persona_rule_index` 是可重建投影，用于按标签、优先级和时点检索。写 Persona 时在同一事务更新该投影。

## 3.3 relationships：有向关系时间线

```sql
CREATE TABLE relationships (
  id                  TEXT PRIMARY KEY,
  project_id          TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  from_persona_id     TEXT NOT NULL REFERENCES personas(id) ON DELETE RESTRICT,
  to_persona_id       TEXT NOT NULL REFERENCES personas(id) ON DELETE RESTRICT,
  public_relation     TEXT NOT NULL DEFAULT '',
  private_relation    TEXT NOT NULL DEFAULT '',
  trust               INTEGER CHECK(trust BETWEEN -100 AND 100),
  affection           INTEGER CHECK(affection BETWEEN -100 AND 100),
  fear                INTEGER CHECK(fear BETWEEN -100 AND 100),
  interest_binding    INTEGER CHECK(interest_binding BETWEEN -100 AND 100),
  address_term        TEXT NOT NULL DEFAULT '',
  tone_json           TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(tone_json)),
  effective_from_outline_id TEXT REFERENCES outlines(id) ON DELETE RESTRICT,
  effective_to_outline_id   TEXT REFERENCES outlines(id) ON DELETE RESTRICT,
  cause_event_id      TEXT,
  canon_status        TEXT NOT NULL DEFAULT 'canonical'
                      CHECK(canon_status IN ('canonical','proposed','stale')),
  version             INTEGER NOT NULL DEFAULT 1 CHECK(version >= 1),
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL,
  CHECK(from_persona_id <> to_persona_id)
) STRICT;
```

同一时点同方向只允许一个 canonical 关系版本，后文用部分唯一索引约束。关系改变不更新历史行，而是关闭旧 `effective_to` 并插入新行。

## 3.4 inventories：物品/空间/能力/金手指

```sql
CREATE TABLE inventories (
  id                  TEXT PRIMARY KEY,
  project_id          TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  kind                TEXT NOT NULL
                      CHECK(kind IN ('item','container','ability','currency')),
  name                TEXT NOT NULL CHECK(length(trim(name)) >= 1),
  unit                TEXT,
  quantity_mode       TEXT NOT NULL DEFAULT 'exact'
                      CHECK(quantity_mode IN ('exact','estimated','unknown')),
  quantity_scale      INTEGER NOT NULL DEFAULT 0 CHECK(quantity_scale BETWEEN 0 AND 9),
  owner_persona_id    TEXT REFERENCES personas(id) ON DELETE RESTRICT,
  container_id        TEXT REFERENCES inventories(id) ON DELETE RESTRICT,
  location_id         TEXT,
  attributes_json     TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(attributes_json)),
  capacity_json       TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(capacity_json)),
  ability_json        TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(ability_json)),
  update_rules_json   TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(update_rules_json)),
  canon_status        TEXT NOT NULL DEFAULT 'canonical'
                      CHECK(canon_status IN ('canonical','proposed','stale')),
  status              TEXT NOT NULL DEFAULT 'active'
                      CHECK(status IN ('active','inactive')),
  version             INTEGER NOT NULL DEFAULT 1 CHECK(version >= 1),
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL,
  deleted_at          TEXT,
  CHECK(container_id IS NULL OR container_id <> id)
) STRICT;

CREATE TABLE inventory_ledger (
  id                    TEXT PRIMARY KEY,
  project_id            TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  inventory_id          TEXT NOT NULL REFERENCES inventories(id) ON DELETE RESTRICT,
  delta_value           INTEGER NOT NULL CHECK(delta_value <> 0),
  quantity_scale        INTEGER NOT NULL CHECK(quantity_scale BETWEEN 0 AND 9),
  unit                  TEXT NOT NULL,
  event_type            TEXT NOT NULL
                        CHECK(event_type IN ('acquire','consume','transfer','use','upgrade','calibrate')),
  reason                TEXT NOT NULL CHECK(length(trim(reason)) >= 1),
  from_persona_id       TEXT REFERENCES personas(id) ON DELETE RESTRICT,
  to_persona_id         TEXT REFERENCES personas(id) ON DELETE RESTRICT,
  effective_outline_id  TEXT NOT NULL REFERENCES outlines(id) ON DELETE RESTRICT,
  source_scene_content_id TEXT REFERENCES scene_contents(id) ON DELETE RESTRICT,
  evidence_quote        TEXT NOT NULL DEFAULT '',
  evidence_hash         TEXT,
  status                TEXT NOT NULL DEFAULT 'proposed'
                        CHECK(status IN ('proposed','confirmed','rejected','invalidated')),
  created_at            TEXT NOT NULL,
  confirmed_at          TEXT,
  invalidated_at        TEXT,
  UNIQUE(source_scene_content_id, evidence_hash, inventory_id, delta_value)
) STRICT;
```

余额不单独作为权威字段。`balance = SUM(delta_value)`，只汇总目标 Scene 之前的 `confirmed` 流水；`quantity_scale` 必须与资产一致，单位在写入前归一。

## 3.5 outlines：卷/章/Scene 树

```sql
CREATE TABLE outlines (
  id                  TEXT PRIMARY KEY,
  project_id          TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  parent_id           TEXT REFERENCES outlines(id) ON DELETE RESTRICT,
  node_type           TEXT NOT NULL CHECK(node_type IN ('volume','chapter','scene')),
  sort_order          INTEGER NOT NULL CHECK(sort_order >= 0),
  title               TEXT NOT NULL DEFAULT '',
  status              TEXT NOT NULL DEFAULT 'planned'
                      CHECK(status IN ('planned','outline_review','ready','working','accepted','locked','deleted')),
  lock_state          TEXT NOT NULL DEFAULT 'unlocked'
                      CHECK(lock_state IN ('unlocked','locked')),
  pov_persona_id      TEXT REFERENCES personas(id) ON DELETE RESTRICT,
  story_time          TEXT,
  location_id         TEXT,
  target_words        INTEGER CHECK(target_words IS NULL OR target_words > 0),
  current_version_id  TEXT REFERENCES outline_versions(id) ON DELETE RESTRICT,
  current_content_id  TEXT REFERENCES scene_contents(id) ON DELETE RESTRICT,
  version             INTEGER NOT NULL DEFAULT 1 CHECK(version >= 1),
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL,
  deleted_at          TEXT,
  UNIQUE(project_id, parent_id, sort_order)
) STRICT;

CREATE TABLE outline_versions (
  id                TEXT PRIMARY KEY,
  outline_id        TEXT NOT NULL REFERENCES outlines(id) ON DELETE RESTRICT,
  version_no        INTEGER NOT NULL CHECK(version_no >= 1),
  content_json      TEXT NOT NULL CHECK(json_valid(content_json)),
  content_hash      TEXT NOT NULL,
  source_type       TEXT NOT NULL CHECK(source_type IN ('user','agent','import','restore')),
  source_task_id    TEXT,
  is_confirmed      INTEGER NOT NULL DEFAULT 0 CHECK(is_confirmed IN (0,1)),
  is_locked         INTEGER NOT NULL DEFAULT 0 CHECK(is_locked IN (0,1)),
  created_at        TEXT NOT NULL,
  UNIQUE(outline_id, version_no),
  UNIQUE(outline_id, content_hash)
) STRICT;
```

应用层校验树层级：Project → Volume → Chapter → Scene；数据库触发器不承担复杂父类型判断。`current_version_id/current_content_id` 在所有目标表创建后通过迁移重建或由应用层校验引用，避免循环 DDL 依赖。

## 3.6 scene_contents：正文与 Snapshot

```sql
CREATE TABLE scene_contents (
  id                  TEXT PRIMARY KEY,
  project_id          TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  scene_outline_id    TEXT NOT NULL REFERENCES outlines(id) ON DELETE RESTRICT,
  version_no          INTEGER NOT NULL CHECK(version_no >= 1),
  parent_content_id   TEXT REFERENCES scene_contents(id) ON DELETE RESTRICT,
  plain_text          TEXT NOT NULL,
  editor_json         TEXT NOT NULL CHECK(json_valid(editor_json)),
  content_hash        TEXT NOT NULL,
  reason              TEXT NOT NULL
                      CHECK(reason IN ('auto_save','manual','ai_accept','refine','format','lock','unlock','restore')),
  source_task_id      TEXT,
  source_candidate_id TEXT,
  is_named            INTEGER NOT NULL DEFAULT 0 CHECK(is_named IN (0,1)),
  is_current          INTEGER NOT NULL DEFAULT 0 CHECK(is_current IN (0,1)),
  is_accepted         INTEGER NOT NULL DEFAULT 0 CHECK(is_accepted IN (0,1)),
  is_locked           INTEGER NOT NULL DEFAULT 0 CHECK(is_locked IN (0,1)),
  word_count          INTEGER NOT NULL DEFAULT 0 CHECK(word_count >= 0),
  created_at          TEXT NOT NULL,
  UNIQUE(scene_outline_id, version_no),
  UNIQUE(scene_outline_id, content_hash)
) STRICT;
```

每个 Scene 只允许一行 `is_current=1`，由部分唯一索引保证。恢复历史版本时复制为新行并成为 current，不把指针直接退回旧行。

## 3.7 token_logs：Token 与成本

```sql
CREATE TABLE token_logs (
  id                    TEXT PRIMARY KEY,
  project_id            TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  task_id               TEXT NOT NULL REFERENCES ai_tasks(id) ON DELETE RESTRICT,
  provider              TEXT NOT NULL,
  model                 TEXT NOT NULL,
  task_type             TEXT NOT NULL,
  prompt_template_version TEXT NOT NULL,
  context_fingerprint   TEXT,
  input_tokens          INTEGER NOT NULL DEFAULT 0 CHECK(input_tokens >= 0),
  output_tokens         INTEGER NOT NULL DEFAULT 0 CHECK(output_tokens >= 0),
  cached_input_tokens   INTEGER NOT NULL DEFAULT 0 CHECK(cached_input_tokens >= 0),
  reasoning_tokens      INTEGER NOT NULL DEFAULT 0 CHECK(reasoning_tokens >= 0),
  estimated_cost_minor  INTEGER CHECK(estimated_cost_minor IS NULL OR estimated_cost_minor >= 0),
  actual_cost_minor     INTEGER CHECK(actual_cost_minor IS NULL OR actual_cost_minor >= 0),
  currency              TEXT NOT NULL DEFAULT 'CNY',
  usage_source          TEXT NOT NULL CHECK(usage_source IN ('provider','tokenizer_estimate','unknown')),
  retry_index           INTEGER NOT NULL DEFAULT 0 CHECK(retry_index >= 0),
  accepted_chars        INTEGER NOT NULL DEFAULT 0 CHECK(accepted_chars >= 0),
  created_at            TEXT NOT NULL,
  UNIQUE(task_id, retry_index)
) STRICT;
```

一次自动重试写一条 token log，以便成本不被合并隐藏。最终任务汇总通过视图计算。

---

# 4. AI、上下文、记忆与审计表

## 4.1 Context/Task/Candidate

```sql
CREATE TABLE context_packages (
  id                    TEXT PRIMARY KEY,
  project_id            TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  scene_outline_id      TEXT REFERENCES outlines(id) ON DELETE RESTRICT,
  task_type             TEXT NOT NULL,
  base_scene_content_id TEXT REFERENCES scene_contents(id) ON DELETE RESTRICT,
  outline_version_id    TEXT REFERENCES outline_versions(id) ON DELETE RESTRICT,
  model_profile_id      TEXT NOT NULL,
  layers_manifest_json  TEXT NOT NULL CHECK(json_valid(layers_manifest_json)),
  excluded_sources_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(excluded_sources_json)),
  budget_json           TEXT NOT NULL CHECK(json_valid(budget_json)),
  estimated_input_tokens INTEGER NOT NULL CHECK(estimated_input_tokens >= 0),
  estimated_cost_minor  INTEGER CHECK(estimated_cost_minor IS NULL OR estimated_cost_minor >= 0),
  context_fingerprint   TEXT NOT NULL,
  status                TEXT NOT NULL CHECK(status IN ('ready','used','stale','expired')),
  created_at            TEXT NOT NULL,
  expires_at            TEXT NOT NULL,
  used_at               TEXT
) STRICT;

CREATE TABLE ai_tasks (
  id                    TEXT PRIMARY KEY,
  project_id            TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  scene_outline_id      TEXT REFERENCES outlines(id) ON DELETE RESTRICT,
  task_type             TEXT NOT NULL,
  status                TEXT NOT NULL CHECK(status IN (
                          'created','context_building','context_ready','pre_validating','blocked',
                          'queued','running','parsing','repairing','post_validating','completed',
                          'cancel_requested','cancelled','retry_wait','failed','accepted','rejected','stale'
                        )),
  base_scene_content_id TEXT REFERENCES scene_contents(id) ON DELETE RESTRICT,
  outline_version_id    TEXT REFERENCES outline_versions(id) ON DELETE RESTRICT,
  context_package_id    TEXT REFERENCES context_packages(id) ON DELETE RESTRICT,
  provider              TEXT,
  model                 TEXT,
  prompt_template_version TEXT,
  output_schema_version TEXT,
  idempotency_key       TEXT NOT NULL UNIQUE,
  provider_request_id   TEXT,
  retry_count           INTEGER NOT NULL DEFAULT 0 CHECK(retry_count >= 0),
  first_token_ms        INTEGER CHECK(first_token_ms IS NULL OR first_token_ms >= 0),
  total_latency_ms      INTEGER CHECK(total_latency_ms IS NULL OR total_latency_ms >= 0),
  error_code            TEXT,
  created_at            TEXT NOT NULL,
  started_at            TEXT,
  completed_at          TEXT
) STRICT;

CREATE TABLE ai_candidates (
  id                    TEXT PRIMARY KEY,
  task_id               TEXT NOT NULL REFERENCES ai_tasks(id) ON DELETE RESTRICT,
  project_id            TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  scene_outline_id      TEXT REFERENCES outlines(id) ON DELETE RESTRICT,
  candidate_index       INTEGER NOT NULL DEFAULT 0 CHECK(candidate_index >= 0),
  output_json           TEXT NOT NULL CHECK(json_valid(output_json)),
  draft_text            TEXT,
  base_content_hash     TEXT,
  content_hash          TEXT NOT NULL,
  is_truncated          INTEGER NOT NULL DEFAULT 0 CHECK(is_truncated IN (0,1)),
  resolution            TEXT NOT NULL DEFAULT 'pending'
                        CHECK(resolution IN ('pending','partial','accepted','rejected','stale')),
  accepted_scene_content_id TEXT REFERENCES scene_contents(id) ON DELETE RESTRICT,
  created_at            TEXT NOT NULL,
  resolved_at           TEXT,
  UNIQUE(task_id, candidate_index)
) STRICT;
```

## 4.2 记忆与校验

```sql
CREATE TABLE memory_candidates (
  id                    TEXT PRIMARY KEY,
  project_id            TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  scene_outline_id      TEXT NOT NULL REFERENCES outlines(id) ON DELETE RESTRICT,
  source_scene_content_id TEXT NOT NULL REFERENCES scene_contents(id) ON DELETE RESTRICT,
  candidate_type        TEXT NOT NULL CHECK(candidate_type IN (
                          'new_fact','state_change','relationship_change',
                          'inventory_delta','secret_reveal','ability_change','foreshadow'
                        )),
  payload_json          TEXT NOT NULL CHECK(json_valid(payload_json)),
  evidence_quote        TEXT NOT NULL,
  evidence_hash         TEXT NOT NULL,
  risk                  TEXT NOT NULL CHECK(risk IN ('low','medium','high')),
  resolution            TEXT NOT NULL DEFAULT 'pending'
                        CHECK(resolution IN ('pending','confirmed','merged','rejected','stale')),
  created_at            TEXT NOT NULL,
  resolved_at           TEXT,
  UNIQUE(source_scene_content_id, candidate_type, evidence_hash)
) STRICT;

CREATE TABLE facts (
  id                    TEXT PRIMARY KEY,
  project_id            TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  subject_id            TEXT NOT NULL,
  predicate             TEXT NOT NULL,
  object_type           TEXT NOT NULL,
  object_value_json     TEXT NOT NULL CHECK(json_valid(object_value_json)),
  valid_from_outline_id TEXT NOT NULL REFERENCES outlines(id) ON DELETE RESTRICT,
  valid_to_outline_id   TEXT REFERENCES outlines(id) ON DELETE RESTRICT,
  canon_status          TEXT NOT NULL CHECK(canon_status IN ('confirmed_fact','inferred','stale')),
  confidence            REAL NOT NULL CHECK(confidence BETWEEN 0.0 AND 1.0),
  source_type           TEXT NOT NULL,
  source_id             TEXT NOT NULL,
  source_version        INTEGER,
  evidence_quote        TEXT NOT NULL,
  evidence_start        INTEGER,
  evidence_end          INTEGER,
  fingerprint           TEXT NOT NULL,
  created_at            TEXT NOT NULL,
  UNIQUE(project_id, fingerprint)
) STRICT;

CREATE TABLE validation_issues (
  id                    TEXT PRIMARY KEY,
  project_id            TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  scene_outline_id      TEXT REFERENCES outlines(id) ON DELETE RESTRICT,
  task_id               TEXT REFERENCES ai_tasks(id) ON DELETE RESTRICT,
  scene_content_id      TEXT REFERENCES scene_contents(id) ON DELETE RESTRICT,
  source_fingerprint    TEXT NOT NULL,
  issue_type            TEXT NOT NULL,
  severity              TEXT NOT NULL CHECK(severity IN ('blocking','warning','suggestion')),
  message               TEXT NOT NULL,
  field_path            TEXT,
  text_range_json       TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(text_range_json)),
  evidence_a_json       TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(evidence_a_json)),
  evidence_b_json       TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(evidence_b_json)),
  confidence            REAL CHECK(confidence IS NULL OR confidence BETWEEN 0.0 AND 1.0),
  issue_fingerprint     TEXT NOT NULL,
  resolution            TEXT NOT NULL DEFAULT 'open'
                        CHECK(resolution IN ('open','fixed','ignored_once','exception','forced','stale')),
  resolution_reason     TEXT,
  created_at            TEXT NOT NULL,
  resolved_at           TEXT,
  UNIQUE(project_id, issue_fingerprint, source_fingerprint)
) STRICT;
```

## 4.3 摘要、Snapshot、规则与 Job

```sql
CREATE TABLE summaries (
  id                    TEXT PRIMARY KEY,
  project_id            TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  scope_type            TEXT NOT NULL CHECK(scope_type IN ('scene','chapter','volume')),
  scope_outline_id      TEXT NOT NULL REFERENCES outlines(id) ON DELETE RESTRICT,
  summary_text          TEXT NOT NULL,
  key_state_json        TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(key_state_json)),
  source_versions_json  TEXT NOT NULL CHECK(json_valid(source_versions_json)),
  content_hash          TEXT NOT NULL,
  status                TEXT NOT NULL DEFAULT 'current'
                        CHECK(status IN ('current','stale','rebuilding','failed')),
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL
) STRICT;

CREATE TABLE state_snapshots (
  id                    TEXT PRIMARY KEY,
  project_id            TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  scene_outline_id      TEXT NOT NULL REFERENCES outlines(id) ON DELETE RESTRICT,
  snapshot_json         TEXT NOT NULL CHECK(json_valid(snapshot_json)),
  source_fingerprint    TEXT NOT NULL,
  status                TEXT NOT NULL DEFAULT 'current'
                        CHECK(status IN ('current','stale','rebuilding','failed')),
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL,
  UNIQUE(project_id, scene_outline_id, source_fingerprint)
) STRICT;

CREATE TABLE style_rules (
  id                    TEXT PRIMARY KEY,
  project_id            TEXT REFERENCES projects(id) ON DELETE CASCADE,
  category              TEXT NOT NULL,
  positive_pattern      TEXT NOT NULL,
  flags                 TEXT NOT NULL DEFAULT 'gu',
  negative_patterns_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(negative_patterns_json)),
  scope                 TEXT NOT NULL CHECK(scope IN ('prose','dialogue','all')),
  threshold_json        TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(threshold_json)),
  action                TEXT NOT NULL CHECK(action IN ('detect','deterministic_patch','semantic_suggestion')),
  priority              INTEGER NOT NULL DEFAULT 50,
  status                TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','disabled')),
  version               INTEGER NOT NULL DEFAULT 1,
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL
) STRICT;

CREATE TABLE style_whitelist (
  id                    TEXT PRIMARY KEY,
  project_id            TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  scope_type            TEXT NOT NULL CHECK(scope_type IN ('project','persona','scene')),
  scope_id              TEXT,
  match_type            TEXT NOT NULL CHECK(match_type IN ('exact','regex')),
  pattern               TEXT NOT NULL,
  reason                TEXT NOT NULL DEFAULT '',
  created_at            TEXT NOT NULL
) STRICT;

CREATE TABLE background_jobs (
  id                    TEXT PRIMARY KEY,
  project_id            TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  job_type              TEXT NOT NULL CHECK(job_type IN (
                          'memory_extract','summary_rebuild','snapshot_rebuild',
                          'fts_reindex','validation','export','backup'
                        )),
  payload_json          TEXT NOT NULL CHECK(json_valid(payload_json)),
  idempotency_key       TEXT NOT NULL UNIQUE,
  status                TEXT NOT NULL DEFAULT 'queued'
                        CHECK(status IN ('queued','running','retry_wait','completed','failed','cancelled')),
  attempts              INTEGER NOT NULL DEFAULT 0 CHECK(attempts >= 0),
  max_attempts          INTEGER NOT NULL DEFAULT 3 CHECK(max_attempts >= 1),
  run_after             TEXT NOT NULL,
  lease_owner           TEXT,
  lease_until           TEXT,
  error_code            TEXT,
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL
) STRICT;

CREATE TABLE audit_events (
  id                    TEXT PRIMARY KEY,
  project_id            TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  actor_type            TEXT NOT NULL CHECK(actor_type IN ('local_user','system')),
  action                TEXT NOT NULL,
  entity_type           TEXT NOT NULL,
  entity_id             TEXT NOT NULL,
  before_version        INTEGER,
  after_version         INTEGER,
  reason                TEXT NOT NULL DEFAULT '',
  trace_id              TEXT,
  metadata_json         TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metadata_json)),
  created_at            TEXT NOT NULL
) STRICT;

CREATE TABLE idempotency_records (
  key                   TEXT PRIMARY KEY,
  project_id            TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  command_type          TEXT NOT NULL,
  request_hash          TEXT NOT NULL,
  response_json         TEXT NOT NULL CHECK(json_valid(response_json)),
  status_code           INTEGER NOT NULL,
  created_at            TEXT NOT NULL,
  expires_at            TEXT NOT NULL
) STRICT;
```

## 4.4 AI Task 事件

```sql
CREATE TABLE ai_task_events (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id               TEXT NOT NULL REFERENCES ai_tasks(id) ON DELETE RESTRICT,
  seq                   INTEGER NOT NULL CHECK(seq >= 0),
  event_type            TEXT NOT NULL,
  payload_json          TEXT NOT NULL CHECK(json_valid(payload_json)),
  created_at            TEXT NOT NULL,
  UNIQUE(task_id, seq)
) STRICT;
```

`candidate.delta` 可根据隐私设置只写临时文件/内存，任务终态后清理；status、usage、completed/error 事件保留用于恢复和审计。

---

# 5. JSON Schema

## 5.1 Persona Schema

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "novel-copilot://schema/persona-v1",
  "type": "object",
  "additionalProperties": false,
  "required": ["motivation", "goals", "voice", "behavior_rules", "inner_outer_states", "secrets"],
  "properties": {
    "motivation": {
      "type": "object",
      "additionalProperties": false,
      "required": ["core_desire", "core_fear", "moral_floors"],
      "properties": {
        "core_desire": {"type": "string", "minLength": 1},
        "core_fear": {"type": "string", "minLength": 1},
        "moral_floors": {"type": "array", "items": {"type": "string"}},
        "sacrificable": {"type": "array", "items": {"type": "string"}},
        "non_sacrificable": {"type": "array", "items": {"type": "string"}}
      }
    },
    "goals": {
      "type": "object",
      "required": ["short_term", "long_term"],
      "properties": {
        "short_term": {"type": "array", "items": {"type": "string"}},
        "long_term": {"type": "array", "items": {"type": "string"}}
      }
    },
    "voice": {
      "type": "object",
      "properties": {
        "register": {"type": "string"},
        "catchphrases": {"type": "array", "items": {"type": "string"}},
        "forbidden_phrases": {"type": "array", "items": {"type": "string"}}
      }
    },
    "behavior_rules": {
      "type": "array",
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["rule_id", "category", "if", "then", "priority", "status"],
        "properties": {
          "rule_id": {"type": "string"},
          "category": {"enum": ["survival","motivation","promise","relationship","surface"]},
          "if": {
            "type": "object",
            "required": ["description", "tags"],
            "properties": {
              "description": {"type": "string"},
              "tags": {"type": "array", "items": {"type": "string"}, "uniqueItems": true}
            }
          },
          "then": {
            "type": "object",
            "required": ["description", "behavior_tags"],
            "properties": {
              "description": {"type": "string"},
              "behavior_tags": {"type": "array", "items": {"type": "string"}}
            }
          },
          "unless": {
            "type": ["object", "null"],
            "properties": {
              "description": {"type": "string"},
              "tags": {"type": "array", "items": {"type": "string"}}
            }
          },
          "priority": {"type": "integer", "minimum": 1, "maximum": 100},
          "status": {"enum": ["active", "disabled"]}
        }
      }
    },
    "inner_outer_states": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["true_cognition", "true_emotion", "outward_attitude", "outward_behavior", "pov_policy"],
        "properties": {
          "target_persona_id": {"type": ["string", "null"]},
          "true_cognition": {"type": "string"},
          "true_emotion": {"type": "string"},
          "outward_attitude": {"type": "string"},
          "outward_behavior": {"type": "string"},
          "hidden_reason": {"type": "string"},
          "leak_signals": {"type": "array", "items": {"type": "string"}},
          "knower_ids": {"type": "array", "items": {"type": "string"}},
          "pov_policy": {"enum": ["pov_only", "omniscient_allowed", "behavior_only"]}
        }
      }
    },
    "secrets": {"type": "array", "items": {"type": "object"}}
  }
}
```

## 5.2 Inventory Schema

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "novel-copilot://schema/inventory-v1",
  "type": "object",
  "additionalProperties": false,
  "required": ["kind", "quantity_mode", "attributes", "capacity", "ability", "update_rules"],
  "properties": {
    "kind": {"enum": ["item", "container", "ability", "currency"]},
    "quantity_mode": {"enum": ["exact", "estimated", "unknown"]},
    "attributes": {"type": "object"},
    "capacity": {
      "type": "object",
      "properties": {
        "volume_total": {"type": ["number", "null"], "minimum": 0},
        "weight_total": {"type": ["number", "null"], "minimum": 0},
        "slot_total": {"type": ["integer", "null"], "minimum": 0},
        "restrictions": {"type": "array", "items": {"type": "string"}}
      }
    },
    "ability": {
      "type": "object",
      "properties": {
        "level": {"type": ["integer", "null"], "minimum": 0},
        "unlocked_effects": {"type": "array", "items": {"type": "string"}},
        "use_conditions": {"type": "array", "items": {"type": "string"}},
        "cooldown_until": {"type": ["string", "null"]},
        "costs": {"type": "array", "items": {"type": "object"}},
        "upgrade_conditions": {"type": "array", "items": {"type": "string"}}
      }
    },
    "update_rules": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["rule_id", "event_type", "preconditions", "effects"],
        "properties": {
          "rule_id": {"type": "string"},
          "event_type": {"enum": ["acquire", "consume", "transfer", "use", "upgrade", "calibrate"]},
          "preconditions": {"type": "array", "items": {"type": "object"}},
          "effects": {"type": "array", "items": {"type": "object"}},
          "hardness": {"enum": ["hard", "soft"]}
        }
      }
    }
  }
}
```

## 5.3 Scene Outline Schema

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "novel-copilot://schema/scene-outline-v1",
  "type": "object",
  "additionalProperties": false,
  "required": ["goal", "participants", "called_inventory_ids", "entry_state", "conflict", "beats", "trope", "emotion", "exit_state", "target_words"],
  "properties": {
    "goal": {"type": "string", "minLength": 1},
    "participants": {"type": "array", "items": {"type": "string"}, "minItems": 1, "uniqueItems": true},
    "called_inventory_ids": {"type": "array", "items": {"type": "string"}, "uniqueItems": true},
    "entry_state": {"type": "object"},
    "conflict": {
      "type": "object",
      "required": ["protagonist_goal", "opposition_goal", "obstacle", "cost"],
      "properties": {
        "protagonist_goal": {"type": "string"},
        "opposition_goal": {"type": "string"},
        "obstacle": {"type": "string"},
        "cost": {"type": "string"}
      }
    },
    "beats": {"type": "array", "items": {"type": "string"}, "minItems": 2, "maxItems": 7},
    "must_reveal": {"type": "array", "items": {"type": "string"}},
    "must_not_reveal": {"type": "array", "items": {"type": "string"}},
    "trope": {
      "type": "object",
      "required": ["type", "intensity", "setup", "pressure", "trigger", "payoff", "aftermath"],
      "properties": {
        "type": {"enum": ["face_slap","contrast_aggro","stockpile_satisfaction","counterkill","identity_reveal","breakthrough","custom"]},
        "intensity": {"type": "integer", "minimum": 1, "maximum": 100},
        "setup": {"type": "string"},
        "pressure": {"type": "string"},
        "trigger": {"type": "string"},
        "payoff": {"type": "string"},
        "aftermath": {"type": "string"}
      }
    },
    "emotion": {
      "type": "object",
      "required": ["start", "peak", "end"],
      "properties": {
        "start": {"type": "integer", "minimum": 1, "maximum": 100},
        "peak": {"type": "integer", "minimum": 1, "maximum": 100},
        "end": {"type": "integer", "minimum": 1, "maximum": 100}
      }
    },
    "exit_state": {"type": "object"},
    "target_words": {"type": "integer", "minimum": 100, "maximum": 10000}
  }
}
```

## 5.4 TipTap Scene Document Schema 示例

```json
{
  "type": "doc",
  "content": [
    {
      "type": "scene",
      "attrs": {
        "sceneId": "outline_scene_01",
        "textVersionId": "content_08",
        "outlineVersionId": "outline_v04",
        "status": "working"
      },
      "content": [
        {"type": "paragraph", "content": [{"type": "text", "text": "冷库门口的灯坏了一半。"}]}
      ]
    }
  ]
}
```

---

# 6. 索引设计

## 6.1 唯一性与当前版本

```sql
CREATE UNIQUE INDEX uq_scene_current_content
  ON scene_contents(scene_outline_id)
  WHERE is_current = 1;

CREATE UNIQUE INDEX uq_outline_confirmed_version
  ON outline_versions(outline_id)
  WHERE is_confirmed = 1;

CREATE UNIQUE INDEX uq_current_summary
  ON summaries(project_id, scope_type, scope_outline_id)
  WHERE status = 'current';

CREATE UNIQUE INDEX uq_current_snapshot
  ON state_snapshots(project_id, scene_outline_id)
  WHERE status = 'current';

CREATE UNIQUE INDEX uq_volume_sort
  ON outlines(project_id, sort_order)
  WHERE parent_id IS NULL AND node_type = 'volume' AND deleted_at IS NULL;
```

确认新 outline 版本时必须先在同一事务把旧版本 `is_confirmed=0`。正文 current 同理。

## 6.2 查询索引

```sql
CREATE INDEX idx_personas_project_name_status
  ON personas(project_id, name, status);
CREATE INDEX idx_persona_rules_tags_priority
  ON persona_rule_index(persona_id, status, category, priority DESC);
CREATE INDEX idx_relationship_pair_time
  ON relationships(project_id, from_persona_id, to_persona_id, effective_from_outline_id);
CREATE INDEX idx_inventory_project_kind_status
  ON inventories(project_id, kind, status);
CREATE INDEX idx_ledger_asset_scene_status
  ON inventory_ledger(inventory_id, effective_outline_id, status);
CREATE INDEX idx_outline_tree
  ON outlines(project_id, parent_id, sort_order);
CREATE INDEX idx_outline_type_status
  ON outlines(project_id, node_type, status);
CREATE INDEX idx_scene_content_history
  ON scene_contents(scene_outline_id, version_no DESC);
CREATE INDEX idx_task_project_status_created
  ON ai_tasks(project_id, status, created_at DESC);
CREATE INDEX idx_candidate_task_resolution
  ON ai_candidates(task_id, resolution);
CREATE INDEX idx_token_project_created
  ON token_logs(project_id, created_at DESC);
CREATE INDEX idx_token_task
  ON token_logs(task_id, retry_index);
CREATE INDEX idx_fact_subject_time
  ON facts(project_id, subject_id, valid_from_outline_id, canon_status);
CREATE INDEX idx_issue_scene_status
  ON validation_issues(scene_outline_id, resolution, severity);
CREATE INDEX idx_job_ready
  ON background_jobs(status, run_after, lease_until);
CREATE INDEX idx_audit_entity
  ON audit_events(project_id, entity_type, entity_id, created_at DESC);
```

## 6.3 FTS5

```sql
CREATE VIRTUAL TABLE manuscript_fts USING fts5(
  scene_content_id UNINDEXED,
  project_id UNINDEXED,
  scene_outline_id UNINDEXED,
  plain_text,
  tokenize = 'unicode61'
);
```

只索引 current 且 accepted/locked 的正文。中文分词在技术验证阶段选择：默认 Unicode tokenizer、预切词辅助列或受支持的中文 tokenizer。FTS 是派生索引，必须提供全量重建。

---

# 7. 关键查询与优化

## 7.1 加载大纲树

```sql
SELECT id, parent_id, node_type, sort_order, title, status, lock_state,
       pov_persona_id, target_words, current_version_id, current_content_id, version
FROM outlines
WHERE project_id = ? AND deleted_at IS NULL
ORDER BY
  CASE node_type WHEN 'volume' THEN 1 WHEN 'chapter' THEN 2 ELSE 3 END,
  parent_id,
  sort_order;
```

项目打开不联表加载全部正文；Scene 正文按当前视口懒加载。

## 7.2 某时点库存余额

应用层先取得目标 Scene 的全局 story order key，再查询不晚于该点的 confirmed 流水。若 `effective_outline_id` 不能直接比较，必须维护可重建的 `story_order_key` 投影；禁止按 ULID 或标题比较故事顺序。

```sql
SELECT COALESCE(SUM(l.delta_value), 0) AS balance_value, i.quantity_scale, i.unit
FROM inventories i
LEFT JOIN inventory_ledger l
  ON l.inventory_id = i.id
 AND l.status = 'confirmed'
 AND l.effective_outline_id IN (SELECT scene_id FROM temp_visible_scenes)
WHERE i.project_id = ? AND i.id = ?
GROUP BY i.id, i.quantity_scale, i.unit;
```

大项目 Snapshot 构建时先生成目标 Scene 可见集合临时表或使用 story-order 投影，避免每项递归树查询。

## 7.3 当前 Scene 工作区

分四次有界查询或一个 Repository 聚合：

1. Scene outline + current outline version；
2. current scene content；
3. 当前参与 Persona、关系和相关 Inventory Snapshot；
4. open issues + active tasks（各限制 50）。

禁止联接正文历史、全部任务和完整 Story Bible 形成笛卡尔结果。

## 7.4 Token 成本统计视图

```sql
CREATE VIEW v_task_token_cost AS
SELECT
  t.project_id,
  t.id AS task_id,
  t.task_type,
  t.provider,
  t.model,
  SUM(l.input_tokens) AS input_tokens,
  SUM(l.output_tokens) AS output_tokens,
  SUM(COALESCE(l.actual_cost_minor, l.estimated_cost_minor, 0)) AS cost_minor,
  MAX(l.currency) AS currency,
  SUM(l.accepted_chars) AS accepted_chars
FROM ai_tasks t
JOIN token_logs l ON l.task_id = t.id
GROUP BY t.project_id, t.id, t.task_type, t.provider, t.model;
```

不同 currency 不得直接相加；项目汇总按 currency 分组或使用用户提供的汇率快照。

## 7.5 Query Plan 门禁

以下查询必须在 300 万字 fixture 上执行 `EXPLAIN QUERY PLAN`，不得出现无条件全表扫描：工作区 bootstrap、角色检索、Scene history、active tasks、open issues、inventory balance、事实时点检索和全文搜索。

---

# 8. 事务设计

## 8.1 接受 AI 候选

```text
BEGIN IMMEDIATE
  SELECT candidate/task/base content
  assert candidate.pending and base is current
  INSERT scene_contents(new version, current=0)
  UPDATE old current SET is_current=0
  UPDATE new SET is_current=1
  UPDATE outlines SET current_content_id=?, version=version+1 WHERE version=?
  UPDATE candidate SET resolution='accepted', accepted_scene_content_id=?
  UPDATE sibling candidates SET resolution='stale' WHERE same base and pending
  INSERT audit_event
COMMIT
```

任何断言失败全部回滚。重复请求通过 idempotency record 返回原内容 ID。

## 8.2 确认记忆候选

同一事务：更新候选 resolution → 写 facts/persona version/relationship/inventory ledger → 将相关 Snapshot/Summary 标 stale → 写 rebuild jobs → audit。高风险批量中任一项校验失败则整个批次回滚。

## 8.3 恢复正文

不修改旧行。复制目标历史正文为新的 `scene_contents` 版本，切换 current；将来源于被替换版本的 facts/ledger/memory/summaries 标 stale/invalidated，创建重建 Job。

## 8.4 锁定 Scene

同一事务锁定 current content 和 outline Scene，校验无 open blocking issue，创建幂等 `memory_extract` Job。实际抽取在事务外执行。

---

# 9. 数据生命周期

| 数据 | 保留策略 |
|---|---|
| Canonical/Manuscript | 用户主动删除项目前永久保留；进入回收区默认 30 天 |
| 命名版本 | 永久保留或由用户显式归档 |
| 自动保存版本 | 可按时间窗口合并；不得删除当前/accepted/locked/被引用版本 |
| AI Candidate | 默认保留元数据；正文可按隐私/空间策略清理 rejected/stale |
| Token Log/Audit | 默认 30 天调用细节，聚合成本长期保留；策略可配置 |
| Context Package | TTL 后 expired；manifest/hash 可保留，正文按日志设置 |
| FTS/Snapshot/Cache | 可随时重建/删除 |
| API Key | OS 凭据库，项目删除不自动删除共享 Provider 凭据 |

清理任务必须先做引用检查，且不得在用户编辑或备份进行时运行 VACUUM。

---

# 10. 迁移、备份与恢复

## 10.1 迁移版本

```text
migrations/
├── 0001_initial.sql
├── 0002_fts.sql
├── 0003_persona_rule_index.sql
└── ...
```

`app_meta.schema_version` 与迁移记录一致。每次迁移前使用 SQLite Online Backup 或安全 checkpoint 后备份；迁移在单事务执行，FTS/大索引可在事务后按 Job 重建。

## 10.2 启动

```text
open database → set pragmas → quick_check → compare schema version
→ backup → apply migrations → validate critical indexes
→ recover expired job leases → start background workers
```

完整性检查失败进入只读恢复模式，不强制迁移。

## 10.3 项目包

逻辑导出而非直接暴露 app.db。Manifest 包含产品版本、Schema 版本、项目 ID、文件清单、编码和 SHA-256；不含 token 凭据、secret_ref、OS 路径或 Prompt 正文日志。导入先进入临时库，全部校验成功后再事务合并。

---

# 11. 安全与隐私

- 每个 Repository 查询必须显式传 `project_id`。
- 自定义 Endpoint 只存 origin；查询参数剥离。
- API Key 字段不得出现在任何数据库 migration。
- 正文日志关闭时，`context_packages.layers_manifest_json` 只保存 source/version/hash/token，不保存 content。
- FTS 数据与正文同属敏感本地数据；备份/崩溃报告不得默认上传。
- 项目包导入限制文件数、解压大小、压缩比和路径穿越。
- 删除项目时先软删除；物理清理前创建可恢复备份并清除 FTS/缓存派生项。

---

# 12. 数据验收清单

- [ ] 六张指定核心表均存在并通过 migration：`projects/personas/inventories/outlines/scene_contents/token_logs`。
- [ ] Persona 的 IF-THEN、关系口吻、表里状态通过 Schema 校验。
- [ ] Inventory 不直接改余额，confirmed ledger 可重算全部 Snapshot。
- [ ] Volume/Chapter/Scene 树层级、排序、锁定和版本引用正确。
- [ ] 每个 Scene 只有一个 current content、每个 Outline 只有一个 confirmed version。
- [ ] 候选采纳、记忆确认和历史恢复事务可在故障注入下完整回滚。
- [ ] token_logs 记录每次重试的真实/估算 token 和成本。
- [ ] 大项目关键查询命中索引；FTS/Snapshot 可全量重建。
- [ ] 数据库、备份、项目包和日志中 API Key 扫描为 0。
- [ ] 项目包导出后重新导入，实体、版本、引用和哈希一致。
