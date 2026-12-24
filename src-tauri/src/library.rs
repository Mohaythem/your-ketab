use std::path::{Path, PathBuf};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum LibraryError {
    #[error("Path does not exist: {0}")]
    NotFound(String),
    #[error("Path is not a directory: {0}")]
    NotADirectory(String),
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
}

const SUPPORTED_BOOK_EXTENSIONS: &[&str] = &["pdf", "epub", "txt", "md"];

fn is_supported_book_path(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| {
            SUPPORTED_BOOK_EXTENSIONS
                .iter()
                .any(|allowed| ext.eq_ignore_ascii_case(allowed))
        })
        .unwrap_or(false)
}

/// Recursively walks `folder_path` and returns sorted paths to all supported book files
/// (`.pdf`, `.epub`, `.txt`, `.md`, case-insensitive). Skips symlinks to avoid directory
/// loops and ignores unreadable subdirectories.
pub fn scan_book_folder(folder_path: &Path) -> Result<Vec<String>, LibraryError> {
    if !folder_path.exists() {
        return Err(LibraryError::NotFound(
            folder_path.to_string_lossy().to_string(),
        ));
    }
    if !folder_path.is_dir() {
        return Err(LibraryError::NotADirectory(
            folder_path.to_string_lossy().to_string(),
        ));
    }

    let mut books = Vec::new();
    let mut stack: Vec<PathBuf> = vec![folder_path.to_path_buf()];

    while let Some(dir) = stack.pop() {
        let entries = match std::fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(_) => continue,
        };

        for entry in entries.flatten() {
            let file_type = match entry.file_type() {
                Ok(ft) => ft,
                Err(_) => continue,
            };

            // Avoid infinite recursion through symlinked directories.
            if file_type.is_symlink() {
                continue;
            }

            let path = entry.path();
            if file_type.is_dir() {
                stack.push(path);
            } else if file_type.is_file() && is_supported_book_path(&path) {
                books.push(path.to_string_lossy().to_string());
            }
        }
    }

    books.sort();
    Ok(books)
}

/// Backwards-compatible alias for `scan_book_folder`.
pub fn scan_pdf_folder(folder_path: &Path) -> Result<Vec<String>, LibraryError> {
    scan_book_folder(folder_path)
}

/// Reads the raw bytes of a file at `file_path`.
pub fn read_file_bytes(file_path: &Path) -> Result<Vec<u8>, LibraryError> {
    if !file_path.exists() {
        return Err(LibraryError::NotFound(
            file_path.to_string_lossy().to_string(),
        ));
    }
    Ok(std::fs::read(file_path)?)
}

/// Writes raw bytes to `file_path`, creating parent directories if needed.
pub fn write_file_bytes(file_path: &Path, bytes: &[u8]) -> Result<(), LibraryError> {
    if let Some(parent) = file_path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)?;
        }
    }
    std::fs::write(file_path, bytes)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    fn make_temp_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("your-ketab-test-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn scans_all_book_formats_recursively_and_ignores_other_files() {
        let root = make_temp_dir();
        let nested = root.join("sub").join("deep");
        std::fs::create_dir_all(&nested).expect("create nested dirs");

        let p_pdf = root.join("alpha.pdf");
        let p_epub = root.join("sub").join("Beta.EPUB");
        let p_txt = nested.join("notes.txt");
        let p_md = nested.join("essay.MD");
        let ignored_jpg = root.join("cover.jpg");
        let ignored_rs = nested.join("main.rs");

        std::fs::write(&p_pdf, b"%PDF-1.4 alpha").unwrap();
        std::fs::write(&p_epub, b"PK\x03\x04 epub").unwrap();
        std::fs::write(&p_txt, b"plain text").unwrap();
        std::fs::write(&p_md, b"# Markdown").unwrap();
        std::fs::write(&ignored_jpg, b"jpeg").unwrap();
        std::fs::write(&ignored_rs, b"fn main() {}").unwrap();

        let found = scan_pdf_folder(&root).expect("scan folder");
        assert_eq!(found.len(), 4);
        assert!(found.contains(&p_pdf.to_string_lossy().to_string()));
        assert!(found.contains(&p_epub.to_string_lossy().to_string()));
        assert!(found.contains(&p_txt.to_string_lossy().to_string()));
        assert!(found.contains(&p_md.to_string_lossy().to_string()));

        // Alias returns identical results
        assert_eq!(scan_book_folder(&root).expect("scan alias"), found);

        // Verify sorted order
        let mut sorted = found.clone();
        sorted.sort();
        assert_eq!(found, sorted);

        // Verify read_file_bytes
        let bytes = read_file_bytes(&p_pdf).expect("read bytes");
        assert_eq!(bytes, b"%PDF-1.4 alpha");

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn errors_on_invalid_paths() {
        let missing = std::env::temp_dir().join(format!("missing-{}", Uuid::new_v4()));
        assert!(scan_pdf_folder(&missing).is_err());
        assert!(read_file_bytes(&missing).is_err());

        let root = make_temp_dir();
        let file = root.join("single.pdf");
        std::fs::write(&file, b"%PDF-1.4").unwrap();
        assert!(matches!(
            scan_pdf_folder(&file),
            Err(LibraryError::NotADirectory(_))
        ));

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn writes_and_reads_file_bytes() {
        let root = make_temp_dir();
        let target = root.join("nested").join("exported.pdf");
        let payload = b"%PDF-1.7 annotated";

        write_file_bytes(&target, payload).expect("write bytes");
        let read_back = read_file_bytes(&target).expect("read back");
        assert_eq!(read_back, payload);

        let _ = std::fs::remove_dir_all(&root);
    }
}
