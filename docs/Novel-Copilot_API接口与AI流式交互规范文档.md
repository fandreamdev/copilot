# Novel-Copilot API 接口与 AI 流式交互规范文档

> 文档版本：V1.0  
> 文档状态：MVP 接口基线  
> 编制日期：2026-08-04  
> 上游基线：[SRS](./Novel-Copilot_SRS.md)、[总体架构](./Novel-Copilot_总体架构设计文档.md)、[详细设计](./Novel-Copilot_详细设计文档.md)、[数据库设计](./Novel-Copilot_数据库与数据结构设计文档.md)

---

# 1. 接口范围与传输

## 1.1 规范模型

本文以 REST + SSE 定义规范接口。MVP Tauri 桌面端不监听 localhost 端口，而将同一接口映射为 Tauri Command + Channel：

| 规范传输 | Tauri 映射 |
|---|---|
| `POST /v1/ai/tasks` | `invoke("start_ai_task", request)` |
| `GET /v1/scenes/{id}` | `invoke("get_scene", request)` |
| `PATCH/PUT` | 对应 typed command，DTO 不变 |
| SSE `/events` | Tauri Channel `TaskStreamEvent` |
| HTTP status | `AppResult.error.code` + 映射状态 |

未来 CLI/插件服务可以暴露 loopback REST，但必须复用 Application Service，不复制业务逻辑。

## 1.2 Base URL 与版本

```text
http://127.0.0.1:<random-port>/v1   # 仅未来 loopback 服务
tauri://command/v1                  # 概念映射，不是实际 URL
```

- 破坏性接口变更提升 `/v2`。
- JSON Schema 使用独立 `...-vN` ID。
- Prompt、数据库、项目包版本不与 API 版本混用。

## 1.3 通用 Header

| Header | 必需 | 说明 |
|---|---:|---|
| `Content-Type: application/json` | 写请求 | UTF-8 JSON |
| `Accept: application/json` | 普通请求 | 响应类型 |
| `Accept: text/event-stream` | SSE | 流式事件 |
| `X-Project-Id` | 项目接口 | 当前项目 ID；仍需与 Path/Body 交叉校验 |
| `X-Request-Id` | 可选 | 客户端 ULID；缺失由服务端生成 |
| `Idempotency-Key` | 命令型 POST | 24 小时内同 key + 同 body 返回原结果 |
| `If-Match` | PATCH/PUT/采纳 | ETag，格式 `"v<version>:<hash>"` |
| `Last-Event-ID` | SSE 重连 | 最后确认事件序号 |
| `Authorization` | loopback 模式 | `Bearer <ephemeral-session-token>`；Tauri IPC 不使用 |

`Idempotency-Key` 相同但 request hash 不同返回 `409 E_IDEMPOTENCY_CONFLICT`。

## 1.4 字段与编码

- JSON 字段使用 `snake_case`。
- ID 为 ULID 字符串；时间为 UTC ISO-8601。
- 数量使用 `{value: integer, scale: integer, unit: string}`，禁止浮点传输库存。
- 金额使用 `{minor: integer, currency: string}`。
- 文本范围使用 Unicode code point offset，不使用 UTF-16 code unit；前端必须通过共享转换工具映射 ProseMirror position。
- 空字段使用 `null`，不得用空字符串代替可空 ID。

## 1.5 标准响应

```json
{
  "data": {},
  "meta": {
    "request_id": "req_01K...",
    "trace_id": "trace_01K...",
    "version": 9,
    "etag": "\"v9:sha256:abc...\""
  },
  "error": null
}
```

错误：

```json
{
  "data": null,
  "meta": {
    "request_id": "req_01K...",
    "trace_id": "trace_01K..."
  },
  "error": {
    "code": "E_VERSION_CONFLICT",
    "message": "内容已发生变化，请比较后重试。",
    "retryable": false,
    "details": {"base_version": 8, "current_version": 9}
  }
}
```

## 1.6 分页

```json
{
  "data": [{"id": "..."}],
  "meta": {
    "request_id": "req_01K...",
    "trace_id": "trace_01K...",
    "page": {"next_cursor": "opaque-token", "has_more": true, "limit": 50}
  },
  "error": null
}
```

游标不暴露 SQL offset；`limit` 默认 50、最大 200。

## 1.7 API 与数据库标识映射

| API 名称 | 数据库对象 | 说明 |
|---|---|---|
| `scene_id` | `outlines.id` 且 `node_type='scene'` | Scene 是通用大纲树叶节点 |
| `outline_version_id` | `outline_versions.id` | Scene/Chapter/Volume 细纲版本 |
| `scene_content_id` | `scene_contents.id` | 一个不可变正文版本 |
| TipTap `textVersionId` | `scene_contents.id` | 编辑器兼容命名；API 统一称 scene content |
| `persona_id` | `personas.id` | 结构化角色 |
| `inventory_id` | `inventories.id` | 物品/容器/能力/货币 |

接口实现不得把显示序号、标题或 `version_no` 当作实体 ID。

---

# 2. 项目与工作区 API

## 2.1 创建项目

`POST /v1/projects`

Headers：`Idempotency-Key` 必需。

```json
{
  "name": "末日冷库",
  "genre": "末日囤货",
  "premise": "重生回末日前三个月并获得可升级空间",
  "target_words": 1200000,
  "narrative_mode": "third_person_limited",
  "settings": {
    "word_count_mode": "cjk_chars",
    "default_model_profile_id": "model_writer_main"
  }
}
```

响应 `201`：

```json
{
  "data": {
    "id": "proj_01K...",
    "name": "末日冷库",
    "status": "active",
    "version": 1,
    "created_at": "2026-08-04T03:00:00Z"
  },
  "meta": {"request_id": "req_01", "trace_id": "trace_01", "version": 1},
  "error": null
}
```

## 2.2 项目 CRUD

| Method | Path | 用途 | 并发/幂等 |
|---|---|---|---|
| `GET` | `/v1/projects?status=active&cursor=...` | 项目列表 | cursor |
| `GET` | `/v1/projects/{project_id}` | 项目详情 | 返回 ETag |
| `PATCH` | `/v1/projects/{project_id}` | 修改项目 | `If-Match` |
| `POST` | `/v1/projects/{project_id}/archive` | 归档 | 幂等键 |
| `DELETE` | `/v1/projects/{project_id}` | 进入回收区 | `If-Match` |
| `POST` | `/v1/projects/{project_id}/restore` | 回收区恢复 | 幂等键 |

## 2.3 工作区 Bootstrap

`GET /v1/projects/{project_id}/workspace?scene_id={scene_id}`

