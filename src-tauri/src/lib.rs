mod search;
mod store;

use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};

/// Serialises read-modify-write so two quick saves can't overwrite each other.
struct Lock(Mutex<()>);

fn open(app: &AppHandle) -> Result<store::Store, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(store::Store::new(dir))
}

// These are `async` so file work runs off the UI thread.
#[tauri::command]
async fn journal_load(app: AppHandle, lock: State<'_, Lock>) -> Result<store::Journal, String> {
    let _g = lock.0.lock().map_err(|e| e.to_string())?;
    Ok(open(&app)?.load())
}

#[tauri::command]
async fn journal_save_day(app: AppHandle, lock: State<'_, Lock>, date: String, mood: String, note: String) -> Result<(), String> {
    let _g = lock.0.lock().map_err(|e| e.to_string())?;
    open(&app)?.save_day(&date, &mood, &note)
}

#[tauri::command]
async fn image_add(app: AppHandle, lock: State<'_, Lock>, date: String, full: String, thumb: String) -> Result<String, String> {
    let _g = lock.0.lock().map_err(|e| e.to_string())?;
    open(&app)?.image_add(&date, &full, &thumb)
}

#[tauri::command]
async fn image_get(app: AppHandle, lock: State<'_, Lock>, id: String, thumb: bool) -> Result<String, String> {
    let _g = lock.0.lock().map_err(|e| e.to_string())?;
    open(&app)?.image_get(&id, thumb)
}

#[tauri::command]
async fn image_delete(app: AppHandle, lock: State<'_, Lock>, date: String, id: String) -> Result<(), String> {
    let _g = lock.0.lock().map_err(|e| e.to_string())?;
    open(&app)?.image_delete(&date, &id)
}

#[tauri::command]
async fn journal_search(app: AppHandle, lock: State<'_, Lock>, query: String) -> Result<Vec<search::Hit>, String> {
    let _g = lock.0.lock().map_err(|e| e.to_string())?;
    Ok(search::search(&open(&app)?.load(), &query))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default().manage(Lock(Mutex::new(())));
    // Phone lock (fingerprint, face, PIN or pattern) exists on mobile only.
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_biometric::init());
    builder
        .invoke_handler(tauri::generate_handler![
            journal_load,
            journal_save_day,
            image_add,
            image_get,
            image_delete,
            journal_search
        ])
        .run(tauri::generate_context!())
        .expect("error while running Journal");
}
