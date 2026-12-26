use std::path::Path;

pub const APP_NAME: &str = "Your Ketab";
pub const APP_DESCRIPTION: &str = "3D Desktop Bookshelf & Reader";
pub const APP_EXE_NAME: &str = "your-ketab.exe";
pub const CAPABILITIES_SUBKEY: &str = r"Software\Your Ketab\Capabilities";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RegistryEntry {
    pub subkey: String,
    pub value_name: String,
    pub value_data: String,
}

impl RegistryEntry {
    fn new(
        subkey: impl Into<String>,
        value_name: impl Into<String>,
        value_data: impl Into<String>,
    ) -> Self {
        Self {
            subkey: subkey.into(),
            value_name: value_name.into(),
            value_data: value_data.into(),
        }
    }
}

/// Strip Windows extended-length path prefixes (`\\?\` / `\\?\UNC\`) and any
/// stray surrounding quotes so registry command strings stay clean.
pub fn normalize_exe_path(exe_path: &Path) -> String {
    let raw = exe_path.to_string_lossy();
    let trimmed = raw.trim().trim_matches('"');
    if let Some(unc) = trimmed.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{unc}")
    } else if let Some(stripped) = trimmed.strip_prefix(r"\\?\") {
        stripped.to_string()
    } else {
        trimmed.to_string()
    }
}

pub fn format_open_command(exe_path: &Path) -> String {
    let exe = normalize_exe_path(exe_path);
    format!("\"{exe}\" \"%1\"")
}

pub fn format_default_icon(exe_path: &Path) -> String {
    let exe = normalize_exe_path(exe_path);
    format!("\"{exe}\",0")
}

/// Encode a Rust string as a NUL-terminated UTF-16LE byte vector for `REG_SZ`.
pub fn encode_utf16_nul_bytes(value: &str) -> Vec<u8> {
    value
        .encode_utf16()
        .chain(std::iter::once(0))
        .flat_map(u16::to_le_bytes)
        .collect()
}

/// Build the full list of HKCU registry entries needed for Windows 11
/// "Open with" -> "Suggested apps" and Default Apps registration for `.pdf`
/// and `.epub`. Never touches `UserChoice` or overwrites the user's current
/// default application.
pub fn build_registry_entries(exe_path: &Path) -> Vec<RegistryEntry> {
    let open_cmd = format_open_command(exe_path);
    let default_icon = format_default_icon(exe_path);
    let app_root = format!(r"Software\Classes\Applications\{APP_EXE_NAME}");

    vec![
        // Applications\your-ketab.exe
        RegistryEntry::new(&app_root, "FriendlyAppName", APP_NAME),
        RegistryEntry::new(format!(r"{app_root}\shell\open\command"), "", &open_cmd),
        RegistryEntry::new(format!(r"{app_root}\SupportedTypes"), ".pdf", ""),
        RegistryEntry::new(format!(r"{app_root}\SupportedTypes"), ".epub", ""),
        // ProgID: YourKetab.pdf
        RegistryEntry::new(r"Software\Classes\YourKetab.pdf", "", "PDF Document"),
        RegistryEntry::new(
            r"Software\Classes\YourKetab.pdf\DefaultIcon",
            "",
            &default_icon,
        ),
        RegistryEntry::new(
            r"Software\Classes\YourKetab.pdf\shell\open\command",
            "",
            &open_cmd,
        ),
        // ProgID: YourKetab.epub
        RegistryEntry::new(r"Software\Classes\YourKetab.epub", "", "EPUB Book"),
        RegistryEntry::new(
            r"Software\Classes\YourKetab.epub\DefaultIcon",
            "",
            &default_icon,
        ),
        RegistryEntry::new(
            r"Software\Classes\YourKetab.epub\shell\open\command",
            "",
            &open_cmd,
        ),
        // OpenWithProgids (non-destructive; never touches UserChoice)
        RegistryEntry::new(r"Software\Classes\.pdf\OpenWithProgids", "YourKetab.pdf", ""),
        RegistryEntry::new(
            r"Software\Classes\.epub\OpenWithProgids",
            "YourKetab.epub",
            "",
        ),
        // Default Apps / RegisteredApplications capabilities
        RegistryEntry::new(CAPABILITIES_SUBKEY, "ApplicationName", APP_NAME),
        RegistryEntry::new(
            CAPABILITIES_SUBKEY,
            "ApplicationDescription",
            APP_DESCRIPTION,
        ),
        RegistryEntry::new(
            format!(r"{CAPABILITIES_SUBKEY}\FileAssociations"),
            ".pdf",
            "YourKetab.pdf",
        ),
        RegistryEntry::new(
            format!(r"{CAPABILITIES_SUBKEY}\FileAssociations"),
            ".epub",
            "YourKetab.epub",
        ),
        RegistryEntry::new(
            r"Software\RegisteredApplications",
            APP_NAME,
            CAPABILITIES_SUBKEY,
        ),
    ]
}

