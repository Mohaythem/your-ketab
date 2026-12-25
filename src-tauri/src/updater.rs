use std::collections::HashMap;
use std::ffi::OsString;
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

use futures_util::StreamExt;
use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::Emitter;

pub const DEFAULT_FEED_URL: &str =
    "https://github.com/Mohaythem/your-ketab/releases/latest/download/latest.json";

pub const UPDATE_PROGRESS_EVENT: &str = "update-progress";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateManifest {
    pub version: String,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub pub_date: String,
    #[serde(default)]
    pub release_url: String,
    #[serde(default)]
    pub platforms: HashMap<String, PlatformAsset>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlatformAsset {
    pub sha256: String,
    pub size: u64,
    pub binary_url: String,
    #[serde(default)]
    pub installer_url: String,
    #[serde(default)]
    pub deltas: HashMap<String, DeltaPatch>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeltaPatch {
    pub url: String,
    pub size: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct UpdateCheckResult {
    pub status: String,
    pub current_version: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub latest_version: Option<String>,
    pub is_delta: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub download_size: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub full_size: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub release_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

impl UpdateCheckResult {
    fn error(current_version: &str, message: impl Into<String>) -> Self {
        Self {
            status: "error".to_string(),
            current_version: normalize_version(current_version).to_string(),
            latest_version: None,
            is_delta: false,
            download_size: None,
            full_size: None,
            notes: None,
            release_url: None,
            message: Some(message.into()),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct UpdateProgress {
    pub stage: String,
    pub downloaded: u64,
    pub total: u64,
}

/// Returns the manifest platform key for the current OS and CPU architecture
/// (e.g. `"windows-x86_64"`, `"linux-x86_64"`).
pub fn current_platform_key() -> String {
    let os = match std::env::consts::OS {
        "macos" => "darwin",
        other => other,
    };
    format!("{os}-{}", std::env::consts::ARCH)
}

/// Strips whitespace and an optional leading `v` / `V` prefix from a version string.
pub fn normalize_version(version: &str) -> &str {
    let trimmed = version.trim();
    trimmed
        .strip_prefix('v')
        .or_else(|| trimmed.strip_prefix('V'))
        .unwrap_or(trimmed)
}

/// Returns `true` if `latest` is strictly greater than `current` according to SemVer.
pub fn is_newer_version(current: &str, latest: &str) -> bool {
    let Ok(curr) = Version::parse(normalize_version(current)) else {
        return false;
    };
    let Ok(next) = Version::parse(normalize_version(latest)) else {
        return false;
    };
    next > curr
}

/// Computes the lowercase hex-encoded SHA-256 digest of `bytes`.
pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

/// Reconstructs a new binary from `old_bytes` and a zstd binary delta patch
/// created with `zstd --long=31 --patch-from=<old> <new>`.
pub fn apply_zstd_patch(old_bytes: &[u8], patch_bytes: &[u8]) -> Result<Vec<u8>, String> {
    let mut dctx = zstd::zstd_safe::DCtx::create();

    // Match `zstd --long=31` (2 GiB window on 64-bit, 1 GiB max on 32-bit).
    // Must be configured BEFORE attaching the prefix / starting decompression.
    let max_window_log = if cfg!(target_pointer_width = "64") {
        31
    } else {
        30
    };
    dctx.set_parameter(zstd::zstd_safe::DParameter::WindowLogMax(max_window_log))
        .map_err(|code| {
            format!(
                "Failed to configure zstd window log: {}",
                zstd::zstd_safe::get_error_name(code)
            )
        })?;

    // Exact mirror of `zstd --patch-from=<old>`: raw prefix reference rather than loadDictionary.
    dctx.ref_prefix(old_bytes).map_err(|code| {
        format!(
            "Failed to attach reference binary for zstd patch: {}",
            zstd::zstd_safe::get_error_name(code)
        )
    })?;

    let mut reconstructed = Vec::with_capacity(old_bytes.len());
    let mut in_buf = zstd::zstd_safe::InBuffer::around(patch_bytes);
    let mut chunk = vec![0u8; zstd::zstd_safe::DCtx::out_size().max(128 * 1024)];

    loop {
        let mut out_buf = zstd::zstd_safe::OutBuffer::around(&mut chunk);
        let remaining = dctx
            .decompress_stream(&mut out_buf, &mut in_buf)
            .map_err(|code| {
                format!(
                    "Failed to apply binary delta patch: {}",
                    zstd::zstd_safe::get_error_name(code)
                )
            })?;
        reconstructed.extend_from_slice(out_buf.as_slice());

        if remaining == 0 {
            if in_buf.pos() >= patch_bytes.len() {
                break;
            }
        } else if in_buf.pos() >= patch_bytes.len() && out_buf.pos() == 0 {
            return Err("Unexpected end of binary delta patch stream.".to_string());
        }
    }

    Ok(reconstructed)
}

fn non_empty(value: &str) -> Option<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_string())
    }
}

fn find_matching_delta<'a>(
    platform: &'a PlatformAsset,
    current_version: &str,
) -> Option<&'a DeltaPatch> {
    let normalized = normalize_version(current_version);
    platform
        .deltas
        .get(normalized)
        .or_else(|| platform.deltas.get(&format!("v{normalized}")))
}

/// Evaluates a fetched `UpdateManifest` against the running version and platform key.
pub fn evaluate_manifest(
    current_version: &str,
    platform_key: &str,
    manifest: &UpdateManifest,
) -> UpdateCheckResult {
    let current = normalize_version(current_version);
    let latest = normalize_version(&manifest.version);

    if !is_newer_version(current, latest) {
        return UpdateCheckResult {
            status: "up_to_date".to_string(),
            current_version: current.to_string(),
            latest_version: Some(latest.to_string()),
            is_delta: false,
            download_size: None,
            full_size: None,
            notes: non_empty(&manifest.notes),
            release_url: non_empty(&manifest.release_url),
            message: None,
        };
    }

    let Some(platform) = manifest.platforms.get(platform_key) else {
        return UpdateCheckResult::error(
            current,
            format!("No update package published for {platform_key}."),
        );
    };

    let (is_delta, download_size) = match find_matching_delta(platform, current) {
        Some(delta) => (true, delta.size),
        None => (false, platform.size),
    };

    UpdateCheckResult {
        status: "available".to_string(),
        current_version: current.to_string(),
        latest_version: Some(latest.to_string()),
        is_delta,
        download_size: Some(download_size),
        full_size: Some(platform.size),
        notes: non_empty(&manifest.notes),
        release_url: non_empty(&manifest.release_url),
        message: None,
    }
}

fn build_http_client(timeout_secs: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent(format!("your-ketab/{}", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(timeout_secs))
        .build()
        .map_err(|e| format!("Failed to initialize HTTP client: {e}"))
}

async fn fetch_manifest(client: &reqwest::Client, feed_url: &str) -> Result<UpdateManifest, String> {
    let response = client
        .get(feed_url)
        .send()
        .await
        .map_err(|e| format!("Could not reach update server: {e}"))?;

    let status = response.status();
    if status == reqwest::StatusCode::NOT_FOUND {
        return Err("No published release manifest found yet.".to_string());
    }
    if !status.is_success() {
        return Err(format!("Update server returned HTTP {}", status.as_u16()));
    }

    response
        .json::<UpdateManifest>()
        .await
        .map_err(|e| format!("Invalid update manifest: {e}"))
}

fn emit_progress(app: &tauri::AppHandle, stage: &str, downloaded: u64, total: u64) {
    let _ = app.emit(
        UPDATE_PROGRESS_EVENT,
        UpdateProgress {
            stage: stage.to_string(),
            downloaded,
            total,
        },
    );
}

async fn download_with_progress(
    client: &reqwest::Client,
    url: &str,
    expected_size: u64,
    app: &tauri::AppHandle,
) -> Result<Vec<u8>, String> {
    let response = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("Download failed: {e}"))?;

    let status = response.status();
    if !status.is_success() {
        return Err(format!("Asset download failed with HTTP {}", status.as_u16()));
    }

    let total = response.content_length().unwrap_or(expected_size);
    let mut bytes = Vec::with_capacity(usize::try_from(total).unwrap_or(0));
    let mut downloaded: u64 = 0;
    let mut last_emitted: u64 = 0;

    emit_progress(app, "downloading", 0, total);

    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| format!("Download interrupted: {e}"))?;
        bytes.extend_from_slice(&chunk);
        downloaded = downloaded.saturating_add(chunk.len() as u64);

        if downloaded.saturating_sub(last_emitted) >= 32 * 1024
            || (total > 0 && downloaded >= total)
        {
            emit_progress(app, "downloading", downloaded, total);
            last_emitted = downloaded;
        }
    }

    if downloaded != last_emitted {
        emit_progress(app, "downloading", downloaded, total.max(downloaded));
    }

    Ok(bytes)
}

