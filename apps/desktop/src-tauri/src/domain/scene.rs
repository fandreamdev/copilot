use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PersistedScene {
    pub scene_id: String,
    pub content_json: serde_json::Value,
    pub plain_text: String,
    pub version: i64,
    pub content_hash: String,
    pub saved_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SaveSceneRequest {
    pub scene_id: String,
    pub content_json: serde_json::Value,
    pub plain_text: String,
    pub expected_version: i64,
    pub content_hash: String,
}

#[derive(Debug, thiserror::Error, Serialize)]
#[serde(tag = "code", content = "message")]
pub enum SceneError {
    #[error("scene version changed; reload before saving")]
    VersionConflict,
    #[error("content hash does not match the supplied text")]
    HashMismatch,
    #[error("scene was not found")]
    NotFound,
    #[error("local storage operation failed")]
    Storage,
}
