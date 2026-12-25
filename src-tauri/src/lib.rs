mod db;
mod library;
mod models;
mod updater;

use std::path::Path;

use tauri::{ipc::Response, Manager, State};

use crate::db::Database;
use crate::models::{AppInfo, Book, BookInput, BookPatch, Bookmark, PageMarks, Shelf};

#[tauri::command]
fn get_app_info(db: State<'_, Database>) -> AppInfo {
    AppInfo {
        name: "Your Ketab".to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        platform: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        db_path: db.path_string(),
    }
}

#[tauri::command]
fn list_shelves(db: State<'_, Database>) -> Result<Vec<Shelf>, String> {
    db.list_shelves().map_err(|e| e.to_string())
}

#[tauri::command]
fn create_shelf(db: State<'_, Database>, name: String) -> Result<Shelf, String> {
    db.create_shelf(&name).map_err(|e| e.to_string())
}

#[tauri::command]
fn delete_shelf(db: State<'_, Database>, id: String) -> Result<(), String> {
    db.delete_shelf(&id).map_err(|e| e.to_string())
}

#[tauri::command]
fn list_books(db: State<'_, Database>) -> Result<Vec<Book>, String> {
    db.list_books().map_err(|e| e.to_string())
}

#[tauri::command]
fn add_book(db: State<'_, Database>, input: BookInput) -> Result<Book, String> {
    db.add_book(input).map_err(|e| e.to_string())
}

#[tauri::command]
fn update_book(db: State<'_, Database>, id: String, patch: BookPatch) -> Result<Book, String> {
    db.update_book(&id, patch).map_err(|e| e.to_string())
}

#[tauri::command]
fn delete_book(db: State<'_, Database>, id: String) -> Result<(), String> {
    db.delete_book(&id).map_err(|e| e.to_string())
}

#[tauri::command]
fn scan_pdf_folder(folder_path: String) -> Result<Vec<String>, String> {
    library::scan_pdf_folder(Path::new(&folder_path)).map_err(|e| e.to_string())
}

#[tauri::command]
fn scan_book_folder(folder_path: String) -> Result<Vec<String>, String> {
    library::scan_book_folder(Path::new(&folder_path)).map_err(|e| e.to_string())
}

#[tauri::command]
fn read_file_bytes(file_path: String) -> Result<Response, String> {
    let bytes = library::read_file_bytes(Path::new(&file_path)).map_err(|e| e.to_string())?;
    Ok(Response::new(bytes))
}

#[tauri::command]
fn write_file_bytes(file_path: String, bytes: Vec<u8>) -> Result<(), String> {
    library::write_file_bytes(Path::new(&file_path), &bytes).map_err(|e| e.to_string())
}

#[tauri::command]
fn get_page_marks(db: State<'_, Database>, book_id: String, page: i64) -> Result<String, String> {
    db.get_page_marks(&book_id, page).map_err(|e| e.to_string())
}

#[tauri::command]
fn save_page_marks(
    db: State<'_, Database>,
    book_id: String,
    page: i64,
    strokes_json: String,
) -> Result<(), String> {
    db.save_page_marks(&book_id, page, &strokes_json)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn list_book_marks(db: State<'_, Database>, book_id: String) -> Result<Vec<PageMarks>, String> {
    db.list_book_marks(&book_id).map_err(|e| e.to_string())
}

#[tauri::command]
fn list_bookmarks(db: State<'_, Database>, book_id: String) -> Result<Vec<Bookmark>, String> {
    db.list_bookmarks(&book_id).map_err(|e| e.to_string())
}

#[tauri::command]
fn add_bookmark(
    db: State<'_, Database>,
    book_id: String,
    page: i64,
    label: String,
) -> Result<Bookmark, String> {
    db.add_bookmark(&book_id, page, &label)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn delete_bookmark(db: State<'_, Database>, id: String) -> Result<(), String> {
    db.delete_bookmark(&id).map_err(|e| e.to_string())
}

#[tauri::command]
fn get_setting(db: State<'_, Database>, key: String) -> Result<Option<String>, String> {
    db.get_setting(&key).map_err(|e| e.to_string())
}

#[tauri::command]
fn set_setting(db: State<'_, Database>, key: String, value: String) -> Result<(), String> {
    db.set_setting(&key, &value).map_err(|e| e.to_string())
}

#[tauri::command]
async fn check_for_update() -> Result<updater::UpdateCheckResult, String> {
    updater::check_for_update().await
}

#[tauri::command]
async fn install_update(app: tauri::AppHandle) -> Result<String, String> {
    updater::install_update(app).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    updater::cleanup_old_binary();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .setup(|app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .expect("failed to resolve app data dir");
            let db_path = app_data_dir.join("your-ketab.sqlite");
            let database = Database::open(&db_path).expect("failed to initialize SQLite database");
            app.manage(database);

            #[cfg(target_os = "windows")]
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.with_webview(|webview| unsafe {
                    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings3;
                    use windows_core::Interface;
                    if let Ok(core) = webview.controller().CoreWebView2() {
                        if let Ok(settings) = core.Settings() {
                            if let Ok(settings3) = settings.cast::<ICoreWebView2Settings3>() {
                                let _ = settings3.SetIsPinchZoomEnabled(false);
                            }
                        }
                    }
                });
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_app_info,
            list_shelves,
            create_shelf,
            delete_shelf,
            list_books,
            add_book,
            update_book,
            delete_book,
            scan_pdf_folder,
            scan_book_folder,
            read_file_bytes,
            write_file_bytes,
            get_page_marks,
            save_page_marks,
            list_book_marks,
            list_bookmarks,
            add_bookmark,
            delete_bookmark,
            get_setting,
            set_setting,
            check_for_update,
            install_update,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Your Ketab");
}