fn append_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut os: OsString = path.as_os_str().to_os_string();
    os.push(suffix);
    PathBuf::from(os)
}

/// Safely replaces `exe_path` with `new_bytes` in-place using a staged sibling file
/// and atomic rename (with rollback on Windows if the swap fails).
pub fn replace_executable_atomic(exe_path: &Path, new_bytes: &[u8]) -> Result<(), String> {
    if new_bytes.is_empty() {
        return Err("Refusing to install an empty binary.".to_string());
    }

    let staged_path = append_suffix(exe_path, ".new");
    let _ = fs::remove_file(&staged_path);

    let mut staged_file = File::create(&staged_path).map_err(|e| {
        format!(
            "Cannot write staged update to {}: {e}. Download the latest installer from the release page.",
            staged_path.display()
        )
    })?;
    staged_file
        .write_all(new_bytes)
        .and_then(|()| staged_file.sync_all())
        .map_err(|e| {
            let _ = fs::remove_file(&staged_path);
            format!("Failed to write staged update binary: {e}")
        })?;
    drop(staged_file);

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&staged_path, fs::Permissions::from_mode(0o755)).map_err(|e| {
            let _ = fs::remove_file(&staged_path);
            format!("Failed to set executable permissions on update binary: {e}")
        })?;
    }

    #[cfg(target_os = "windows")]
    {
        let backup_path = append_suffix(exe_path, ".old");
        let _ = fs::remove_file(&backup_path);

        // Windows permits renaming a running executable on the same volume.
        fs::rename(exe_path, &backup_path).map_err(|e| {
            let _ = fs::remove_file(&staged_path);
            format!("Failed to stage running executable for replacement: {e}")
        })?;

        if let Err(err) = fs::rename(&staged_path, exe_path) {
            let _ = fs::rename(&backup_path, exe_path);
            let _ = fs::remove_file(&staged_path);
            return Err(format!("Failed to swap updated executable into place: {err}"));
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        fs::rename(&staged_path, exe_path).map_err(|e| {
            let _ = fs::remove_file(&staged_path);
            format!("Failed to replace executable: {e}")
        })?;
    }

    Ok(())
}

