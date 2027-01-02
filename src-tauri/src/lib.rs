mod db;
#[cfg(any(target_os = "windows", test))]
mod file_assoc;
mod library;
mod models;
mod updater;

use std::path::Path;
use std::sync::Mutex;

use tauri::{ipc::Response, Emitter, Manager, State};

use crate::db::Database;
use crate::models::{AppInfo, Book, BookInput, BookPatch, Bookmark, PageMarks, Shelf};

struct PendingOpenFiles(Mutex<Vec<String>>);

impl PendingOpenFiles {
    fn new(paths: Vec<String>) -> Self {
        Self(Mutex::new(paths))
    }

    fn take(&self) -> Vec<String> {
        let mut guard = self.0.lock().unwrap_or_else(|e| e.into_inner());
        std::mem::take(&mut *guard)
    }
}

fn extract_open_file_paths<I, S>(args: I) -> Vec<String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter()
        .filter_map(|arg| {
            let s = arg.as_ref();
            if s.is_empty() || s.starts_with('-') {
                return None;
            }
            let path = Path::new(s);
            let is_supported = path
                .extension()
                .and_then(|ext| ext.to_str())
                .map(|ext| ext.eq_ignore_ascii_case("pdf") || ext.eq_ignore_ascii_case("epub"))
                .unwrap_or(false);
            if is_supported && path.is_file() {
                Some(s.to_string())
            } else {
                None
            }
        })
        .collect()
}

#[tauri::command]
fn take_pending_open_files(state: State<'_, PendingOpenFiles>) -> Vec<String> {
    state.take()
}

fn validate_external_url(url: &str) -> Result<&str, String> {
    let trimmed = url.trim();
    if trimmed.starts_with("https://") || trimmed.starts_with("http://") {
        Ok(trimmed)
    } else {
        Err("only http(s) URLs are allowed".to_string())
    }
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let url = validate_external_url(&url)?;
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", url])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("failed to open URL: {e}"))?;
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(url)
            .spawn()
            .map_err(|e| format!("failed to open URL: {e}"))?;
        return Ok(());
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(url)
            .spawn()
            .map_err(|e| format!("failed to open URL: {e}"))?;
        return Ok(());
    }
    #[allow(unreachable_code)]
    Err("opening external URLs is not supported on this platform".to_string())
}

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

    let mut builder = tauri::Builder::default();

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    let window_state_flags = tauri_plugin_window_state::StateFlags::SIZE
        | tauri_plugin_window_state::StateFlags::POSITION
        | tauri_plugin_window_state::StateFlags::MAXIMIZED;

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        // Remember the window's size, position and maximized state between
        // launches; the size in tauri.conf.json is only the first-launch
        // default. Without this the window always reopened at 1280x840.
        builder = builder.plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(window_state_flags)
                .build(),
        );
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
            let paths = extract_open_file_paths(argv.into_iter().skip(1));
            if !paths.is_empty() {
                let _ = app.emit("open-external-files", &paths);
            }
        }));
    }

    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .setup(move |app| {
            let initial_open_files = extract_open_file_paths(std::env::args().skip(1));
            app.manage(PendingOpenFiles::new(initial_open_files));

            let app_data_dir = app
                .path()
                .app_data_dir()
                .expect("failed to resolve app data dir");
            let db_path = app_data_dir.join("your-ketab.sqlite");
            let database = Database::open(&db_path).expect("failed to initialize SQLite database");
            app.manage(database);

            #[cfg(target_os = "windows")]
            {
                file_assoc::register_windows_file_associations();

                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.with_webview(|webview| unsafe {
                        use webview2_com::Microsoft::Web::WebView2::Win32::{
                            ICoreWebView2Settings3, ICoreWebView2Settings5,
                        };
                        use windows_core::Interface;
                        if let Ok(core) = webview.controller().CoreWebView2() {
                            if let Ok(settings) = core.Settings() {
                                if let Ok(settings3) = settings.cast::<ICoreWebView2Settings3>() {
                                    let _ = settings3.SetAreBrowserAcceleratorKeysEnabled(false);
                                }
                                if let Ok(settings5) = settings.cast::<ICoreWebView2Settings5>() {
                                    let _ = settings5.SetIsPinchZoomEnabled(false);
                                }
                            }
                        }
                    });
                }
            }

            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            if let Some(window) = app.get_webview_window("main") {
                use tauri_plugin_window_state::WindowExt;
                let _ = window.restore_state(window_state_flags);
                let _ = window.show();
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
            take_pending_open_files,
            open_external_url,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Your Ketab");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn extract_open_file_paths_filters_valid_pdf_and_epub() {
        let dir = std::env::temp_dir().join(format!(
            "your_ketab_open_paths_test_{}",
            uuid::Uuid::new_v4()
        ));
        fs::create_dir_all(&dir).expect("create temp test dir");

        let pdf_path = dir.join("book.pdf");
        let upper_pdf_path = dir.join("UPPER.PDF");
        let epub_path = dir.join("novel.epub");
        let mixed_epub_path = dir.join("Story.Epub");
        let txt_path = dir.join("notes.txt");
        let missing_pdf_path = dir.join("does-not-exist.pdf");
        let subdir_pdf = dir.join("folder.pdf");

        fs::write(&pdf_path, b"%PDF-1.4").unwrap();
        fs::write(&upper_pdf_path, b"%PDF-1.4").unwrap();
        fs::write(&epub_path, b"PK").unwrap();
        fs::write(&mixed_epub_path, b"PK").unwrap();
        fs::write(&txt_path, b"hello").unwrap();
        fs::create_dir_all(&subdir_pdf).unwrap();

        let args = vec![
            "--devtools".to_string(),
            "-v".to_string(),
            "".to_string(),
            pdf_path.to_string_lossy().into_owned(),
            upper_pdf_path.to_string_lossy().into_owned(),
            epub_path.to_string_lossy().into_owned(),
            mixed_epub_path.to_string_lossy().into_owned(),
            txt_path.to_string_lossy().into_owned(),
            missing_pdf_path.to_string_lossy().into_owned(),
            subdir_pdf.to_string_lossy().into_owned(),
        ];

        let extracted = extract_open_file_paths(args);
        assert_eq!(
            extracted,
            vec![
                pdf_path.to_string_lossy().into_owned(),
                upper_pdf_path.to_string_lossy().into_owned(),
                epub_path.to_string_lossy().into_owned(),
                mixed_epub_path.to_string_lossy().into_owned(),
            ]
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn pending_open_files_drains_once() {
        let pending = PendingOpenFiles::new(vec![
            "/tmp/first.pdf".to_string(),
            "/tmp/second.epub".to_string(),
        ]);

        assert_eq!(
            pending.take(),
            vec!["/tmp/first.pdf".to_string(), "/tmp/second.epub".to_string()]
        );
        assert!(pending.take().is_empty());
    }

    #[test]
    fn validate_external_url_allows_only_http_schemes() {
        assert_eq!(
            validate_external_url(" https://github.com/Mohaythem/your-ketab/releases "),
            Ok("https://github.com/Mohaythem/your-ketab/releases")
        );
        assert_eq!(
            validate_external_url("http://example.com/notes"),
            Ok("http://example.com/notes")
        );
        assert!(validate_external_url("file:///C:/Windows/System32/calc.exe").is_err());
        assert!(validate_external_url("javascript:alert(1)").is_err());
        assert!(validate_external_url("").is_err());
    }
}
