use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::Read;
use std::path::Path;
use std::process::Command;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateInfo {
    pub current_version: String,
    pub os: String,
    pub arch: String,
}

pub fn sha256_file_hex(path: &Path) -> Result<(u64, String), String> {
    let mut file = File::open(path).map_err(|e| format!("Failed opening installer file: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    let mut total = 0u64;
    loop {
        let n = file
            .read(&mut buf)
            .map_err(|e| format!("Failed reading installer file: {e}"))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        total += n as u64;
    }
    let digest = hasher.finalize();
    let hex: String = digest.iter().map(|b| format!("{b:02x}")).collect();
    Ok((total, hex))
}

fn launch_windows_installer(path: &Path, ext: &str, silent: bool) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        if ext == "msi" {
            let mut cmd = Command::new("msiexec.exe");
            cmd.arg("/i").arg(path);
            if silent {
                cmd.arg("/passive");
            }
            cmd.spawn()
                .map_err(|e| format!("Failed launching MSI installer: {e}"))?;
        } else {
            let mut cmd = Command::new(path);
            if silent {
                cmd.arg("/S");
            }
            cmd.spawn()
                .map_err(|e| format!("Failed launching setup executable: {e}"))?;
        }
        return Ok(());
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (path, ext, silent);
        Err("Installer execution is only supported on Windows".to_string())
    }
}

fn schedule_graceful_exit(app: AppHandle) {
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(450));
        app.exit(0);
    });
}

#[tauri::command]
pub fn get_app_update_info(app: AppHandle) -> AppUpdateInfo {
    AppUpdateInfo {
        current_version: app.package_info().version.to_string(),
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
    }
}

#[tauri::command]
pub fn check_internet_connected() -> bool {
    #[cfg(target_os = "windows")]
    {
        #[link(name = "wininet")]
        extern "system" {
            fn InternetGetConnectedState(lpdw_flags: *mut u32, dw_reserved: u32) -> i32;
        }
        let mut flags: u32 = 0;
        unsafe { InternetGetConnectedState(&mut flags, 0) != 0 }
    }
    #[cfg(not(target_os = "windows"))]
    {
        true
    }
}

#[tauri::command]
pub fn fetch_remote_manifest_json(manifest_url: String) -> Result<String, String> {
    if !(manifest_url.starts_with("https://") || manifest_url.starts_with("http://")) {
        return Err("Update URL must start with https:// or http://".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        let out = Command::new("curl.exe")
            .args([
                "-L",
                "--fail",
                "--silent",
                "--show-error",
                "--max-time",
                "12",
                &manifest_url,
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Network check unavailable: {e}"))?;

        if !out.status.success() {
            let err_msg = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(if err_msg.is_empty() {
                "Unable to reach update server".to_string()
            } else {
                err_msg
            });
        }
        String::from_utf8(out.stdout)
            .map_err(|_| "Update server returned invalid manifest".to_string())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = manifest_url;
        Err("Remote manifest check requires Windows".to_string())
    }
}

#[tauri::command]
pub fn download_and_install_update_from_url(
    app: AppHandle,
    download_url: String,
    expected_sha256: Option<String>,
    silent: bool,
) -> Result<(), String> {
    if !(download_url.starts_with("https://") || download_url.starts_with("http://")) {
        return Err("Installer download URL must start with https:// or http://".to_string());
    }

    let lower = download_url
        .split('?')
        .next()
        .unwrap_or(&download_url)
        .to_ascii_lowercase();
    let ext = if lower.ends_with(".msi") {
        "msi"
    } else if lower.ends_with(".exe") {
        "exe"
    } else {
        return Err("Remote installer URL must end with .exe or .msi".to_string());
    };

    let temp_dir = app
        .path()
        .temp_dir()
        .map_err(|e| format!("Temp directory unavailable: {e}"))?;
    fs::create_dir_all(&temp_dir).map_err(|e| format!("Failed creating temp dir: {e}"))?;
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let target_path = temp_dir.join(format!("SimplePrint_Update_{ts}.{ext}"));

    #[cfg(target_os = "windows")]
    {
        let status = Command::new("curl.exe")
            .args([
                "-L",
                "--fail",
                "--silent",
                "--show-error",
                "--max-time",
                "180",
                "-o",
            ])
            .arg(&target_path)
            .arg(&download_url)
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Failed running download client: {e}"))?;

        if !status.status.success() {
            let _ = fs::remove_file(&target_path);
            let msg = String::from_utf8_lossy(&status.stderr).trim().to_string();
            return Err(if msg.is_empty() {
                "Installer download failed".to_string()
            } else {
                msg
            });
        }
    }

    let (bytes, actual_sha256) = sha256_file_hex(&target_path)?;
    if bytes < 1024 {
        let _ = fs::remove_file(&target_path);
        return Err("Downloaded update package is invalid or empty".to_string());
    }

    if let Some(expected) = expected_sha256
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty())
    {
        if actual_sha256 != expected {
            let _ = fs::remove_file(&target_path);
            return Err(format!(
                "Security check failed: installer SHA-256 mismatch (expected {expected}, got {actual_sha256})"
            ));
        }
    }

    launch_windows_installer(&target_path, ext, silent)?;
    schedule_graceful_exit(app);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn verifies_sha256_and_connectivity_check() {
        let mut tmp = std::env::temp_dir();
        tmp.push("simple_print_sha_test.bin");
        File::create(&tmp)
            .unwrap()
            .write_all(b"simple-print-update-payload")
            .unwrap();
        let (sz, hex) = sha256_file_hex(&tmp).unwrap();
        let _ = fs::remove_file(&tmp);
        assert_eq!(sz, 27);
        assert_eq!(hex.len(), 64);

        let _online: bool = check_internet_connected();
    }
}
