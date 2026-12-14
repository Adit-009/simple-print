use std::env;
use std::path::{Path, PathBuf};
use std::process::{exit, Command};

fn strip_dir_prefix<'a>(val: &'a str, dir: &str) -> &'a str {
    let dir_trimmed = dir.trim_end_matches(['\\', '/']);
    if let Some(rest) = val.strip_prefix(dir_trimmed) {
        let trimmed = rest.trim_start_matches(['\\', '/']);
        if trimmed.is_empty() { "." } else { trimmed }
    } else {
        val
    }
}

fn main() {
    let real_windres = env::var("REAL_WINDRES").unwrap_or_else(|_| "windres.exe".to_string());
    let raw_args: Vec<String> = env::args().skip(1).collect();

    let mut include_dir: Option<String> = None;
    for i in 0..raw_args.len() {
        if raw_args[i] == "--include-dir" && i + 1 < raw_args.len() && raw_args[i + 1].contains(' ') {
            include_dir = Some(raw_args[i + 1].clone());
            break;
        }
    }

    let mut rewritten: Vec<String> = Vec::with_capacity(raw_args.len());
    let mut i = 0;
    while i < raw_args.len() {
        let arg = &raw_args[i];
        if let Some(ref dir) = include_dir {
            if arg == "--include-dir" && i + 1 < raw_args.len() && &raw_args[i + 1] == dir {
                rewritten.push(arg.clone());
                rewritten.push(".".to_string());
                i += 2;
                continue;
            }
            if (arg == "--input" || arg == "--output") && i + 1 < raw_args.len() {
                rewritten.push(arg.clone());
                rewritten.push(strip_dir_prefix(&raw_args[i + 1], dir).to_string());
                i += 2;
                continue;
            }
        }
        rewritten.push(arg.clone());
        i += 1;
    }

    let mut cmd = Command::new(&real_windres);
    cmd.args(&rewritten);
    if let Some(ref dir) = include_dir {
        let p = PathBuf::from(dir);
        if Path::new(&p).is_dir() {
            cmd.current_dir(p);
        }
    }

    match cmd.status() {
        Ok(status) => exit(status.code().unwrap_or(1)),
        Err(err) => {
            eprintln!("windres_shim failed to launch {}: {}", real_windres, err);
            exit(1);
        }
    }
}
