CREATE UNIQUE INDEX ux_scene_current
  ON scene_contents(scene_outline_id) WHERE is_current = 1;
CREATE INDEX idx_personas_project ON personas(project_id, status);
CREATE INDEX idx_inventory_project ON inventories(project_id, owner_type, owner_id);
CREATE INDEX idx_outline_tree ON outlines(project_id, parent_id, sort_order);
CREATE INDEX idx_scene_history ON scene_contents(scene_outline_id, version DESC);
CREATE INDEX idx_ai_task_status ON ai_tasks(project_id, status, created_at);
CREATE INDEX idx_candidate_task ON ai_candidates(task_id, resolution);
CREATE INDEX idx_audit_entity ON audit_events(project_id, entity_type, entity_id, created_at DESC);

CREATE VIRTUAL TABLE manuscript_fts USING fts5(
  scene_content_id UNINDEXED,
  project_id UNINDEXED,
  body,
  tokenize = 'trigram'
);

UPDATE app_meta
SET value = '2', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE key = 'schema_version';