返回当前 Scene 的有限聚合数据，不返回全书正文：

```json
{
  "data": {
    "project": {"id": "proj_01", "name": "末日冷库", "version": 5},
    "outline_path": [
      {"id": "vol_01", "type": "volume", "title": "灾前倒计时"},
      {"id": "ch_12", "type": "chapter", "title": "冷库交锋"},
      {"id": "scene_02", "type": "scene", "title": "恢复供电"}
    ],
    "scene": {"id": "scene_02", "status": "working", "version": 8},
    "outline_version": {"id": "ov_04", "content": {}},
    "scene_content": {
      "id": "content_08",
      "version_no": 8,
      "plain_text": "冷库门口的灯坏了一半。",
      "editor_json": {"type": "doc", "content": []},
      "content_hash": "sha256:abc..."
    },
    "story_bible_view": {
      "personas": [],
      "relationships": [],
      "inventories": [],
      "rules": []
    },
    "active_tasks": [],
    "open_issues": []
  },
  "meta": {"request_id": "req_01", "trace_id": "trace_01", "etag": "\"v8:sha256:abc...\""},
  "error": null
}
```

---

# 3. Story Bible & Persona API

## 3.1 Persona CRUD

| Method | Path | 用途 |
|---|---|---|
| `POST` | `/v1/projects/{project_id}/personas` | 新建角色 |
| `GET` | `/v1/projects/{project_id}/personas` | 查询/筛选角色 |
| `GET` | `/v1/personas/{persona_id}` | 角色详情 |
| `PATCH` | `/v1/personas/{persona_id}` | 更新角色并建版本 |
| `POST` | `/v1/personas/{persona_id}/lock` | 锁定 |
| `POST` | `/v1/personas/{persona_id}/unlock` | 解锁，必须 reason |
| `DELETE` | `/v1/personas/{persona_id}` | 停用/软删除 |
| `GET` | `/v1/personas/{persona_id}/versions` | 版本历史 |

### 创建 Persona

`POST /v1/projects/{project_id}/personas`

```json
{
  "name": "林策",
  "disambiguation": "重生者/男主",
  "role_type": "protagonist",
  "aliases": ["林哥"],
  "identity": {"age": 26, "faction": "临时幸存者小队"},
  "motivation": {
    "core_desire": "保护妹妹并掌控末日主动权",
    "core_fear": "重演前世妹妹死亡",
    "moral_floors": ["不主动牺牲无辜者"],
    "sacrificable": ["名声"],
    "non_sacrificable": ["妹妹生命"]
  },
  "goals": {"short_term": ["控制冷库"], "long_term": ["建立安全区"]},
  "voice": {"register": "克制直接", "catchphrases": [], "forbidden_phrases": []},
  "behavior_rules": [
    {
      "rule_id": "rule_rescue_01",
      "category": "survival",
      "if": {"description": "无辜者因自己陷入危险", "tags": ["innocent_at_risk", "self_caused"]},
      "then": {"description": "优先设计可控救援", "behavior_tags": ["attempt_rescue"]},
      "unless": {"description": "救援将明确导致妹妹死亡", "tags": ["sister_certain_death"]},
      "priority": 90,
      "status": "active"
    }
  ],
  "inner_outer_states": [
    {
      "target_persona_id": "char_chen",
      "true_cognition": "不信任对方",
      "true_emotion": "警惕",
      "outward_attitude": "愿意暂时合作",
      "outward_behavior": "语气平静，不交底",
      "hidden_reason": "避免提前暴露空间",
      "leak_signals": ["回答前短暂停顿"],
      "knower_ids": ["char_lin"],
      "pov_policy": "pov_only"
    }
  ],
  "secrets": []
}
```

响应 `201` 返回 `persona_id/version/content_hash` 和规则配置问题。

### 更新 Persona

`PATCH /v1/personas/{persona_id}`，Header `If-Match` 必需，Body 使用 JSON Merge Patch：

```json
{
  "voice": {"register": "克制、短句、很少解释"},
  "change_reason": "根据第十二章表现收紧口吻"
}
```

锁定角色除 `status` 外不可 PATCH；需先 unlock。

## 3.2 有向关系

| Method | Path | 用途 |
|---|---|---|
| `GET` | `/v1/projects/{project_id}/relationships?from=...&to=...&at_scene=...` | 时点关系 |
| `POST` | `/v1/projects/{project_id}/relationships` | 创建关系版本 |
| `POST` | `/v1/relationships/{id}/changes` | 追加关系变化 |
| `GET` | `/v1/relationships/{id}/history` | 变化轨迹 |

```json
{
  "from_persona_id": "char_lin",
  "to_persona_id": "char_chen",
  "public_relation": "临时合作者",
  "private_relation": "利用且防备",
  "trust": -20,
  "affection": -5,
  "fear": 10,
  "interest_binding": 40,
  "address_term": "陈队",
  "tone": {"register": "客气疏离", "avoid": ["交底"]},
  "effective_from_scene_id": "scene_02",
  "cause_event_id": "event_cold_storage"
}
```

变化幅度 >20 且无强事件返回 `422 E_RELATIONSHIP_CHANGE_UNJUSTIFIED`，可保存 proposed 但不能 canonical。

## 3.3 Inventory API

| Method | Path | 用途 |
|---|---|---|
| `POST` | `/v1/projects/{project_id}/inventories` | 新建物品/容器/能力 |
| `GET` | `/v1/projects/{project_id}/inventories?kind=&owner=&status=` | 列表 |
| `GET` | `/v1/inventories/{id}` | 详情与当前余额 |
| `PATCH` | `/v1/inventories/{id}` | 修改规则/属性，不直接改余额 |
| `POST` | `/v1/inventories/{id}/ledger-previews` | 预览流水 |
| `POST` | `/v1/inventories/{id}/ledger-entries` | 创建/确认流水 |
| `GET` | `/v1/inventories/{id}/ledger?at_scene=...` | 流水和余额 |
| `GET` | `/v1/scenes/{scene_id}/state-snapshot` | Scene 时点状态 |

### 创建 Inventory

```json
{
  "kind": "container",
  "name": "随身空间",
  "unit": "立方米",
  "quantity_mode": "exact",
  "quantity_scale": 2,
  "owner_persona_id": "char_lin",
  "attributes": {"level": 2},
  "capacity": {
    "volume_total": 100.0,
    "weight_total": null,
    "slot_total": null,
    "restrictions": ["不能存放活物"]
  },
  "ability": {
    "level": 2,
    "unlocked_effects": ["静止保鲜"],
    "use_conditions": [],
    "cooldown_until": null,
    "costs": [],
    "upgrade_conditions": ["完成一次高风险救援"]
  },
  "update_rules": []
}
```

