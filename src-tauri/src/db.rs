use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection, OptionalExtension, Row};
use thiserror::Error;
use uuid::Uuid;

use crate::models::{Book, BookInput, BookPatch, Bookmark, PageMarks, Shelf};

#[derive(Debug, Error)]
pub enum DbError {
    #[error("SQLite error: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("Database lock poisoned")]
    LockPoisoned,
    #[error("Invalid input: {0}")]
    InvalidInput(String),
    #[error("Record not found: {0}")]
    NotFound(String),
}

pub struct Database {
    conn: Mutex<Connection>,
    path: PathBuf,
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn row_to_book(row: &Row<'_>) -> rusqlite::Result<Book> {
    Ok(Book {
        id: row.get(0)?,
        title: row.get(1)?,
        author: row.get(2)?,
        file_path: row.get(3)?,
        format: row.get(4)?,
        page_count: row.get(5)?,
        current_page: row.get(6)?,
        aspect: row.get(7)?,
        spine_color: row.get(8)?,
        shelf_id: row.get(9)?,
        cover_data: row.get(10)?,
        rtl: row.get::<_, i64>(11)? != 0,
        added_at: row.get(12)?,
        last_opened_at: row.get(13)?,
    })
}

const BOOK_SELECT_COLUMNS: &str =
    "id, title, author, file_path, format, page_count, current_page, aspect,
     spine_color, shelf_id, cover_data, rtl, added_at, last_opened_at";

impl Database {
    pub fn open(path: &Path) -> Result<Self, DbError> {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let conn = Connection::open(path)?;
        let db = Self {
            conn: Mutex::new(conn),
            path: path.to_path_buf(),
        };
        db.migrate()?;
        Ok(db)
    }

    #[cfg(test)]
    pub fn open_in_memory() -> Result<Self, DbError> {
        let conn = Connection::open_in_memory()?;
        let db = Self {
            conn: Mutex::new(conn),
            path: PathBuf::from(":memory:"),
        };
        db.migrate()?;
        Ok(db)
    }

    pub fn path_string(&self) -> String {
        self.path.to_string_lossy().to_string()
    }

    fn migrate(&self) -> Result<(), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS shelves (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                sort_order INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS books (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                author TEXT NOT NULL DEFAULT '',
                file_path TEXT NOT NULL UNIQUE,
                format TEXT NOT NULL DEFAULT 'pdf',
                page_count INTEGER NOT NULL DEFAULT 1,
                current_page INTEGER NOT NULL DEFAULT 1,
                aspect REAL NOT NULL DEFAULT 0.707,
                spine_color TEXT NOT NULL DEFAULT '#3d4f5f',
                shelf_id TEXT REFERENCES shelves(id) ON DELETE SET NULL,
                cover_data TEXT,
                rtl INTEGER NOT NULL DEFAULT 0,
                added_at INTEGER NOT NULL,
                last_opened_at INTEGER
            );

            CREATE TABLE IF NOT EXISTS marks (
                book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
                page INTEGER NOT NULL,
                strokes_json TEXT NOT NULL,
                updated_at INTEGER NOT NULL,
                PRIMARY KEY (book_id, page)
            );

            CREATE TABLE IF NOT EXISTS bookmarks (
                id TEXT PRIMARY KEY,
                book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
                page INTEGER NOT NULL,
                label TEXT NOT NULL DEFAULT '',
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_books_shelf ON books(shelf_id);
            CREATE INDEX IF NOT EXISTS idx_bookmarks_book ON bookmarks(book_id);
            ",
        )?;

        // Safe migration for pre-existing databases missing the cover_data column.
        let has_cover_data = {
            let mut stmt = conn.prepare("PRAGMA table_info(books)")?;
            let names = stmt
                .query_map([], |row| row.get::<_, String>(1))?
                .collect::<Result<Vec<_>, _>>()?;
            names.iter().any(|name| name == "cover_data")
        };
        if !has_cover_data {
            conn.execute("ALTER TABLE books ADD COLUMN cover_data TEXT", [])?;
        }

        // Seed a default shelf if none exist yet.
        let count: i64 = conn.query_row("SELECT COUNT(*) FROM shelves", [], |r| r.get(0))?;
        if count == 0 {
            conn.execute(
                "INSERT INTO shelves (id, name, sort_order, created_at) VALUES (?1, ?2, 0, ?3)",
                params!["default", "Library", now_ms()],
            )?;
        }
        Ok(())
    }

