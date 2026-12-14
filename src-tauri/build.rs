use std::env;
use std::fs;
use std::path::PathBuf;
use std::process::Command;

/// GNU `windres` invokes `gcc -E -I<include-dir>` without quoting spaces, so
/// workspace paths containing spaces (like `D:\Adit\Print App`) cause `cc1.exe`
/// preprocessing to fail. When building on `windows-gnu` inside a spaced
/// `OUT_DIR`, compile a tiny `windres.exe` shim that runs real `windres.exe`
/// with `--include-dir .` inside `OUT_DIR`.
fn setup_gnu_windres_space_workaround() {
    let target_env = env::var("CARGO_CFG_TARGET_ENV").unwrap_or_default();
    let target_os = env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    if target_os != "windows" || target_env != "gnu" {
        return;
    }

    let Ok(out_dir) = env::var("OUT_DIR") else {
        return;
    };
    if !out_dir.contains(' ') {
        return;
    }

    let current_path = env::var_os("PATH").unwrap_or_default();
    let real_windres = env::split_paths(&current_path)
        .filter(|p| !p.to_string_lossy().contains("windres_shim"))
        .map(|p| p.join("windres.exe"))
        .find(|cand| cand.is_file());

    let Some(real_windres) = real_windres else {
        return;
    };

    let shim_dir = PathBuf::from(&out_dir).join("windres_shim");
    let shim_exe = shim_dir.join("windres.exe");
    println!("cargo:rerun-if-changed=tools/windres_shim.rs");

    if fs::create_dir_all(&shim_dir).is_err() {
        return;
    }

    if !shim_exe.is_file() {
        let rustc = env::var("RUSTC").unwrap_or_else(|_| "rustc".to_string());
        let Ok(manifest_dir) = env::var("CARGO_MANIFEST_DIR") else {
            return;
        };
        let shim_src = PathBuf::from(manifest_dir).join("tools").join("windres_shim.rs");
        let status = Command::new(&rustc)
            .args(["--edition", "2021"])
            .arg(&shim_src)
            .arg("-o")
            .arg(&shim_exe)
            .status();
        if !matches!(status, Ok(s) if s.success()) {
            return;
        }
    }

    env::set_var("REAL_WINDRES", &real_windres);
    let mut new_paths = vec![shim_dir];
    new_paths.extend(env::split_paths(&current_path));
    if let Ok(joined) = env::join_paths(new_paths) {
        env::set_var("PATH", joined);
    }
}

fn main() {
    setup_gnu_windres_space_workaround();
    tauri_build::build()
}