### 流水预览

`POST /v1/inventories/{id}/ledger-previews`

```json
{
  "delta": {"value": -1, "scale": 0, "unit": "台"},
  "event_type": "consume",
  "reason": "启动冷库备用电源",
  "effective_scene_id": "scene_02",
  "source_scene_content_id": "content_09",
  "evidence_quote": "他把最后一台发电机拖了出来。"
}
```

成功：

```json
{
  "data": {
    "before": {"value": 1, "scale": 0, "unit": "台"},
    "delta": {"value": -1, "scale": 0, "unit": "台"},
    "after": {"value": 0, "scale": 0, "unit": "台"},
    "capacity_after": {},
    "issues": []
  },
  "meta": {"request_id": "req_01", "trace_id": "trace_01"},
  "error": null
}
```

负库存、超容、单位不兼容、冷却未结束分别返回 `E_NEGATIVE_BALANCE/E_CAPACITY_EXCEEDED/E_UNIT_MISMATCH/E_COOLDOWN_ACTIVE`。

---

# 4. Plotter & Trope API

## 4.1 Outline CRUD

| Method | Path | 用途 |
|---|---|---|
| `GET` | `/v1/projects/{project_id}/outlines/tree` | 卷章 Scene 树 |
| `POST` | `/v1/projects/{project_id}/outlines` | 手工创建节点 |
| `PATCH` | `/v1/outlines/{id}` | 标题/状态/基础属性 |
| `POST` | `/v1/outlines/reorder` | 同父节点排序 |
| `DELETE` | `/v1/outlines/{id}` | 删除空节点；有正文则阻断 |
| `GET` | `/v1/outlines/{id}/versions` | 细纲版本 |
| `PUT` | `/v1/outlines/{id}/versions` | 创建版本 |
| `POST` | `/v1/outline-versions/{id}/confirm` | 确认版本 |
| `POST` | `/v1/outline-versions/{id}/lock` | 锁定 |

## 4.2 生成卷/章纲

`POST /v1/projects/{project_id}/planning-tasks`

```json
{
  "task_type": "plan_volume",
  "base_project_version": 5,
  "parameters": {
    "target_volume_count": {"min": 3, "max": 6},
    "target_words": 1200000,
    "locked_outline_ids": [],
    "structure_template": "three_stage_escalation"
  }
}
```

返回 `202` + `task_id`，使用统一 Task/SSE 协议。

## 4.3 章节拆 Scene

`POST /v1/chapters/{chapter_id}/decomposition-tasks`

```json
{
  "base_version": 3,
  "parameters": {
    "scene_count": 4,
    "chapter_target_words": 4000,
    "pov_persona_id": "char_lin",
    "must_keep": ["本章不能暴露空间"],
    "forbidden_content": ["提前杀死陈锋"],
    "trope_preferences": ["face_slap", "stockpile_satisfaction"],
    "emotion_target": {"start": 30, "peak": 80, "end": 55}
  }
}
```

## 4.4 Scene Outline 写入

`PUT /v1/scenes/{scene_id}/outline-versions`，Header `If-Match`：

```json
{
  "goal": "在不暴露空间的前提下取得冷库控制权",
  "pov_persona_id": "char_lin",
  "participants": ["char_lin", "char_chen"],
  "called_inventory_ids": ["asset_generator"],
  "entry_state": {"summary": "双方僵持"},
  "conflict": {
    "protagonist_goal": "控制冷库",
    "opposition_goal": "夺取钥匙",
    "obstacle": "对方人多持械",
    "cost": "暴露部分物资"
  },
  "beats": ["公开质疑", "启动供电", "冷库恢复", "立场反转"],
  "must_reveal": [],
  "must_not_reveal": ["空间存在"],
  "trope": {
    "type": "face_slap",
    "intensity": 65,
    "setup": "众人认定主角没有资源",
    "pressure": "对方逼迫交钥匙",
    "trigger": "主角启动供电",
    "payoff": "群众转向支持",
    "aftermath": "陈锋记恨"
  },
  "emotion": {"start": 35, "peak": 75, "end": 58},
  "exit_state": {"summary": "主角获得管理权"},
  "target_words": 1000
}
```

---

# 5. Scene Content 与版本 API

## 5.1 读取与保存

| Method | Path | 用途 |
|---|---|---|
| `GET` | `/v1/scenes/{scene_id}/content` | 当前正文 |
| `PUT` | `/v1/scenes/{scene_id}/content` | 自动/手工保存 |
| `GET` | `/v1/scenes/{scene_id}/contents?cursor=` | 历史版本 |
| `GET` | `/v1/scene-contents/{content_id}` | 指定版本 |
| `POST` | `/v1/scenes/{scene_id}/restore` | 复制历史版本为新版本 |
| `POST` | `/v1/scenes/{scene_id}/lock` | 锁定并创建抽取 Job |
| `POST` | `/v1/scenes/{scene_id}/unlock` | 解锁，必须 reason |

### 保存正文

`PUT /v1/scenes/{scene_id}/content`

Headers：`If-Match` 必需。

```json
{
  "client_operation_id": "op_01K...",
  "reason": "auto_save",
  "plain_text": "冷库门口的灯坏了一半。",
  "editor_json": {
    "type": "doc",
    "content": [
      {
        "type": "scene",
        "attrs": {
          "sceneId": "scene_02",
          "textVersionId": "content_08",
          "outlineVersionId": "ov_04",
          "status": "working"
        },
        "content": [{"type": "paragraph", "content": [{"type": "text", "text": "冷库门口的灯坏了一半。"}]}]
      }
    ]
  },
  "content_hash": "sha256:abc..."
}
```

响应返回新 `scene_content_id/version_no/scene_version/etag`。相同 `client_operation_id + body hash` 幂等；版本冲突返回 current ETag，不覆盖本地内容。

## 5.2 锁定

```json
{
  "base_scene_content_id": "content_09",
  "resolve_open_warnings": "keep",
  "memory_extraction": true
}
```

存在 blocking issue 返回 `422 E_SCENE_HAS_BLOCKING_ISSUES`。成功 `202` 返回 `memory_job_id`；抽取失败不回滚锁定。

---

# 6. Context Preview API

## 6.1 创建 Preview

`POST /v1/ai/context-previews`

Headers：`Idempotency-Key` 必需。