/// Silently removes leftover `.old` / `.new` update files beside the running executable.
pub fn cleanup_old_binary() {
    let Ok(exe_path) = std::env::current_exe() else {
        return;
    };
    cleanup_sidecars_for(&exe_path);
}

fn cleanup_sidecars_for(exe_path: &Path) {
    let new_path = append_suffix(exe_path, ".new");
    let _ = fs::remove_file(&new_path);

    let old_path = append_suffix(exe_path, ".old");
    if old_path.exists() && fs::remove_file(&old_path).is_err() {
        // On Windows the previous process may take a few milliseconds to release its handle.
        std::thread::spawn(move || {
            for _ in 0..3 {
                std::thread::sleep(Duration::from_millis(500));
                if fs::remove_file(&old_path).is_ok() || !old_path.exists() {
                    break;
                }
            }
        });
    }
}

pub async fn check_for_update() -> Result<UpdateCheckResult, String> {
    let current_version = env!("CARGO_PKG_VERSION");
    let client = match build_http_client(20) {
        Ok(client) => client,
        Err(err) => return Ok(UpdateCheckResult::error(current_version, err)),
    };

    match fetch_manifest(&client, DEFAULT_FEED_URL).await {
        Ok(manifest) => Ok(evaluate_manifest(
            current_version,
            &current_platform_key(),
            &manifest,
        )),
        Err(err) => Ok(UpdateCheckResult::error(current_version, err)),
    }
}