#[cfg(target_os = "windows")]
pub fn register_windows_file_associations() {
    if let Err(err) = register_windows_file_associations_inner() {
        eprintln!("[your-ketab] failed to register Windows file associations: {err}");
    }
}

#[cfg(target_os = "windows")]
fn register_windows_file_associations_inner() -> Result<(), String> {
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::ERROR_SUCCESS;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegCreateKeyExW, RegQueryValueExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER,
        KEY_QUERY_VALUE, KEY_SET_VALUE, REG_OPTION_NON_VOLATILE, REG_SZ, REG_VALUE_TYPE,
    };
    use windows::Win32::UI::Shell::{SHChangeNotify, SHCNE_ASSOCCHANGED, SHCNF_IDLIST};

    let exe_path = std::env::current_exe()
        .map_err(|e| format!("unable to resolve current_exe: {e}"))?;
    let entries = build_registry_entries(&exe_path);

    let mut any_changed = false;

    for entry in &entries {
        let subkey_wide: Vec<u16> = entry
            .subkey
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        let value_name_wide: Vec<u16> = entry
            .value_name
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        let value_name_ptr = if entry.value_name.is_empty() {
            PCWSTR::null()
        } else {
            PCWSTR(value_name_wide.as_ptr())
        };
        let desired_bytes = encode_utf16_nul_bytes(&entry.value_data);

        let mut hkey = HKEY::default();
        let create_status = unsafe {
            RegCreateKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(subkey_wide.as_ptr()),
                None,
                PCWSTR::null(),
                REG_OPTION_NON_VOLATILE,
                KEY_QUERY_VALUE | KEY_SET_VALUE,
                None,
                &mut hkey,
                None,
            )
        };
        if create_status != ERROR_SUCCESS {
            eprintln!(
                "[your-ketab] RegCreateKeyExW failed for '{}': {:?}",
                entry.subkey, create_status
            );
            continue;
        }

        // Check existing REG_SZ value so we skip redundant writes and only
        // trigger SHChangeNotify when something actually changed.
        let mut needs_write = true;
        let mut reg_type = REG_VALUE_TYPE::default();
        let mut existing_len: u32 = 0;
        let query_len_status = unsafe {
            RegQueryValueExW(
                hkey,
                value_name_ptr,
                None,
                Some(&mut reg_type),
                None,
                Some(&mut existing_len),
            )
        };
        if query_len_status == ERROR_SUCCESS
            && reg_type == REG_SZ
            && existing_len as usize == desired_bytes.len()
        {
            let mut existing_buf = vec![0u8; existing_len as usize];
            let mut buf_len = existing_len;
            let query_val_status = unsafe {
                RegQueryValueExW(
                    hkey,
                    value_name_ptr,
                    None,
                    Some(&mut reg_type),
                    Some(existing_buf.as_mut_ptr()),
                    Some(&mut buf_len),
                )
            };
            if query_val_status == ERROR_SUCCESS && existing_buf == desired_bytes {
                needs_write = false;
            }
        }

        if needs_write {
            let set_status = unsafe {
                RegSetValueExW(
                    hkey,
                    value_name_ptr,
                    None,
                    REG_SZ,
                    Some(&desired_bytes),
                )
            };
            if set_status == ERROR_SUCCESS {
                any_changed = true;
            } else {
                eprintln!(
                    "[your-ketab] RegSetValueExW failed for '{}\\{}': {:?}",
                    entry.subkey, entry.value_name, set_status
                );
            }
        }

        unsafe {
            let _ = RegCloseKey(hkey);
        }
    }

    if any_changed {
        unsafe {
            SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, None, None);
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn formats_command_and_icon_with_spaces_and_extended_prefix() {
        let normal = PathBuf::from(r"C:\Users\Alice\AppData\Local\Your Ketab\your-ketab.exe");
        assert_eq!(
            format_open_command(&normal),
            r#""C:\Users\Alice\AppData\Local\Your Ketab\your-ketab.exe" "%1""#
        );
        assert_eq!(
            format_default_icon(&normal),
            r#""C:\Users\Alice\AppData\Local\Your Ketab\your-ketab.exe",0"#
        );

        let extended = PathBuf::from(r"\\?\C:\Program Files\Your Ketab\your-ketab.exe");
        assert_eq!(
            normalize_exe_path(&extended),
            r"C:\Program Files\Your Ketab\your-ketab.exe"
        );
        assert_eq!(
            format_open_command(&extended),
            r#""C:\Program Files\Your Ketab\your-ketab.exe" "%1""#
        );

        let unc = PathBuf::from(r"\\?\UNC\server\share\Your Ketab\your-ketab.exe");
        assert_eq!(
            normalize_exe_path(&unc),
            r"\\server\share\Your Ketab\your-ketab.exe"
        );
    }

    #[test]
    fn encodes_utf16_nul_bytes_correctly() {
        assert_eq!(encode_utf16_nul_bytes(""), vec![0, 0]);
        assert_eq!(
            encode_utf16_nul_bytes("AB"),
            vec![b'A', 0, b'B', 0, 0, 0]
        );
    }

    #[test]
    fn builds_complete_hkcu_entries_without_touching_user_choice() {
        let exe = PathBuf::from(r"C:\Users\Alice\AppData\Local\Your Ketab\your-ketab.exe");
        let entries = build_registry_entries(&exe);

        let expected_cmd =
            r#""C:\Users\Alice\AppData\Local\Your Ketab\your-ketab.exe" "%1""#.to_string();
        let expected_icon =
            r#""C:\Users\Alice\AppData\Local\Your Ketab\your-ketab.exe",0"#.to_string();

        let has = |subkey: &str, name: &str, data: &str| {
            entries.iter().any(|e| {
                e.subkey == subkey && e.value_name == name && e.value_data == data
            })
        };

        assert!(has(
            r"Software\Classes\Applications\your-ketab.exe",
            "FriendlyAppName",
            "Your Ketab"
        ));
        assert!(has(
            r"Software\Classes\Applications\your-ketab.exe\shell\open\command",
            "",
            &expected_cmd
        ));
        assert!(has(
            r"Software\Classes\Applications\your-ketab.exe\SupportedTypes",
            ".pdf",
            ""
        ));
        assert!(has(
            r"Software\Classes\Applications\your-ketab.exe\SupportedTypes",
            ".epub",
            ""
        ));
        assert!(has(r"Software\Classes\YourKetab.pdf", "", "PDF Document"));
        assert!(has(
            r"Software\Classes\YourKetab.pdf\DefaultIcon",
            "",
            &expected_icon
        ));
        assert!(has(
            r"Software\Classes\YourKetab.pdf\shell\open\command",
            "",
            &expected_cmd
        ));
        assert!(has(r"Software\Classes\YourKetab.epub", "", "EPUB Book"));
        assert!(has(
            r"Software\Classes\YourKetab.epub\DefaultIcon",
            "",
            &expected_icon
        ));
        assert!(has(
            r"Software\Classes\YourKetab.epub\shell\open\command",
            "",
            &expected_cmd
        ));
        assert!(has(
            r"Software\Classes\.pdf\OpenWithProgids",
            "YourKetab.pdf",
            ""
        ));
        assert!(has(
            r"Software\Classes\.epub\OpenWithProgids",
            "YourKetab.epub",
            ""
        ));
        assert!(has(
            r"Software\Your Ketab\Capabilities",
            "ApplicationName",
            "Your Ketab"
        ));
        assert!(has(
            r"Software\Your Ketab\Capabilities",
            "ApplicationDescription",
            "3D Desktop Bookshelf & Reader"
        ));
        assert!(has(
            r"Software\Your Ketab\Capabilities\FileAssociations",
            ".pdf",
            "YourKetab.pdf"
        ));
        assert!(has(
            r"Software\Your Ketab\Capabilities\FileAssociations",
            ".epub",
            "YourKetab.epub"
        ));
        assert!(has(
            r"Software\RegisteredApplications",
            "Your Ketab",
            r"Software\Your Ketab\Capabilities"
        ));

        // Ensure we never touch UserChoice or overwrite extension default values
        for entry in &entries {
            assert!(
                !entry.subkey.to_ascii_lowercase().contains("userchoice"),
                "must never touch UserChoice: {:?}",
                entry
            );
            assert_ne!(entry.subkey, r"Software\Classes\.pdf");
            assert_ne!(entry.subkey, r"Software\Classes\.epub");
        }
    }
}