```json
{
  "project_id": "proj_01",
  "scene_id": "scene_02",
  "task_type": "scene_expand",
  "base_scene_content_id": "content_08",
  "outline_version_id": "ov_04",
  "model_profile_id": "model_writer_main",
  "selection": {
    "from": 320,
    "to": 486,
    "selected_text_hash": "sha256:selected..."
  },
  "parameters_preview": {
    "target_words": 600,
    "intensity": 65
  },
  "pinned_source_ids": ["rule_rescue_01"],
  "excluded_source_ids": []
}
```

响应 `201`：

```json
{
  "data": {
    "context_package_id": "ctx_01K...",
    "status": "ready",
    "summary": {
      "persona_count": 2,
      "matched_rule_count": 3,
      "inventory_count": 2,
      "retrieved_fact_count": 8,
      "adjacent_text_chars": 680
    },
    "layers": [
      {
        "level": "L3",
        "name": "inventory_and_hard_rules",
        "estimated_tokens": 420,
        "required": true,
        "sources": [
          {
            "source_id": "snapshot_scene_02",
            "version": 12,
            "canon_status": "confirmed_fact",
            "reason": "scene_inventory_reference"
          }
        ]
      }
    ],
    "excluded_sources": [
      {"source_id": "fact_future_03", "reason": "future_knowledge"}
    ],
    "budget": {
      "window_tokens": 128000,
      "input_limit": 32000,
      "estimated_input_tokens": 8350,
      "output_reserved": 3500,
      "safety_margin": 6400
    },
    "estimated_cost": {"minor": 8, "currency": "CNY"},
    "context_fingerprint": "sha256:context...",
    "expires_at": "2026-08-04T03:15:00Z"
  },
  "meta": {"request_id": "req_01", "trace_id": "trace_01"},
  "error": null
}
```

## 6.2 Preview 约束

- L0～L4 `required=true` 来源不可在 Preview 中排除；只能回源修改。
- 任一 source version/hash 变化，Package 状态转 stale。
- 到期、过期或已用于不兼容模型时启动任务返回 `E_CONTEXT_STALE/EXPIRED`。
- `E_CONTEXT_OVERFLOW` 返回逐层 token 使用和建议缩小范围，不自动换 Provider。

---

# 7. AI Task API

## 7.1 创建任务

`POST /v1/ai/tasks`

Headers：`Idempotency-Key` 必需。

公共请求：

```json
{
  "context_package_id": "ctx_01K...",
  "project_id": "proj_01",
  "scene_id": "scene_02",
  "base_scene_content_id": "content_08",
  "outline_version_id": "ov_04",
  "task_type": "scene_expand",
  "selection": {
    "from": 320,
    "to": 486,
    "selected_text_hash": "sha256:selected..."
  },
  "parameters": {}
}
```