async fn try_apply_delta(
    client: &reqwest::Client,
    delta: &DeltaPatch,
    expected_full_size: u64,
    expected_binary_sha: &str,
    current_exe: &Path,
    app: &tauri::AppHandle,
) -> Result<Vec<u8>, String> {
    let patch_bytes = download_with_progress(client, &delta.url, delta.size, app).await?;

    emit_progress(
        app,
        "verifying",
        patch_bytes.len() as u64,
        patch_bytes.len() as u64,
    );
    let actual_patch_sha = sha256_hex(&patch_bytes);
    let expected_patch_sha = delta.sha256.trim().to_ascii_lowercase();
    if actual_patch_sha != expected_patch_sha {
        return Err("Delta patch SHA-256 verification failed.".to_string());
    }

    emit_progress(app, "patching", 0, expected_full_size);
    let exe_for_patch = current_exe.to_path_buf();
    let reconstructed = tauri::async_runtime::spawn_blocking(move || {
        let old_bytes = fs::read(&exe_for_patch)
            .map_err(|e| format!("Failed to read running executable for patching: {e}"))?;
        apply_zstd_patch(&old_bytes, &patch_bytes)
    })
    .await
    .map_err(|e| format!("Binary delta patch task failed: {e}"))??;

    emit_progress(
        app,
        "verifying",
        reconstructed.len() as u64,
        reconstructed.len() as u64,
    );
    if sha256_hex(&reconstructed) != expected_binary_sha {
        return Err("Reconstructed binary SHA-256 verification failed.".to_string());
    }
    Ok(reconstructed)
}

async fn download_full_binary(
    client: &reqwest::Client,
    platform: &PlatformAsset,
    expected_binary_sha: &str,
    app: &tauri::AppHandle,
) -> Result<Vec<u8>, String> {
    let downloaded =
        download_with_progress(client, &platform.binary_url, platform.size, app).await?;

    emit_progress(
        app,
        "verifying",
        downloaded.len() as u64,
        downloaded.len() as u64,
    );
    if sha256_hex(&downloaded) != expected_binary_sha {
        return Err("Downloaded binary SHA-256 verification failed.".to_string());
    }
    Ok(downloaded)
}

