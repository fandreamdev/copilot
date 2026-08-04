PRAGMA foreign_keys = ON;

CREATE TABLE app_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

INSERT INTO app_meta(key, value, updated_at)
VALUES ('schema_version', '1', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','archived','trash')),
  settings_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(settings_json)),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
) STRICT;

CREATE TABLE personas (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  role_type TEXT NOT NULL DEFAULT 'supporting',
  persona_json TEXT NOT NULL CHECK(json_valid(persona_json)),
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','locked','deleted')),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
) STRICT;

CREATE TABLE inventories (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  owner_type TEXT NOT NULL CHECK(owner_type IN ('project','persona','location')),
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  inventory_json TEXT NOT NULL CHECK(json_valid(inventory_json)),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
) STRICT;

CREATE TABLE outlines (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  parent_id TEXT REFERENCES outlines(id) ON DELETE RESTRICT,
  node_type TEXT NOT NULL CHECK(node_type IN ('volume','chapter','scene')),
  title TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  metadata_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metadata_json)),
  status TEXT NOT NULL DEFAULT 'working' CHECK(status IN ('working','confirmed','locked','deleted')),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
) STRICT;

CREATE TABLE scene_contents (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  scene_outline_id TEXT NOT NULL REFERENCES outlines(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL CHECK(version > 0),
  content_json TEXT NOT NULL CHECK(json_valid(content_json)),
  plain_text TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  is_current INTEGER NOT NULL DEFAULT 1 CHECK(is_current IN (0,1)),
  source_type TEXT NOT NULL DEFAULT 'user' CHECK(source_type IN ('user','candidate','recovery')),
  created_at TEXT NOT NULL,
  UNIQUE(scene_outline_id, version)
) STRICT;

CREATE TABLE token_logs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  task_id TEXT,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  prompt_template_version TEXT NOT NULL,
  output_schema_version TEXT NOT NULL,
  context_fingerprint TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0 CHECK(input_tokens >= 0),
  output_tokens INTEGER NOT NULL DEFAULT 0 CHECK(output_tokens >= 0),
  estimated_cost_minor INTEGER CHECK(estimated_cost_minor IS NULL OR estimated_cost_minor >= 0),
  currency TEXT,
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE ai_tasks (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  scene_outline_id TEXT REFERENCES outlines(id) ON DELETE RESTRICT,
  trace_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('queued','running','cancel_requested','cancelled','completed','failed')),
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  completed_at TEXT
) STRICT;

CREATE TABLE ai_candidates (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES ai_tasks(id) ON DELETE RESTRICT,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  scene_outline_id TEXT NOT NULL REFERENCES outlines(id) ON DELETE RESTRICT,
  base_scene_content_id TEXT REFERENCES scene_contents(id) ON DELETE RESTRICT,
  base_text_hash TEXT NOT NULL,
  content_text TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  resolution TEXT NOT NULL DEFAULT 'pending' CHECK(resolution IN ('pending','accepted','rejected','stale','partial')),
  is_truncated INTEGER NOT NULL DEFAULT 0 CHECK(is_truncated IN (0,1)),
  created_at TEXT NOT NULL,
  resolved_at TEXT
) STRICT;

CREATE TABLE ai_task_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id TEXT NOT NULL REFERENCES ai_tasks(id) ON DELETE RESTRICT,
  seq INTEGER NOT NULL CHECK(seq >= 0),
  event_type TEXT NOT NULL,
  payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
  created_at TEXT NOT NULL,
  UNIQUE(task_id, seq)
) STRICT;

CREATE TABLE audit_events (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  actor_type TEXT NOT NULL CHECK(actor_type IN ('local_user','system')),
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  before_hash TEXT,
  after_hash TEXT,
  trace_id TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metadata_json)),
  created_at TEXT NOT NULL
) STRICT;