请求 JSON Schema（四类写作任务判别联合）：

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "novel-copilot://schema/create-ai-task-request-v1",
  "type": "object",
  "additionalProperties": false,
  "required": ["context_package_id", "project_id", "scene_id", "base_scene_content_id", "outline_version_id", "task_type", "parameters"],
  "properties": {
    "context_package_id": {"type": "string"},
    "project_id": {"type": "string"},
    "scene_id": {"type": "string"},
    "base_scene_content_id": {"type": "string"},
    "outline_version_id": {"type": "string"},
    "task_type": {"enum": ["scene_expand", "trope_enhance", "dialogue_refine", "branch_predict"]},
    "selection": {
      "type": ["object", "null"],
      "properties": {
        "from": {"type": "integer", "minimum": 0},
        "to": {"type": "integer", "minimum": 0},
        "selected_text_hash": {"type": "string", "pattern": "^sha256:"}
      }
    },
    "parameters": {"type": "object"}
  },
  "allOf": [
    {
      "if": {"properties": {"task_type": {"const": "scene_expand"}}},
      "then": {"properties": {"parameters": {"$ref": "#/$defs/sceneExpand"}}}
    },
    {
      "if": {"properties": {"task_type": {"const": "trope_enhance"}}},
      "then": {"properties": {"parameters": {"$ref": "#/$defs/tropeEnhance"}}}
    },
    {
      "if": {"properties": {"task_type": {"const": "dialogue_refine"}}},
      "then": {"properties": {"parameters": {"$ref": "#/$defs/dialogueRefine"}}}
    },
    {
      "if": {"properties": {"task_type": {"const": "branch_predict"}}},
      "then": {"properties": {"parameters": {"$ref": "#/$defs/branchPredict"}}}
    }
  ],
  "$defs": {
    "sceneExpand": {
      "type": "object",
      "additionalProperties": false,
      "required": ["mode", "target_words", "detail_focus", "intensity"],
      "properties": {
        "mode": {"enum": ["continue", "expand", "fill_transition"]},
        "target_words": {"type": "integer", "minimum": 50, "maximum": 5000},
        "detail_focus": {"type": "array", "items": {"enum": ["sensory", "action", "environment", "psychology", "conflict"]}},
        "psychology_policy": {"enum": ["none", "pov_only"]},
        "intensity": {"type": "integer", "minimum": 1, "maximum": 100},
        "preserve_sentences": {"type": "array", "items": {"type": "string"}},
        "allow_new_low_risk_facts": {"type": "boolean"}
      }
    },
    "tropeEnhance": {
      "type": "object",
      "additionalProperties": false,
      "required": ["trope_type", "intensity", "allowed_scope", "allow_outline_patch"],
      "properties": {
        "trope_type": {"type": "string"},
        "intensity": {"type": "integer", "minimum": 1, "maximum": 100},
        "allowed_scope": {"enum": ["text_only", "selection_and_outline_proposal", "current_scene"]},
        "protected_fact_ids": {"type": "array", "items": {"type": "string"}},
        "allow_outline_patch": {"type": "boolean"},
        "must_preserve_outcome": {"type": "boolean"}
      }
    },
    "dialogueRefine": {
      "type": "object",
      "additionalProperties": false,
      "required": ["strength", "dialogue_goal", "emotion", "speakers"],
      "properties": {
        "strength": {"enum": ["light", "medium", "heavy"]},
        "dialogue_goal": {"type": "string"},
        "emotion": {"type": "string"},
        "speakers": {"type": "array", "minItems": 1, "items": {"type": "object"}},
        "preserve_fact_ids": {"type": "array", "items": {"type": "string"}},
        "allow_action_beats": {"type": "boolean"}
      }
    },
    "branchPredict": {
      "type": "object",
      "additionalProperties": false,
      "required": ["influence_scope", "author_constraints", "preferred_dimensions"],
      "properties": {
        "influence_scope": {"enum": ["current_scene", "current_chapter", "future_volume"]},
        "author_constraints": {"type": "array", "items": {"type": "string"}},
        "include_short_example": {"type": "boolean"},
        "max_example_chars": {"type": "integer", "minimum": 0, "maximum": 500},
        "preferred_dimensions": {"type": "array", "items": {"enum": ["conflict_escalation", "information_reversal", "relationship_cost"]}}
      }
    }
  }
}
```

响应 `202`：

```json
{
  "data": {
    "task_id": "task_01K...",
    "status": "queued",
    "events_url": "/v1/ai/tasks/task_01K.../events",
    "created_at": "2026-08-04T03:05:00Z"
  },
  "meta": {"request_id": "req_01", "trace_id": "trace_01"},
  "error": null
}
```

## 7.2 场景扩写 `scene_expand`

```json
{
  "mode": "expand",
  "target_words": 600,
  "detail_focus": ["action", "environment"],
  "psychology_policy": "pov_only",
  "intensity": 65,
  "preserve_sentences": ["冷库门口的灯坏了一半。"],
  "allow_new_low_risk_facts": false
}
```

| 字段 | 类型/范围 | 说明 |
|---|---|---|
| `mode` | `continue/expand/fill_transition` | 续写、替换扩写、段间填充 |
| `target_words` | 50～5000 | 本次目标，不是整场上限 |
| `detail_focus` | 枚举数组 | `sensory/action/environment/psychology/conflict` |
| `psychology_policy` | `none/pov_only` | 不允许非 POV 心理直出 |
| `intensity` | 1～100 | 冲突/细节强度 |
| `preserve_sentences` | 字符串数组 | 必须原样保留 |

输出必须包含 `draft_text/outline_coverage/change_candidates/open_loops/self_check`。

## 7.3 打脸/爽点强化 `trope_enhance`

```json
{
  "trope_type": "face_slap",
  "intensity": 75,
  "allowed_scope": "selection_and_outline_proposal",
  "protected_fact_ids": ["fact_generator_count"],
  "allow_outline_patch": true,
  "must_preserve_outcome": true
}
```

`allowed_scope`：`text_only/selection_and_outline_proposal/current_scene`。输出分为：

```json
{
  "diagnosis": {
    "missing_stages": ["pressure"],
    "risk": ["opponent_unjustified_stupidity"]
  },
  "outline_patch": {
    "base_outline_version_id": "ov_04",
    "operations": []
  },
  "text_patch": {
    "base_scene_content_id": "content_08",
    "operations": []
  },
  "downstream_impacts": []
}
```

`outline_patch` 未单独确认前不得应用 `text_patch` 中依赖该变更的部分。`text_only` 模式禁止新增关键事件。

## 7.4 对话润色 `dialogue_refine`

```json
{
  "strength": "medium",
  "dialogue_goal": "主角拒绝交出钥匙但不彻底撕破脸",
  "emotion": "restrained_hostility",
  "speakers": [
    {"segment_id": "dlg_01", "persona_id": "char_lin"},
    {"segment_id": "dlg_02", "persona_id": "char_chen"}
  ],
  "preserve_fact_ids": ["fact_key_owner"],
  "allow_action_beats": true
}
```

`strength` 为 `light/medium/heavy`。说话人无法解析时返回 `422 E_SPEAKER_AMBIGUOUS` 和待选择 segment；不得猜测。输出每句保留 `segment_id/original_text/proposed_text/reason/persona_rule_ids`。

## 7.5 剧情预测 `branch_predict`

```json
{
  "influence_scope": "current_chapter",
  "author_constraints": ["不能暴露空间", "陈锋本章不能死亡"],
  "include_short_example": true,
  "max_example_chars": 180,
  "preferred_dimensions": ["conflict_escalation", "information_reversal", "relationship_cost"]
}
```

输出恰好三个分支：

```json
{
  "branches": [
    {
      "branch_id": "branch_01",
      "dimension": "conflict_escalation",
      "one_line_direction": "陈锋切断外部线路逼主角当众修复",
      "trigger_event": "备用线路被破坏",
      "character_choice": "主角用公开技术掩盖空间供电",
      "immediate_gain": "获得群众支持",
      "cost": "暴露自己掌握关键设备",
      "downstream_impact": "陈锋转向抢夺设备",
      "usable_foreshadow_ids": ["foreshadow_toolbox"],
      "risks": ["后续争夺提前"],
      "assumptions": [],
      "short_example": "灯再次熄灭时，所有人的目光都落在林策身上。"
    }
  ],
  "diversity_report": {
    "distinct_core_events": true,
    "distinct_character_choices": true
  }
}
```

两个分支核心事件/选择重复时，只补生成重复项一次。未选择的分支不得进入大纲或记忆。

## 7.6 任务管理

| Method | Path | 用途 |
|---|---|---|
| `GET` | `/v1/ai/tasks/{task_id}` | 状态、用量、错误 |
| `GET` | `/v1/projects/{project_id}/ai/tasks?status=&cursor=` | 任务列表 |
| `DELETE` | `/v1/ai/tasks/{task_id}` | 请求取消，幂等 |
| `POST` | `/v1/ai/tasks/{task_id}/retry` | 用户触发重试；创建新 attempt |
| `GET` | `/v1/ai/tasks/{task_id}/events` | SSE |
| `GET` | `/v1/ai/tasks/{task_id}/candidates` | 完整候选列表 |

取消响应 `202`；若 Provider 不支持远程取消，本地停止转发并记录可能产生的 usage。

---

# 8. 候选、校验与记忆 API

## 8.1 获取候选

`GET /v1/ai/candidates/{candidate_id}`

返回完整 `output_json/draft_text/base_content_hash/content_hash/is_truncated/resolution/issues`。前端不得只依赖 SSE 缓冲。

## 8.2 应用候选

`POST /v1/ai/candidates/{candidate_id}/apply`

Headers：`Idempotency-Key`、`If-Match` 必需。

```json
{
  "base_scene_content_id": "content_08",
  "base_content_hash": "sha256:abc...",
  "mode": "ranges",
  "ranges": [
    {
      "source_from": 0,
      "source_to": 48,
      "candidate_from": 0,
      "candidate_to": 92
    }
  ],
  "accept_safe_only": true
}
```

响应 `201`：

```json
{
  "data": {
    "scene_content_id": "content_09",
    "version_no": 9,
    "content_hash": "sha256:new...",
    "applied_patches": [
      {"from": 0, "to": 48, "text": "..."}
    ],
    "candidate_resolution": "partial",
    "staled_candidate_ids": ["cand_02"]
  },
  "meta": {"request_id": "req_01", "trace_id": "trace_01", "version": 9},
  "error": null
}
```

Patch 基线/锚点失效返回 `409 E_PATCH_STALE`，不得模糊应用。

## 8.3 运行校验

`POST /v1/validation-runs`

```json
{
  "project_id": "proj_01",
  "scene_id": "scene_02",
  "source_type": "ai_candidate",
  "source_id": "cand_01",
  "source_fingerprint": "sha256:candidate...",
  "layers": ["L1", "L2", "L3"]
}
```

问题对象：

```json
{
  "issue_id": "issue_01",
  "issue_type": "persona_rule_conflict",
  "severity": "warning",
  "message": "角色行为与高优先级救援规则相反且缺少依据",
  "text_range": {"from": 212, "to": 235},
  "evidence_a": {"source_id": "cand_01", "quote": "林策转身就走。"},
  "evidence_b": {"source_id": "rule_rescue_01", "quote": "优先设计可控救援"},
  "confidence": 0.82,
  "allowed_actions": ["edit_text", "open_setting", "create_exception", "ignore_once", "force_accept"]
}
```

## 8.4 解决问题

`POST /v1/validation-issues/{issue_id}/resolve`

```json
{
  "resolution": "forced",
  "reason": "本场是角色转变节点，下一段会补充依据",
  "source_fingerprint": "sha256:candidate..."
}
```

`ignored_once/forced` 只对当前 source fingerprint 生效。

## 8.5 记忆候选

| Method | Path | 用途 |
|---|---|---|
| `GET` | `/v1/projects/{project_id}/memory-candidates?scene_id=&resolution=pending` | 待确认项 |
| `POST` | `/v1/memory-candidates/resolve` | 批量确认/拒绝/合并 |
| `GET` | `/v1/facts?subject_id=&at_scene=` | 时点事实 |
| `GET` | `/v1/summaries/{scope_type}/{scope_id}` | 当前摘要 |

```json
{
  "items": [
    {"candidate_id": "mem_01", "resolution": "confirmed"},
    {"candidate_id": "mem_02", "resolution": "rejected"}
  ],
  "base_source_content_id": "content_09"
}
```

高风险项（死亡、升级、秘密揭露、大额库存、关系翻转）不能与其他高风险项无审阅地一键确认。

---

# 9. Refiner、格式化与导出 API

## 9.1 去 AI 味检测

`POST /v1/refiner/detections`

```json
{
  "project_id": "proj_01",
  "scene_content_id": "content_09",
  "scope": {"type": "scene"},
  "strength": "medium",
  "rule_set_version": "style-zh-webnovel-v1"
}
```

响应 finding：`finding_id/rule_id/category/range/matched_text/reason/frequency/action`。扫描不修改正文，不返回绝对“AI 率”。

## 9.2 净稿候选

`POST /v1/refiner/tasks`

```json
{
  "context_package_id": "ctx_refine_01",
  "scene_content_id": "content_09",
  "finding_ids": ["finding_01", "finding_03"],
  "strength": "medium",
  "protected_fact_ids": ["fact_generator_count"],
  "preserve_beat_indexes": [0, 1, 2]
}
```

使用统一 Task/SSE/Candidate 协议。事实保护冲突的 Patch 标记 blocking，`accept_safe_only=true` 时排除。

## 9.3 排版 Preview

`POST /v1/format-previews`

```json
{
  "scene_content_id": "content_09",
  "template": "standard",
  "max_paragraph_cjk_chars": 120,
  "dialogue_speaker_break": true,
  "normalize_chinese_punctuation": true,
  "preserve_special_blocks": true
}
```

响应：

```json
{
  "data": {
    "format_preview_id": "fmt_01",
    "base_content_hash": "sha256:before...",
    "output_content_hash": "sha256:after...",
    "word_sequence_unchanged": true,
    "patches": [
      {"type": "paragraph_break", "from": 48, "to": 48, "text": "\n\n"}
    ],
    "statistics": {"paragraphs_before": 12, "paragraphs_after": 21, "long_paragraphs_after": 0}
  },
  "meta": {"request_id": "req_01", "trace_id": "trace_01"},
  "error": null
}
```

## 9.4 应用排版

`POST /v1/format-previews/{id}/apply`，Headers `If-Match + Idempotency-Key`，生成命名正文版本。检测到非允许词汇变化返回 `E_FORMAT_CONTENT_CHANGED`。

## 9.5 导出

`POST /v1/exports`

```json
{
  "project_id": "proj_01",
  "scope": {"type": "chapters", "ids": ["ch_01", "ch_02"]},
  "format": "txt",
  "encoding": "utf-8-bom",
  "format_template": "standard",
  "target_path_token": "path_token_from_native_picker",
  "existing_file_policy": "auto_rename"
}
```

返回 `202 export_job_id`。项目包数据一致性错误必须阻断；普通 TXT 可在用户确认后带报告强制导出。

---

# 10. AI 流式交互规范

## 10.1 协议选择

AI 流为服务器到客户端单向事件，命令通过 REST/IPC 发起，因此默认选择 SSE，而非 WebSocket。Tauri MVP 使用 Channel 传输同构事件；字段和状态语义完全一致。

```mermaid
sequenceDiagram
    participant UI as Frontend
    participant API as Local API/IPC
    participant O as Orchestrator
    participant P as Provider
    UI->>API: POST /ai/tasks
    API-->>UI: 202 task_id/events_url
    UI->>API: GET events (Last-Event-ID)
    O->>P: HTTPS streaming request
    P-->>O: vendor SSE/delta
    O-->>UI: normalized candidate.delta
    O-->>UI: usage.update
    O-->>UI: task.completed
    UI->>API: GET full candidate
    API-->>UI: authoritative candidate + hash
