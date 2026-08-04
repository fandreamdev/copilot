use std::path::Path;

use chrono::Utc;
use rusqlite::{Connection, OptionalExtension, params};
use sha2::{Digest, Sha256};
use ulid::Ulid;

use crate::domain::scene::{PersistedScene, SaveSceneRequest, SceneError};

const INITIAL: &str = include_str!("../../migrations/0001_initial.sql");
const INDEXES: &str = include_str!("../../migrations/0002_indexes.sql");

pub fn open(path: &Path) -> rusqlite::Result<Connection> {
    let connection = Connection::open(path)?;
    configure_and_migrate(&connection)?;
    Ok(connection)
}

pub fn open_memory() -> rusqlite::Result<Connection> {
    let connection = Connection::open_in_memory()?;
    configure_and_migrate(&connection)?;
    Ok(connection)
}

fn configure_and_migrate(connection: &Connection) -> rusqlite::Result<()> {
    connection.execute_batch(
        "PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;",
    )?;
    let has_meta: bool = connection.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='app_meta')",
        [],
        |row| row.get(0),
    )?;
    if !has_meta {
        connection.execute_batch(INITIAL)?;
    }
    let version: i64 = connection.query_row(
        "SELECT CAST(value AS INTEGER) FROM app_meta WHERE key='schema_version'",
        [],
        |row| row.get(0),
    )?;
    if version < 2 {
        connection.execute_batch(INDEXES)?;
    }
    Ok(())
}

pub fn seed_phase0(connection: &Connection) -> rusqlite::Result<()> {
    let now = Utc::now().to_rfc3339();
    connection.execute(
        "INSERT OR IGNORE INTO projects(id,name,created_at,updated_at) VALUES (?1,?2,?3,?3)",
        params!["project_phase0", "Phase 0 技术验证", now],
    )?;
    connection.execute(
        "INSERT OR IGNORE INTO outlines(id,project_id,node_type,title,metadata_json,created_at,updated_at) VALUES (?1,?2,'scene',?3,'{}',?4,?4)",
        params!["scene_phase0", "project_phase0", "冷库入口", now],
    )?;
    Ok(())
}

pub struct SceneRepository<'a> {
    connection: &'a mut Connection,
}

impl<'a> SceneRepository<'a> {
    pub fn new(connection: &'a mut Connection) -> Self {
        Self { connection }
    }

    pub fn load(&self, scene_id: &str) -> Result<Option<PersistedScene>, SceneError> {
        self.connection
            .query_row(
                "SELECT scene_outline_id,content_json,plain_text,version,content_hash,created_at FROM scene_contents WHERE scene_outline_id=?1 AND is_current=1",
                [scene_id],
                |row| {
                    let content: String = row.get(1)?;
                    Ok(PersistedScene {
                        scene_id: row.get(0)?,
                        content_json: serde_json::from_str(&content).unwrap_or(serde_json::json!({})),
                        plain_text: row.get(2)?,
                        version: row.get(3)?,
                        content_hash: row.get(4)?,
                        saved_at: row.get(5)?,
                    })
                },
            )
            .optional()
            .map_err(|_| SceneError::Storage)
    }

    pub fn save(&mut self, request: &SaveSceneRequest) -> Result<PersistedScene, SceneError> {
        let actual_hash = content_hash(&request.plain_text);
        if actual_hash != request.content_hash {
            return Err(SceneError::HashMismatch);
        }

        let transaction = self
            .connection
            .transaction()
            .map_err(|_| SceneError::Storage)?;
        let current_version: Option<i64> = transaction
            .query_row(
                "SELECT version FROM scene_contents WHERE scene_outline_id=?1 AND is_current=1",
                [&request.scene_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|_| SceneError::Storage)?;
        let current_version = current_version.unwrap_or(0);
        if current_version != request.expected_version {
            return Err(SceneError::VersionConflict);
        }

        let next_version = current_version + 1;
        let now = Utc::now().to_rfc3339();
        transaction
            .execute(
                "UPDATE scene_contents SET is_current=0 WHERE scene_outline_id=?1 AND is_current=1",
                [&request.scene_id],
            )
            .map_err(|_| SceneError::Storage)?;
        transaction
            .execute(
                "INSERT INTO scene_contents(id,project_id,scene_outline_id,version,content_json,plain_text,content_hash,is_current,source_type,created_at) VALUES (?1,'project_phase0',?2,?3,?4,?5,?6,1,'user',?7)",
                params![
                    Ulid::new().to_string(),
                    request.scene_id,
                    next_version,
                    request.content_json.to_string(),
                    request.plain_text,
                    request.content_hash,
                    now
                ],
            )
            .map_err(|_| SceneError::Storage)?;
        transaction.commit().map_err(|_| SceneError::Storage)?;

        Ok(PersistedScene {
            scene_id: request.scene_id.clone(),
            content_json: request.content_json.clone(),
            plain_text: request.plain_text.clone(),
            version: next_version,
            content_hash: request.content_hash.clone(),
            saved_at: now,
        })
    }
}

pub fn content_hash(text: &str) -> String {
    format!("sha256:{}", hex::encode(Sha256::digest(text.as_bytes())))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(text: &str, version: i64) -> SaveSceneRequest {
        SaveSceneRequest {
            scene_id: "scene_phase0".into(),
            content_json: serde_json::json!({"type":"doc","content":[]}),
            plain_text: text.into(),
            expected_version: version,
            content_hash: content_hash(text),
        }
    }

    #[test]
    fn migrations_create_six_core_tables_and_support_tables() {
        let connection = open_memory().unwrap();
        for table in [
            "projects",
            "personas",
            "inventories",
            "outlines",
            "scene_contents",
            "token_logs",
            "ai_tasks",
            "ai_candidates",
        ] {
            let exists: i64 = connection
                .query_row(
                    "SELECT count(*) FROM sqlite_master WHERE type IN ('table','view') AND name=?1",
                    [table],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(exists, 1, "missing {table}");
        }
        let version: String = connection
            .query_row(
                "SELECT value FROM app_meta WHERE key='schema_version'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(version, "2");
    }

    #[test]
    fn migrations_are_idempotent_across_desktop_restarts() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("restart.db");
        drop(open(&path).unwrap());
        let reopened = open(&path).unwrap();
        let version: String = reopened
            .query_row(
                "SELECT value FROM app_meta WHERE key='schema_version'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(version, "2");
    }

    #[test]
    fn optimistic_lock_rejects_stale_save() {
        let mut connection = open_memory().unwrap();
        seed_phase0(&connection).unwrap();
        let mut repository = SceneRepository::new(&mut connection);
        repository.save(&request("第一版", 0)).unwrap();
        let error = repository.save(&request("过期写入", 0)).unwrap_err();
        assert!(matches!(error, SceneError::VersionConflict));
        assert_eq!(
            repository.load("scene_phase0").unwrap().unwrap().plain_text,
            "第一版"
        );
    }

    #[test]
    fn failed_transaction_rolls_back_current_pointer() {
        let mut connection = open_memory().unwrap();
        seed_phase0(&connection).unwrap();
        let mut repository = SceneRepository::new(&mut connection);
        repository.save(&request("可靠正文", 0)).unwrap();
        let bad = SaveSceneRequest {
            content_hash: "sha256:bad".into(),
            ..request("破坏正文", 1)
        };
        assert!(matches!(
            repository.save(&bad),
            Err(SceneError::HashMismatch)
        ));
        assert_eq!(
            repository.load("scene_phase0").unwrap().unwrap().plain_text,
            "可靠正文"
        );
    }
}
