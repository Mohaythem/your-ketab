use serde::{Deserialize, Deserializer, Serialize};

fn default_format() -> String {
    "pdf".to_string()
}

fn default_page_count() -> i64 {
    1
}

fn default_aspect() -> f64 {
    0.707
}

fn default_spine_color() -> String {
    "#3d4f5f".to_string()
}

fn deserialize_double_option<'de, T, D>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: Deserializer<'de>,
{
    Deserialize::deserialize(deserializer).map(Some)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub name: String,
    pub version: String,
    pub platform: String,
    pub arch: String,
    pub db_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Shelf {
    pub id: String,
    pub name: String,
    pub sort_order: i64,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Book {
    pub id: String,
    pub title: String,
    pub author: String,
    pub file_path: String,
    pub format: String,
    pub page_count: i64,
    pub current_page: i64,
    pub aspect: f64,
    pub spine_color: String,
    pub shelf_id: Option<String>,
    pub cover_data: Option<String>,
    pub rtl: bool,
    pub added_at: i64,
    pub last_opened_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookInput {
    pub title: String,
    #[serde(default)]
    pub author: String,
    pub file_path: String,
    #[serde(default = "default_format")]
    pub format: String,
    #[serde(default = "default_page_count")]
    pub page_count: i64,
    #[serde(default = "default_aspect")]
    pub aspect: f64,
    #[serde(default = "default_spine_color")]
    pub spine_color: String,
    pub shelf_id: Option<String>,
    pub cover_data: Option<String>,
    #[serde(default)]
    pub rtl: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookPatch {
    pub title: Option<String>,
    pub author: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub shelf_id: Option<Option<String>>,
    pub page_count: Option<i64>,
    pub current_page: Option<i64>,
    pub aspect: Option<f64>,
    pub spine_color: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub cover_data: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub last_opened_at: Option<Option<i64>>,
    pub rtl: Option<bool>,
}

#[allow(dead_code)]
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bookmark {
    pub id: String,
    pub book_id: String,
    pub page: i64,
    pub label: String,
    pub created_at: i64,
}

#[allow(dead_code)]
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageMarks {
    pub book_id: String,
    pub page: i64,
    pub strokes_json: String,
    pub updated_at: i64,
}