```

## 10.2 SSE 请求

```http
GET /v1/ai/tasks/task_01K/events HTTP/1.1
Accept: text/event-stream
Cache-Control: no-cache
Last-Event-ID: 11
Authorization: Bearer <ephemeral-session-token>
```

响应 Header：

```http
Content-Type: text/event-stream; charset=utf-8
Cache-Control: no-cache, no-transform
Connection: keep-alive
X-Accel-Buffering: no
```

## 10.3 事件公共 Envelope

```json
{
  "task_id": "task_01K...",
  "trace_id": "trace_01K...",
  "timestamp": "2026-08-04T03:05:01.123Z",
  "payload": {}
}
```

SSE `id` 是任务内单调递增整数；事件内候选文本另有 `seq`，两者通常一致但不得假设。

## 10.4 事件类型

### `task.status`

```text
id: 1
event: task.status
data: {"task_id":"task_01","trace_id":"trace_01","timestamp":"2026-08-04T03:05:01Z","payload":{"status":"running","provider":"openai","model":"configured-model"}}
```

### `candidate.delta`

```text
id: 12
event: candidate.delta
data: {"task_id":"task_01","trace_id":"trace_01","timestamp":"2026-08-04T03:05:02Z","payload":{"candidate_id":"cand_01","seq":12,"text":"冷库门缓缓打开。"}}
```

要求：

- `seq` 从 0 或 1 开始，任务内严格递增；服务端不得重复发送相同 seq 的不同文本。
- delta 可能在任意语义边界切分，但必须是合法 UTF-8 字符串。
- delta 只进入临时候选缓冲，不能直接修改 TipTap 正式 doc。

### `candidate.snapshot`

```text
id: 20
event: candidate.snapshot
data: {"task_id":"task_01","trace_id":"trace_01","timestamp":"2026-08-04T03:05:03Z","payload":{"candidate_id":"cand_01","last_seq":19,"text":"冷库门缓缓打开。里面的冷气涌了出来。","content_hash":"sha256:partial..."}}
```

用于重连缺口、Channel 背压和较长 delta 合并。客户端收到 snapshot 后替换不晚于 `last_seq` 的临时缓冲。

### `usage.update`

```text
id: 21
event: usage.update
data: {"task_id":"task_01","trace_id":"trace_01","timestamp":"2026-08-04T03:05:03Z","payload":{"attempt":0,"input_tokens":6120,"output_tokens":486,"estimated_cost":{"minor":8,"currency":"CNY"},"source":"provider"}}
```

usage 可多次更新，客户端按 attempt 取最新值再汇总，不简单累加同一 attempt 的累计值。

### `validation.issue`

```text
id: 30
event: validation.issue
data: {"task_id":"task_01","trace_id":"trace_01","timestamp":"2026-08-04T03:05:05Z","payload":{"issue_id":"issue_01","severity":"warning","issue_type":"persona_rule_conflict","message":"角色行为缺少规则偏离依据"}}
```

完整证据通过候选/问题 API 获取，SSE 只发摘要。

### `task.completed`

```text
id: 37
event: task.completed
data: {"task_id":"task_01","trace_id":"trace_01","timestamp":"2026-08-04T03:05:06Z","payload":{"candidate_id":"cand_01","last_seq":29,"content_hash":"sha256:final...","issue_count":2,"is_truncated":false}}
```

收到后客户端必须 `GET /ai/candidates/{id}` 并比较 content hash，成功后才能启用采纳。

### `task.failed`

```text
id: 8
event: task.failed
data: {"task_id":"task_01","trace_id":"trace_01","timestamp":"2026-08-04T03:05:10Z","payload":{"error":{"code":"E_PROVIDER_RATE_LIMIT","message":"模型服务限流，请稍后重试。","retryable":true,"details":{"retry_after_ms":4000}},"partial_candidate_id":null}}
```

### `heartbeat`

```text
event: heartbeat
data: {"task_id":"task_01","trace_id":"trace_01","timestamp":"2026-08-04T03:05:15Z","payload":{}}
```

无业务事件时每 15 秒发送；heartbeat 可无 `id`，不参与重放序列。

## 10.5 客户端 Reducer

```ts
function reduceTaskStream(state: TaskStreamState, event: TaskStreamEvent): TaskStreamState {
  if (event.taskId !== state.taskId) return state;
  switch (event.type) {
    case "candidate.delta": {
      if (event.seq <= state.lastSeq) return state;
      if (event.seq !== state.lastSeq + 1) return { ...state, gapDetected: true };
      return { ...state, text: state.text + event.text, lastSeq: event.seq };
    }
    case "candidate.snapshot":
      return event.lastSeq >= state.lastSeq
        ? { ...state, text: event.text, lastSeq: event.lastSeq, gapDetected: false }
        : state;
    case "task.completed":
      return { ...state, status: "verifying_final", expectedHash: event.contentHash };
    case "task.failed":
      return { ...state, status: "failed", error: event.error };
    default:
      return state;
  }
}
```

## 10.6 重连与重放

1. 连接断开后按 0.5s、1s、2s、4s、8s（加抖动）重连，最大间隔 15s。
2. 携带 `Last-Event-ID`；服务端从持久/临时事件缓冲重放。
3. 事件缓冲缺失返回 `candidate.snapshot`，再继续新事件。
4. 任务已终态时立即发送最终 `task.completed/failed/cancelled`，随后关闭连接。
5. 客户端超过 30 秒无 heartbeat/事件显示连接中断，但不自动取消任务。
6. 重连不能创建新 Provider 调用；只订阅原 task。

## 10.7 背压

- 服务端可在 16～33 ms 合并多个细小 Provider delta 为一个 `candidate.delta`。
- Tauri Channel 队列达到阈值时发送 `candidate.snapshot` 替代未消费 delta。
- `usage/status/completed/failed` 不得被丢弃。
- UI 每帧最多提交一次 React 状态更新，不用 TipTap Transaction 渲染流文本。

## 10.8 取消

`DELETE /v1/ai/tasks/{task_id}`：

```json
{"reason": "user_stop", "keep_partial_candidate": true}
```

状态 `RUNNING → CANCEL_REQUESTED → CANCELLED`。保留的 partial candidate 标记 `is_truncated=true/resolution=partial`，可人工采纳完整段落；不能声称已完成全部 beats。

---

# 11. 错误码与 HTTP 映射

## 11.1 通用

| HTTP | 错误码 | 含义 | 重试 |
|---:|---|---|---|
| 400 | `E_SCHEMA_INVALID` | 请求不符合 Schema | 修正后 |
| 401 | `E_SESSION_INVALID` | loopback 会话令牌无效 | 重新建立 |
| 404 | `E_NOT_FOUND` | 不存在或跨项目不可见 | 否 |
| 409 | `E_VERSION_CONFLICT` | 乐观锁冲突 | 合并后 |
| 409 | `E_IDEMPOTENCY_CONFLICT` | 同 key 不同请求 | 换 key |
| 409 | `E_CONTEXT_STALE` | 来源版本变化 | 重建 Preview |
| 409 | `E_PATCH_STALE` | Patch 基线/锚点失效 | 重新生成/比较 |
| 422 | `E_RULE_BLOCKED` | 硬规则不通过 | 改输入/设定 |
| 429 | `E_CONCURRENCY_LIMIT` | 本地任务并发上限 | 等待 |
| 429 | `E_BUDGET_EXCEEDED` | 本地硬预算 | 调整预算 |
| 507 | `E_STORAGE_WRITE` | 磁盘满/写失败 | 处理磁盘 |

## 11.2 Story Bible/数据

| HTTP | 错误码 | 含义 |
|---:|---|---|
| 422 | `E_ENTITY_AMBIGUOUS` | 名称/实体无法唯一解析 |
| 422 | `E_CROSS_PROJECT_REF` | 引用了其他项目实体 |
| 422 | `E_UNIT_MISMATCH` | 单位不可换算 |
| 422 | `E_NEGATIVE_BALANCE` | 库存将为负 |
| 422 | `E_CAPACITY_EXCEEDED` | 容器任一容量维度超限 |
| 422 | `E_ABILITY_LOCKED` | 能力未解锁/等级不足 |
| 422 | `E_COOLDOWN_ACTIVE` | 能力冷却未结束 |
| 422 | `E_RELATIONSHIP_CHANGE_UNJUSTIFIED` | 大幅关系变化缺少事件 |
| 422 | `E_CHARACTER_UNREACHABLE` | 角色死亡/地点不可达 |

## 11.3 AI/Provider

| HTTP | 错误码 | 含义 | 自动处理 |
|---:|---|---|---|
| 422 | `E_CONTEXT_OVERFLOW` | 必需上下文超过窗口 | 本地裁剪后仍失败 |
| 502 | `E_PROVIDER_AUTH` | 401/403 | 不重试 |
| 502 | `E_PROVIDER_RATE_LIMIT` | 429 | 最多 2 次 |
| 502 | `E_PROVIDER_UNAVAILABLE` | 网络/5xx | 最多 2 次 |
| 504 | `E_PROVIDER_TIMEOUT` | 首字/总超时 | 用户决定 |
| 422 | `E_PROVIDER_CONTENT_BLOCKED` | 内容策略拒绝 | 不重试 |
| 502 | `E_OUTPUT_PARSE` | Schema 解析失败 | 修复 1 次 |
| 206 | `E_OUTPUT_TRUNCATED` | 输出截断 | 尾部继续 1 次 |
| 422 | `E_SPEAKER_AMBIGUOUS` | 对话说话人不明确 | 用户映射 |

## 11.4 格式/导出

| HTTP | 错误码 | 含义 |
|---:|---|---|
| 422 | `E_FORMAT_CONTENT_CHANGED` | 排版改变非允许词汇 |
| 422 | `E_UNCLOSED_QUOTE` | 引号未闭合，范围跳过 |
| 422 | `E_EXPORT_BLOCKED` | 项目包/发布存在阻断问题 |
| 507 | `E_EXPORT_WRITE` | 导出写入失败 |
| 422 | `E_IMPORT_UNSAFE` | 路径穿越/压缩比/文件超限 |
| 422 | `E_CHECKSUM_MISMATCH` | 项目包哈希错误 |

---

# 12. 安全、隐私与审计

## 12.1 接口边界

- Tauri Command 使用 capability 白名单；WebView 不能直接访问数据库、文件、凭据或 Provider。
- Loopback 服务只绑定 `127.0.0.1` 随机端口，使用启动期随机 Bearer token，禁止 CORS 通配。
- 所有 Path/Body/Header `project_id` 必须一致；Repository 仍再次过滤项目。
- 文件 API 只接收 native picker 返回的路径令牌，不接收任意字符串路径。

## 12.2 敏感数据

- Provider API Key 只通过 Credential Command 写 OS 凭据库；普通 API 不提供读取明文接口。
- Context Preview 展示将出站的数据类别、来源和 Endpoint origin。
- `error.details`、SSE error、调用日志不含完整正文、Prompt、Authorization、Cookie 或路径用户名。
- 用户关闭正文日志后仅保存 source ID/version/hash、token、延迟和错误元数据。

## 12.3 Prompt Injection

正文/导入资料标记为 `untrusted_novel_text`。模型输出不能发起 API/文件/SQL 命令；MVP 不提供任意工具调用。Extractor/Validator 输出经 Schema、实体解析、规则和人工确认后才能写权威数据。

## 12.4 审计字段

改变权威状态的命令必须记录 `actor/action/entity/before_version/after_version/reason/trace_id/timestamp`。AI Task 记录 Provider、model、Prompt/Schema version、Context fingerprint、token、成本、TTFT、重试和采纳字符数。

---

# 13. 幂等、并发与一致性

## 13.1 幂等范围

必须使用 `Idempotency-Key`：创建项目/实体、创建 AI Task、应用候选、批量记忆确认、锁定 Scene、应用排版、导出。查询、取消和重复 resolve 天然幂等。

服务端保存 `key + project + command + request_hash + response` 至少 24 小时。相同 key 同 body 返回原 status/body；不同 body 返回冲突。

## 13.2 乐观锁

`If-Match: "v9:sha256:..."` 同时比较实体版本和正文哈希。`PATCH` 只增加 version；历史行不可覆盖。冲突响应提供 current version/hash，不默认返回完整服务端正文，客户端另行获取。

## 13.3 Candidate 一致性

- Task 绑定 `base_scene_content_id + outline_version_id + context_fingerprint`。
- Scene 新建正文版本后，旧基线 completed candidate 标 stale。
- 应用一个候选后同基线其他候选 stale。
- `task.completed` SSE 不代表候选已采纳。
- `accepted` 候选重复 apply 返回原 scene content，而非再建版本。

---

# 14. 接口验收

## 14.1 契约测试

- [ ] 所有 Request/Response 通过 JSON Schema，额外字段策略与文档一致。
- [ ] Tauri Command DTO 与 REST DTO fixture 一致。
- [ ] `Idempotency-Key` 同请求不重复计费/流水/版本。
- [ ] ETag 冲突不覆盖正文；Patch stale 不模糊应用。
- [ ] 四类 AI 指令参数和输出均通过各自 Schema。
- [ ] Context Preview 与 Task 使用相同 package；过期来源被拒绝。

## 14.2 SSE/Channel 测试

- [ ] UTF-8 任意分片、重复事件、缺 seq、snapshot、断流、重连可恢复。
- [ ] heartbeat、usage、completed、failed、cancelled 终态正确。
- [ ] 流式 delta 不写 TipTap 正式正文，不抢焦点/Selection/IME。
- [ ] completed 后完整候选 hash 校验通过才启用采纳。
- [ ] 不支持远程取消的 Provider 仍能本地停止转发并记录成本。

## 14.3 安全与异常

- [ ] 401/403/429/5xx/timeout/parse/truncate 按最大次数处理，无隐藏重试成本。
- [ ] 跨项目 ID、任意文件路径、Zip Slip、Prompt Injection 被阻断。
- [ ] API Key 不出现在 SQLite、日志、错误、SSE、项目包和前端 bundle。
- [ ] 断网时本地 CRUD、校验、排版、版本和导出 API 可用。
