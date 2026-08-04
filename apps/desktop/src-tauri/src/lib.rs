pub mod application;
pub mod domain;
pub mod infrastructure;

use std::{collections::HashSet, fs, sync::Mutex};

use application::commands::{
    AppState, cancel_mock_stream, credential_exists, health, load_scene, remove_credential,
    replay_mock_stream, save_scene, start_mock_stream, store_credential,
};
use infrastructure::database::{open, seed_phase0};
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            fs::create_dir_all(&data_dir)?;
            let database = open(&data_dir.join("novel-copilot.db"))?;
            seed_phase0(&database)?;
            app.manage(AppState {
                database: Mutex::new(database),
                cancelled_tasks: Mutex::new(HashSet::new()),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            health,
            load_scene,
            save_scene,
            start_mock_stream,
            cancel_mock_stream,
            replay_mock_stream,
            store_credential,
            credential_exists,
            remove_credential
        ])
        .run(tauri::generate_context!())
        .expect("failed to run Novel-Copilot");
}

#[cfg(test)]
mod contract_tests {
    use serde_json::Value;

    #[test]
    fn contract_rust_accepts_shared_scene_fixture() {
        let schema: Value = serde_json::from_str(include_str!(
            "../../../../packages/contracts/schemas/editor-scene-block-v1.json"
        ))
        .unwrap();
        let fixture: Value = serde_json::from_str(include_str!(
            "../../../../packages/contracts/fixtures/editor-scene-block.valid.json"
        ))
        .unwrap();
        let validator = jsonschema::validator_for(&schema).unwrap();
        assert!(validator.is_valid(&fixture));
    }

    #[test]
    fn contract_rust_matches_ts_event_fixture_result() {
        let schema: Value = serde_json::from_str(include_str!(
            "../../../../packages/contracts/schemas/task-stream-event-v1.json"
        ))
        .unwrap();
        let valid: Value = serde_json::from_str(include_str!(
            "../../../../packages/contracts/fixtures/task-stream-event.valid.json"
        ))
        .unwrap();
        let invalid: Value = serde_json::from_str(include_str!(
            "../../../../packages/contracts/fixtures/task-stream-event.invalid.json"
        ))
        .unwrap();
        let validator = jsonschema::validator_for(&schema).unwrap();
        assert!(validator.is_valid(&valid));
        assert!(!validator.is_valid(&invalid));
    }
}
