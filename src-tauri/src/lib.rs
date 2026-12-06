mod store;

use std::{path::PathBuf, sync::Mutex};
use tauri::{AppHandle, Manager, State};

/// Serialises read-modify-write so two quick saves can't overwrite each other.
struct Lock(Mutex<()>);

fn journal_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("journal.json"))
}

#[tauri::command]
fn journal_load(app: AppHandle, lock: State<'_, Lock>) -> Result<store::Journal, String> {
    let _g = lock.0.lock().map_err(|e| e.to_string())?;
    Ok(store::load(&journal_path(&app)?))
}

#[tauri::command]
fn journal_save_day(
    app: AppHandle,
    lock: State<'_, Lock>,
    date: String,
    mood: String,
    note: String,
) -> Result<(), String> {
    let _g = lock.0.lock().map_err(|e| e.to_string())?;
    let path = journal_path(&app)?;
    let mut journal = store::load(&path);
    store::save_day(&mut journal, &date, &mood, &note)?;
    store::write(&path, &journal).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(Lock(Mutex::new(())))
        .invoke_handler(tauri::generate_handler![journal_load, journal_save_day])
        .run(tauri::generate_context!())
        .expect("error while running Journal");
}
