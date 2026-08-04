use std::{collections::HashSet, sync::Mutex, time::Duration};

use rusqlite::Connection;
use tauri::{State, ipc::Channel};

use crate::{
    domain::scene::{PersistedScene, SaveSceneRequest, SceneError},
    infrastructure::{
        credentials,
        database::{SceneRepository, content_hash},
        providers::{TaskStreamEvent, mock_events, reconnect},
    },
};

pub struct AppState {
    pub database: Mutex<Connection>,
    pub cancelled_tasks: Mutex<HashSet<String>>,
}

#[derive(serde::Serialize)]
pub struct HealthResponse {
    pub status: &'static str,
    pub schema_version: String,
    pub storage: &'static str,
}

#[tauri::command]
pub fn health(state: State<'_, AppState>) -> Result<HealthResponse, String> {
    let database = state.database.lock().map_err(|_| "storage lock failed")?;
    let version = database
        .query_row(
            "SELECT value FROM app_meta WHERE key='schema_version'",
            [],
            |row| row.get(0),
        )
        .map_err(|_| "schema version unavailable")?;
    Ok(HealthResponse {
        status: "ok",
        schema_version: version,
        storage: "sqlite-wal",
    })
}

#[tauri::command]
pub fn load_scene(
    scene_id: String,
    state: State<'_, AppState>,
) -> Result<Option<PersistedScene>, SceneError> {
    let mut database = state.database.lock().map_err(|_| SceneError::Storage)?;
    SceneRepository::new(&mut database).load(&scene_id)
}

#[tauri::command]
pub fn save_scene(
    request: SaveSceneRequest,
    state: State<'_, AppState>,
) -> Result<PersistedScene, SceneError> {
    if content_hash(&request.plain_text) != request.content_hash {
        return Err(SceneError::HashMismatch);
    }
    let mut database = state.database.lock().map_err(|_| SceneError::Storage)?;
    SceneRepository::new(&mut database).save(&request)
}

#[tauri::command]
pub async fn start_mock_stream(
    task_id: String,
    prompt: String,
    on_event: Channel<TaskStreamEvent>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let events = mock_events(
        &task_id,
        &format!("{prompt}门外传来急促的脚步声，主角握紧手电，没有贸然出声。"),
    );
    for event in events {
        let cancelled = state
            .cancelled_tasks
            .lock()
            .map_err(|_| "task state unavailable")?
            .contains(&task_id);
        if cancelled {
            let cancelled_event = TaskStreamEvent {
                id: event.id,
                event: "task.status".into(),
                task_id: task_id.clone(),
                trace_id: format!("trace_{task_id}"),
                timestamp: chrono::Utc::now().to_rfc3339(),
                payload: serde_json::json!({"status":"cancelled"}),
            };
            on_event
                .send(cancelled_event)
                .map_err(|_| "channel closed")?;
            return Ok(());
        }
        on_event.send(event).map_err(|_| "channel closed")?;
        tokio::time::sleep(Duration::from_millis(45)).await;
    }
    Ok(())
}

#[tauri::command]
pub fn cancel_mock_stream(task_id: String, state: State<'_, AppState>) -> Result<(), String> {
    state
        .cancelled_tasks
        .lock()
        .map_err(|_| "task state unavailable")?
        .insert(task_id);
    Ok(())
}

#[tauri::command]
pub fn replay_mock_stream(
    task_id: String,
    prompt: String,
    last_event_id: u64,
) -> Vec<TaskStreamEvent> {
    reconnect(
        &mock_events(
            &task_id,
            &format!("{prompt}门外传来急促的脚步声，主角握紧手电，没有贸然出声。"),
        ),
        last_event_id,
    )
}

#[tauri::command]
pub fn store_credential(provider: String, credential: String) -> Result<(), String> {
    credentials::store(&provider, &credential)
}

#[tauri::command]
pub fn credential_exists(provider: String) -> bool {
    credentials::exists(&provider)
}

#[tauri::command]
pub fn remove_credential(provider: String) -> Result<(), String> {
    credentials::remove(&provider)
}