pub async fn install_update(app: tauri::AppHandle) -> Result<String, String> {
    let current_version = env!("CARGO_PKG_VERSION");
    emit_progress(&app, "checking", 0, 0);

    let client = build_http_client(300)?;
    let manifest = fetch_manifest(&client, DEFAULT_FEED_URL).await?;
    let latest_version = normalize_version(&manifest.version).to_string();

    if !is_newer_version(current_version, &latest_version) {
        return Err(format!("Already running the latest version (v{current_version})."));
    }

    let platform_key = current_platform_key();
    let platform = manifest
        .platforms
        .get(&platform_key)
        .ok_or_else(|| format!("No update binary published for {platform_key}."))?;

    let current_exe = std::env::current_exe()
        .map_err(|e| format!("Could not resolve current executable path: {e}"))?;

    let expected_binary_sha = platform.sha256.trim().to_ascii_lowercase();
    let new_binary = if let Some(delta) = find_matching_delta(platform, current_version) {
        match try_apply_delta(
            &client,
            delta,
            platform.size,
            &expected_binary_sha,
            &current_exe,
            &app,
        )
        .await
        {
            Ok(reconstructed) => reconstructed,
            Err(delta_err) => {
                eprintln!(
                    "Delta update failed ({delta_err}); falling back to full binary download."
                );
                download_full_binary(&client, platform, &expected_binary_sha, &app).await?
            }
        }
    } else {
        download_full_binary(&client, platform, &expected_binary_sha, &app).await?
    };

    let final_size = new_binary.len() as u64;
    emit_progress(&app, "installing", final_size, final_size);
    replace_executable_atomic(&current_exe, &new_binary)?;

    emit_progress(&app, "restarting", final_size, final_size);
    Command::new(&current_exe)
        .spawn()
        .map_err(|e| format!("Installed v{latest_version}, but failed to relaunch: {e}"))?;

    let app_handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(120));
        app_handle.exit(0);
    });

    Ok(format!("Updated to v{latest_version}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    fn fill_pseudo_random(len: usize, seed: u64) -> Vec<u8> {
        let mut state = seed;
        let mut out = vec![0u8; len];
        for chunk in out.chunks_mut(8) {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            let bytes = state.to_le_bytes();
            chunk.copy_from_slice(&bytes[..chunk.len()]);
        }
        out
    }

    #[test]
    fn version_comparison_handles_semver_and_v_prefix() {
        assert!(is_newer_version("0.2.2", "0.2.3"));
        assert!(is_newer_version("v0.2.2", "v0.2.3"));
        assert!(is_newer_version("0.2.3", "0.10.0"));
        assert!(is_newer_version("0.2.3", "1.0.0"));
        assert!(!is_newer_version("0.2.3", "0.2.3"));
        assert!(!is_newer_version("v0.2.3", "0.2.3"));
        assert!(!is_newer_version("0.2.4", "0.2.3"));
        assert!(!is_newer_version("invalid", "0.2.3"));
        assert!(!is_newer_version("0.2.3", "invalid"));
    }

    fn compress_patch_ref_prefix(old_bytes: &[u8], new_bytes: &[u8], window_log: u32) -> Vec<u8> {
        let mut cctx = zstd::zstd_safe::CCtx::create();
        cctx.set_parameter(zstd::zstd_safe::CParameter::CompressionLevel(9))
            .expect("set level");
        cctx.set_parameter(zstd::zstd_safe::CParameter::WindowLog(window_log))
            .expect("set window_log");
        cctx.set_parameter(zstd::zstd_safe::CParameter::EnableLongDistanceMatching(true))
            .expect("enable LDM");
        cctx.set_parameter(zstd::zstd_safe::CParameter::ChecksumFlag(true))
            .expect("enable checksum");
        cctx.ref_prefix(old_bytes).expect("ref_prefix");

        let mut patch = Vec::new();
        let mut in_buf = zstd::zstd_safe::InBuffer::around(new_bytes);
        let mut chunk = vec![0u8; zstd::zstd_safe::CCtx::out_size().max(128 * 1024)];

        loop {
            let mut out_buf = zstd::zstd_safe::OutBuffer::around(&mut chunk);
            let remaining = cctx
                .compress_stream2(
                    &mut out_buf,
                    &mut in_buf,
                    zstd::zstd_safe::zstd_sys::ZSTD_EndDirective::ZSTD_e_end,
                )
                .expect("compress_stream2");
            patch.extend_from_slice(out_buf.as_slice());
            if remaining == 0 {
                break;
            }
        }
        patch
    }

    #[test]
    fn round_trip_large_16mb_ref_prefix_patch_matches_sha256() {
        // 16 MiB > zstd's default 8 MiB (windowLog=23) limit.
        // Mirrors `zstd -19 --long=31 --patch-from=old.exe new.exe` with checksum enabled.
        let old_binary = fill_pseudo_random(16 * 1024 * 1024, 0x9E37_79B9_7F4A_7C15);

        // Mutate 4 KiB near the end (offset 15 MiB) and append 256 bytes.
        let mut new_binary = old_binary.clone();
        let mutated_code = fill_pseudo_random(4 * 1024, 0xBF58_476D_1CE4_E5B9);
        let offset = 15 * 1024 * 1024;
        new_binary[offset..offset + mutated_code.len()].copy_from_slice(&mutated_code);
        new_binary.extend_from_slice(&fill_pseudo_random(256, 0x94D0_49BB_1331_11EB));

        let patch = compress_patch_ref_prefix(&old_binary, &new_binary, 26);

        // Must achieve >99.8% size reduction on incompressible 16 MiB binary data.
        assert!(
            patch.len() < 32_000,
            "expected delta patch < 32000 bytes, got {} bytes",
            patch.len()
        );

        let reconstructed = apply_zstd_patch(&old_binary, &patch).expect("apply 16 MiB delta patch");
        assert_eq!(reconstructed.len(), new_binary.len());
        assert_eq!(sha256_hex(&reconstructed), sha256_hex(&new_binary));
        assert_eq!(reconstructed, new_binary);

        // Corrupting the patch must fail decompression (checksum mismatch) or produce a different SHA-256.
        let mut corrupted = patch.clone();
        let last = corrupted.len() - 1;
        corrupted[last] ^= 0xFF;
        if let Ok(bad) = apply_zstd_patch(&old_binary, &corrupted) {
            assert_ne!(sha256_hex(&bad), sha256_hex(&new_binary));
        }

        // If the `zstd` CLI is available on PATH, also verify real CLI `--long=31 --patch-from`.
        if Command::new("zstd").arg("--version").output().is_ok() {
            let dir = std::env::temp_dir().join(format!("your-ketab-zstd-cli-{}", Uuid::new_v4()));
            fs::create_dir_all(&dir).expect("create temp dir");
            let old_path = dir.join("old.bin");
            let new_path = dir.join("new.bin");
            let patch_path = dir.join("delta.zst");
            fs::write(&old_path, &old_binary).expect("write old.bin");
            fs::write(&new_path, &new_binary).expect("write new.bin");

            let status = Command::new("zstd")
                .args(["-19", "--long=31", "--force"])
                .arg(format!("--patch-from={}", old_path.display()))
                .arg(&new_path)
                .arg("-o")
                .arg(&patch_path)
                .status()
                .expect("run zstd CLI");
            assert!(status.success(), "zstd CLI --patch-from failed");

            let cli_patch = fs::read(&patch_path).expect("read cli patch");
            assert!(
                cli_patch.len() < 32_000,
                "expected CLI delta patch < 32000 bytes, got {} bytes",
                cli_patch.len()
            );
            let cli_reconstructed =
                apply_zstd_patch(&old_binary, &cli_patch).expect("apply CLI zstd patch");
            assert_eq!(sha256_hex(&cli_reconstructed), sha256_hex(&new_binary));

            let _ = fs::remove_dir_all(&dir);
        }
    }

    #[test]
    fn manifest_evaluation_selects_delta_or_falls_back_to_full() {
        let json = r#"{
            "version": "0.2.3",
            "notes": "Binary delta auto-updater and seamless NSIS upgrades",
            "pub_date": "2026-12-25T18:00:00Z",
            "release_url": "https://github.com/Mohaythem/your-ketab/releases/tag/v0.2.3",
            "platforms": {
                "windows-x86_64": {
                    "sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                    "size": 38000000,
                    "binary_url": "https://example.com/your-ketab-windows-x86_64.exe",
                    "installer_url": "https://example.com/Your.Ketab_0.2.3_x64-setup.exe",
                    "deltas": {
                        "0.2.2": {
                            "url": "https://example.com/delta-windows-x86_64-0.2.2-to-0.2.3.zst",
                            "size": 900000,
                            "sha256": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
                        }
                    }
                },
                "linux-x86_64": {
                    "sha256": "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
                    "size": 34000000,
                    "binary_url": "https://example.com/your-ketab-linux-x86_64",
                    "deltas": {}
                }
            }
        }"#;

        let manifest: UpdateManifest = serde_json::from_str(json).expect("parse manifest");

        // Matching previous version uses delta patch
        let delta_check = evaluate_manifest("0.2.2", "windows-x86_64", &manifest);
        assert_eq!(delta_check.status, "available");
        assert_eq!(delta_check.current_version, "0.2.2");
        assert_eq!(delta_check.latest_version.as_deref(), Some("0.2.3"));
        assert!(delta_check.is_delta);
        assert_eq!(delta_check.download_size, Some(900_000));
        assert_eq!(delta_check.full_size, Some(38_000_000));
        assert_eq!(
            delta_check.release_url.as_deref(),
            Some("https://github.com/Mohaythem/your-ketab/releases/tag/v0.2.3")
        );

        // Older version without a delta falls back to full binary
        let full_check = evaluate_manifest("0.2.0", "windows-x86_64", &manifest);
        assert_eq!(full_check.status, "available");
        assert!(!full_check.is_delta);
        assert_eq!(full_check.download_size, Some(38_000_000));
        assert_eq!(full_check.full_size, Some(38_000_000));

        // Same version reports up_to_date
        let current_check = evaluate_manifest("0.2.3", "windows-x86_64", &manifest);
        assert_eq!(current_check.status, "up_to_date");
        assert!(!current_check.is_delta);

        // Unsupported platform reports clean error status
        let missing_platform = evaluate_manifest("0.2.2", "darwin-aarch64", &manifest);
        assert_eq!(missing_platform.status, "error");
        assert!(missing_platform.message.is_some());
    }

    #[test]
    fn atomic_replace_and_sidecar_cleanup_work_cleanly() {
        let dir = std::env::temp_dir().join(format!("your-ketab-updater-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).expect("create temp dir");
        let fake_exe = dir.join("your-ketab.exe");
        fs::write(&fake_exe, b"old-binary-v0.2.2").expect("write old binary");

        replace_executable_atomic(&fake_exe, b"new-binary-v0.2.3").expect("replace executable");
        assert_eq!(fs::read(&fake_exe).expect("read new"), b"new-binary-v0.2.3");
        assert!(!append_suffix(&fake_exe, ".new").exists());

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&fake_exe).expect("meta").permissions().mode() & 0o777;
            assert_eq!(mode, 0o755);
        }

        // Simulate leftover .old / .new sidecars and verify cleanup deletes them.
        fs::write(append_suffix(&fake_exe, ".old"), b"stale-old").expect("write stale .old");
        fs::write(append_suffix(&fake_exe, ".new"), b"stale-new").expect("write stale .new");
        cleanup_sidecars_for(&fake_exe);
        assert!(!append_suffix(&fake_exe, ".old").exists());
        assert!(!append_suffix(&fake_exe, ".new").exists());

        let _ = fs::remove_dir_all(&dir);
    }
}
