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

/// Recursively walks `folder_path` and returns sorted paths to all `.pdf` files
/// (case-insensitive). Skips symlinks to avoid directory loops and ignores
/// unreadable subdirectories.
pub fn scan_pdf_folder(folder_path: &Path) -> Result<Vec<String>, LibraryError> {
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

    let mut pdfs = Vec::new();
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
            } else if file_type.is_file() {
                let is_pdf = path
                    .extension()
                    .and_then(|ext| ext.to_str())
                    .map(|ext| ext.eq_ignore_ascii_case("pdf"))
                    .unwrap_or(false);
                if is_pdf {
                    pdfs.push(path.to_string_lossy().to_string());
                }
            }
        }
    }

    pdfs.sort();
    Ok(pdfs)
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
    fn scans_pdfs_recursively_and_ignores_non_pdfs() {
        let root = make_temp_dir();
        let nested = root.join("sub").join("deep");
        std::fs::create_dir_all(&nested).expect("create nested dirs");

        let p1 = root.join("alpha.pdf");
        let p2 = root.join("sub").join("Beta.PDF");
        let p3 = nested.join("gamma.Pdf");
        let ignored_txt = root.join("notes.txt");
        let ignored_md = nested.join("readme.md");

        std::fs::write(&p1, b"%PDF-1.4 alpha").unwrap();
        std::fs::write(&p2, b"%PDF-1.4 beta").unwrap();
        std::fs::write(&p3, b"%PDF-1.4 gamma").unwrap();
        std::fs::write(&ignored_txt, b"hello").unwrap();
        std::fs::write(&ignored_md, b"# title").unwrap();

        let found = scan_pdf_folder(&root).expect("scan folder");
        assert_eq!(found.len(), 3);
        assert!(found.contains(&p1.to_string_lossy().to_string()));
        assert!(found.contains(&p2.to_string_lossy().to_string()));
        assert!(found.contains(&p3.to_string_lossy().to_string()));

        // Verify sorted order
        let mut sorted = found.clone();
        sorted.sort();
        assert_eq!(found, sorted);

        // Verify read_file_bytes
        let bytes = read_file_bytes(&p1).expect("read bytes");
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