    pub fn list_shelves(&self) -> Result<Vec<Shelf>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let mut stmt = conn.prepare(
            "SELECT id, name, sort_order, created_at FROM shelves ORDER BY sort_order ASC, created_at ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(Shelf {
                id: row.get(0)?,
                name: row.get(1)?,
                sort_order: row.get(2)?,
                created_at: row.get(3)?,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>().map_err(DbError::from)
    }

    pub fn create_shelf(&self, name: &str) -> Result<Shelf, DbError> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err(DbError::InvalidInput(
                "Shelf name cannot be empty".to_string(),
            ));
        }

        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let next_order: i64 = conn.query_row(
            "SELECT COALESCE(MAX(sort_order), -1) + 1 FROM shelves",
            [],
            |r| r.get(0),
        )?;
        let shelf = Shelf {
            id: Uuid::new_v4().to_string(),
            name: trimmed.to_string(),
            sort_order: next_order,
            created_at: now_ms(),
        };
        conn.execute(
            "INSERT INTO shelves (id, name, sort_order, created_at) VALUES (?1, ?2, ?3, ?4)",
            params![shelf.id, shelf.name, shelf.sort_order, shelf.created_at],
        )?;
        Ok(shelf)
    }

    pub fn delete_shelf(&self, id: &str) -> Result<(), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        conn.execute("DELETE FROM shelves WHERE id = ?1", params![id])?;
        Ok(())
    }

    pub fn list_books(&self) -> Result<Vec<Book>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let sql = format!("SELECT {BOOK_SELECT_COLUMNS} FROM books ORDER BY added_at DESC");
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map([], row_to_book)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(DbError::from)
    }

    pub fn add_book(&self, input: BookInput) -> Result<Book, DbError> {
        let file_path = input.file_path.trim().to_string();
        if file_path.is_empty() {
            return Err(DbError::InvalidInput(
                "Book filePath cannot be empty".to_string(),
            ));
        }

        let title = input.title.trim().to_string();
        if title.is_empty() {
            return Err(DbError::InvalidInput(
                "Book title cannot be empty".to_string(),
            ));
        }

        let shelf_id = input.shelf_id.filter(|s| !s.trim().is_empty());
        let id = Uuid::new_v4().to_string();
        let added_at = now_ms();
        let page_count = input.page_count.max(1);
        let aspect = if input.aspect.is_finite() && input.aspect > 0.0 {
            input.aspect
        } else {
            0.707
        };

        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        conn.execute(
            "INSERT INTO books (
                id, title, author, file_path, format, page_count, current_page,
                aspect, spine_color, shelf_id, cover_data, rtl, added_at, last_opened_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, ?7, ?8, ?9, ?10, ?11, ?12, NULL)
            ON CONFLICT(file_path) DO UPDATE SET
                title = excluded.title,
                author = excluded.author,
                format = excluded.format,
                page_count = excluded.page_count,
                aspect = excluded.aspect,
                spine_color = excluded.spine_color,
                shelf_id = COALESCE(excluded.shelf_id, books.shelf_id),
                cover_data = COALESCE(excluded.cover_data, books.cover_data),
                rtl = excluded.rtl",
            params![
                id,
                title,
                input.author.trim(),
                file_path,
                input.format,
                page_count,
                aspect,
                input.spine_color,
                shelf_id,
                input.cover_data,
                if input.rtl { 1i64 } else { 0i64 },
                added_at,
            ],
        )?;

        let sql = format!("SELECT {BOOK_SELECT_COLUMNS} FROM books WHERE file_path = ?1");
        let book = conn.query_row(&sql, params![file_path], row_to_book)?;
        Ok(book)
    }

    pub fn update_book(&self, id: &str, patch: BookPatch) -> Result<Book, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let select_sql = format!("SELECT {BOOK_SELECT_COLUMNS} FROM books WHERE id = ?1");
        let existing: Option<Book> = conn
            .query_row(&select_sql, params![id], row_to_book)
            .optional()?;
        let mut book = existing.ok_or_else(|| DbError::NotFound(format!("book {id}")))?;

        if let Some(title) = patch.title {
            let trimmed = title.trim();
            if trimmed.is_empty() {
                return Err(DbError::InvalidInput(
                    "Book title cannot be empty".to_string(),
                ));
            }
            book.title = trimmed.to_string();
        }
        if let Some(author) = patch.author {
            book.author = author.trim().to_string();
        }
        if let Some(shelf_id) = patch.shelf_id {
            book.shelf_id = shelf_id.filter(|s| !s.trim().is_empty());
        }
        if let Some(page_count) = patch.page_count {
            book.page_count = page_count.max(1);
        }
        if let Some(current_page) = patch.current_page {
            book.current_page = current_page.max(1);
        }
        if let Some(aspect) = patch.aspect {
            if aspect.is_finite() && aspect > 0.0 {
                book.aspect = aspect;
            }
        }
        if let Some(spine_color) = patch.spine_color {
            book.spine_color = spine_color;
        }
        if let Some(cover_data) = patch.cover_data {
            book.cover_data = cover_data;
        }
        if let Some(last_opened_at) = patch.last_opened_at {
            book.last_opened_at = last_opened_at;
        }
        if let Some(rtl) = patch.rtl {
            book.rtl = rtl;
        }

        conn.execute(
            "UPDATE books SET
                title = ?2,
                author = ?3,
                shelf_id = ?4,
                page_count = ?5,
                current_page = ?6,
                aspect = ?7,
                spine_color = ?8,
                cover_data = ?9,
                last_opened_at = ?10,
                rtl = ?11
             WHERE id = ?1",
            params![
                book.id,
                book.title,
                book.author,
                book.shelf_id,
                book.page_count,
                book.current_page,
                book.aspect,
                book.spine_color,
                book.cover_data,
                book.last_opened_at,
                if book.rtl { 1i64 } else { 0i64 },
            ],
        )?;

        Ok(book)
    }

    pub fn delete_book(&self, id: &str) -> Result<(), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        conn.execute("DELETE FROM books WHERE id = ?1", params![id])?;
        Ok(())
    }

    pub fn get_setting(&self, key: &str) -> Result<Option<String>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let mut stmt = conn.prepare("SELECT value FROM settings WHERE key = ?1")?;
        let mut rows = stmt.query(params![key])?;
        if let Some(row) = rows.next()? {
            Ok(Some(row.get(0)?))
        } else {
            Ok(None)
        }
    }

    pub fn set_setting(&self, key: &str, value: &str) -> Result<(), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        conn.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )?;
        Ok(())
    }

    pub fn get_page_marks(&self, book_id: &str, page: i64) -> Result<String, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let json: Option<String> = conn
            .query_row(
                "SELECT strokes_json FROM marks WHERE book_id = ?1 AND page = ?2",
                params![book_id, page.max(1)],
                |row| row.get(0),
            )
            .optional()?;
        Ok(json.unwrap_or_else(|| "[]".to_string()))
    }

    pub fn save_page_marks(
        &self,
        book_id: &str,
        page: i64,
        strokes_json: &str,
    ) -> Result<(), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let safe_page = page.max(1);
        let trimmed = strokes_json.trim();
        if trimmed.is_empty() || trimmed == "[]" {
            conn.execute(
                "DELETE FROM marks WHERE book_id = ?1 AND page = ?2",
                params![book_id, safe_page],
            )?;
            return Ok(());
        }

        conn.execute(
            "INSERT INTO marks (book_id, page, strokes_json, updated_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(book_id, page) DO UPDATE SET
                strokes_json = excluded.strokes_json,
                updated_at = excluded.updated_at",
            params![book_id, safe_page, trimmed, now_ms()],
        )?;
        Ok(())
    }

    pub fn list_book_marks(&self, book_id: &str) -> Result<Vec<PageMarks>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let mut stmt = conn.prepare(
            "SELECT book_id, page, strokes_json, updated_at
             FROM marks
             WHERE book_id = ?1
             ORDER BY page ASC",
        )?;
        let rows = stmt.query_map(params![book_id], |row| {
            Ok(PageMarks {
                book_id: row.get(0)?,
                page: row.get(1)?,
                strokes_json: row.get(2)?,
                updated_at: row.get(3)?,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>().map_err(DbError::from)
    }

    pub fn list_bookmarks(&self, book_id: &str) -> Result<Vec<Bookmark>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let mut stmt = conn.prepare(
            "SELECT id, book_id, page, label, created_at
             FROM bookmarks
             WHERE book_id = ?1
             ORDER BY page ASC, created_at ASC",
        )?;
        let rows = stmt.query_map(params![book_id], |row| {
            Ok(Bookmark {
                id: row.get(0)?,
                book_id: row.get(1)?,
                page: row.get(2)?,
                label: row.get(3)?,
                created_at: row.get(4)?,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>().map_err(DbError::from)
    }

    pub fn add_bookmark(
        &self,
        book_id: &str,
        page: i64,
        label: &str,
    ) -> Result<Bookmark, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let bookmark = Bookmark {
            id: Uuid::new_v4().to_string(),
            book_id: book_id.to_string(),
            page: page.max(1),
            label: label.trim().to_string(),
            created_at: now_ms(),
        };
        conn.execute(
            "INSERT INTO bookmarks (id, book_id, page, label, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                bookmark.id,
                bookmark.book_id,
                bookmark.page,
                bookmark.label,
                bookmark.created_at
            ],
        )?;
        Ok(bookmark)
    }

    pub fn delete_bookmark(&self, id: &str) -> Result<(), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        conn.execute("DELETE FROM bookmarks WHERE id = ?1", params![id])?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_book_input(path: &str, shelf_id: Option<String>) -> BookInput {
        BookInput {
            title: "The Art of Reading".to_string(),
            author: "Jane Doe".to_string(),
            file_path: path.to_string(),
            format: "pdf".to_string(),
            page_count: 240,
            aspect: 0.72,
            spine_color: "#4a6b5d".to_string(),
            shelf_id,
            cover_data: Some("data:image/jpeg;base64,/9j/4AAQ".to_string()),
            rtl: false,
        }
    }

    #[test]
    fn initializes_default_shelf_and_settings() {
        let db = Database::open_in_memory().expect("open in-memory db");
        let shelves = db.list_shelves().expect("list shelves");
        assert_eq!(shelves.len(), 1);
        assert_eq!(shelves[0].name, "Library");

        let created = db.create_shelf("Favorites").expect("create shelf");
        assert_eq!(created.name, "Favorites");
        assert_eq!(db.list_shelves().unwrap().len(), 2);

        db.set_setting("theme", "warm").expect("set setting");
        assert_eq!(
            db.get_setting("theme").expect("get setting").as_deref(),
            Some("warm")
        );

        let books = db.list_books().expect("list books");
        assert!(books.is_empty());
    }

    #[test]
    fn crud_books_with_covers_and_patches() {
        let db = Database::open_in_memory().expect("open in-memory db");
        let shelf = db.create_shelf("Design").expect("create shelf");

        let added = db
            .add_book(sample_book_input("/books/art.pdf", Some(shelf.id.clone())))
            .expect("add book");
        assert_eq!(added.title, "The Art of Reading");
        assert_eq!(added.author, "Jane Doe");
        assert_eq!(added.page_count, 240);
        assert_eq!(added.current_page, 1);
        assert_eq!(added.shelf_id.as_deref(), Some(shelf.id.as_str()));
        assert_eq!(
            added.cover_data.as_deref(),
            Some("data:image/jpeg;base64,/9j/4AAQ")
        );

        // Partial update preserves untouched fields including cover_data
        let updated = db
            .update_book(
                &added.id,
                BookPatch {
                    current_page: Some(42),
                    last_opened_at: Some(Some(1_700_000_000_000)),
                    ..Default::default()
                },
            )
            .expect("update book");
        assert_eq!(updated.current_page, 42);
        assert_eq!(updated.last_opened_at, Some(1_700_000_000_000));
        assert_eq!(updated.cover_data, added.cover_data);
        assert_eq!(updated.shelf_id, added.shelf_id);

        // Explicit null clears cover_data and shelf_id
        let cleared = db
            .update_book(
                &added.id,
                BookPatch {
                    cover_data: Some(None),
                    shelf_id: Some(None),
                    title: Some("Revised Edition".to_string()),
                    ..Default::default()
                },
            )
            .expect("clear fields");
        assert_eq!(cleared.title, "Revised Edition");
        assert!(cleared.cover_data.is_none());
        assert!(cleared.shelf_id.is_none());

        // Re-adding same file_path upserts cleanly
        let upserted = db
            .add_book(sample_book_input("/books/art.pdf", Some(shelf.id.clone())))
            .expect("upsert book");
        assert_eq!(upserted.id, added.id);
        assert_eq!(db.list_books().unwrap().len(), 1);

        // Delete book
        db.delete_book(&added.id).expect("delete book");
        assert!(db.list_books().unwrap().is_empty());
    }

    #[test]
    fn deleting_shelf_nulls_book_shelf_id() {
        let db = Database::open_in_memory().expect("open in-memory db");
        let shelf = db.create_shelf("Temporary").expect("create shelf");
        let book = db
            .add_book(sample_book_input("/books/temp.pdf", Some(shelf.id.clone())))
            .expect("add book");
        assert_eq!(book.shelf_id.as_deref(), Some(shelf.id.as_str()));

        db.delete_shelf(&shelf.id).expect("delete shelf");
        let books = db.list_books().expect("list books");
        assert_eq!(books.len(), 1);
        assert!(books[0].shelf_id.is_none());
    }

    #[test]
    fn migrates_legacy_books_table_without_cover_data() {
        let temp_path =
            std::env::temp_dir().join(format!("your-ketab-migrate-{}.sqlite", Uuid::new_v4()));

        // Create legacy schema without cover_data column
        {
            let conn = Connection::open(&temp_path).expect("open legacy db");
            conn.execute_batch(
                "
                CREATE TABLE shelves (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    sort_order INTEGER NOT NULL DEFAULT 0,
                    created_at INTEGER NOT NULL
                );
                CREATE TABLE books (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    author TEXT NOT NULL DEFAULT '',
                    file_path TEXT NOT NULL UNIQUE,
                    format TEXT NOT NULL DEFAULT 'pdf',
                    page_count INTEGER NOT NULL DEFAULT 1,
                    current_page INTEGER NOT NULL DEFAULT 1,
                    aspect REAL NOT NULL DEFAULT 0.707,
                    spine_color TEXT NOT NULL DEFAULT '#3d4f5f',
                    shelf_id TEXT REFERENCES shelves(id) ON DELETE SET NULL,
                    rtl INTEGER NOT NULL DEFAULT 0,
                    added_at INTEGER NOT NULL,
                    last_opened_at INTEGER
                );
                INSERT INTO shelves (id, name, sort_order, created_at) VALUES ('default', 'Library', 0, 1);
                INSERT INTO books (id, title, author, file_path, added_at)
                VALUES ('b1', 'Legacy Book', 'Old Author', '/legacy.pdf', 100);
                ",
            )
            .expect("seed legacy schema");
        }

        // Opening via Database::open should safely add cover_data
        let db = Database::open(&temp_path).expect("migrate legacy db");
        let books = db.list_books().expect("list migrated books");
        assert_eq!(books.len(), 1);
        assert_eq!(books[0].title, "Legacy Book");
        assert!(books[0].cover_data.is_none());

        let updated = db
            .update_book(
                "b1",
                BookPatch {
                    cover_data: Some(Some("data:image/png;base64,abc".to_string())),
                    ..Default::default()
                },
            )
            .expect("update migrated book with cover");
        assert_eq!(
            updated.cover_data.as_deref(),
            Some("data:image/png;base64,abc")
        );

        let _ = std::fs::remove_file(&temp_path);
        let _ = std::fs::remove_file(temp_path.with_extension("sqlite-wal"));
        let _ = std::fs::remove_file(temp_path.with_extension("sqlite-shm"));
    }

    #[test]
    fn crud_page_marks_and_bookmarks_with_cascade_delete() {
        let db = Database::open_in_memory().expect("open in-memory db");
        let book = db
            .add_book(sample_book_input("/books/annotated.pdf", None))
            .expect("add book");

        // Marks start empty
        assert_eq!(db.get_page_marks(&book.id, 3).expect("get empty"), "[]");
        assert!(db.list_book_marks(&book.id).expect("list empty").is_empty());

        // Save and update marks on pages 3 and 7
        let strokes_p3 = r##"[{"id":"s1","tool":"pen","color":"#1a2233","width":2,"opacity":1,"points":[[0.1,0.2],[0.3,0.4]]}]"##;
        let strokes_p7 = r##"[{"id":"s2","tool":"yellow","color":"#f5dc52","width":14,"opacity":0.4,"points":[[0.2,0.5],[0.6,0.5]]}]"##;
        db.save_page_marks(&book.id, 3, strokes_p3)
            .expect("save p3");
        db.save_page_marks(&book.id, 7, strokes_p7)
            .expect("save p7");

        assert_eq!(db.get_page_marks(&book.id, 3).expect("get p3"), strokes_p3);
        let all_marks = db.list_book_marks(&book.id).expect("list marks");
        assert_eq!(all_marks.len(), 2);
        assert_eq!(all_marks[0].page, 3);
        assert_eq!(all_marks[1].page, 7);

        // Saving "[]" deletes the row cleanly
        db.save_page_marks(&book.id, 7, "[]").expect("clear p7");
        assert_eq!(db.list_book_marks(&book.id).expect("list after clear").len(), 1);

        // Bookmarks CRUD
        let bm2 = db
            .add_bookmark(&book.id, 12, " Chapter II ")
            .expect("add bm2");
        let bm1 = db
            .add_bookmark(&book.id, 3, "Opening Quote")
            .expect("add bm1");
        assert_eq!(bm2.label, "Chapter II");

        let bookmarks = db.list_bookmarks(&book.id).expect("list bookmarks");
        assert_eq!(bookmarks.len(), 2);
        assert_eq!(bookmarks[0].id, bm1.id);
        assert_eq!(bookmarks[1].id, bm2.id);

        db.delete_bookmark(&bm2.id).expect("delete bm2");
        assert_eq!(db.list_bookmarks(&book.id).expect("list after del").len(), 1);

        // Deleting the book cascades to both marks and bookmarks
        db.delete_book(&book.id).expect("delete book");
        assert!(db.list_book_marks(&book.id).expect("marks cascaded").is_empty());
        assert!(db.list_bookmarks(&book.id).expect("bookmarks cascaded").is_empty());
    }
}
