use image::{ImageFormat, RgbaImage};
use serde::Serialize;
use std::fs;
use std::io::Cursor;
use std::path::Path;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeClipboardItem {
    pub name: String,
    pub mime_type: String,
    pub bytes: Vec<u8>,
}

pub fn mime_for_extension(path: &Path) -> Option<&'static str> {
    let ext = path.extension()?.to_string_lossy().to_ascii_lowercase();
    match ext.as_str() {
        "pdf" => Some("application/pdf"),
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "webp" => Some("image/webp"),
        "bmp" => Some("image/bmp"),
        "gif" => Some("image/gif"),
        "txt" => Some("text/plain"),
        _ => None,
    }
}

#[tauri::command]
pub fn read_system_clipboard_files() -> Result<Vec<NativeClipboardItem>, String> {
    let mut items = Vec::new();

    #[cfg(target_os = "windows")]
    {
        use clipboard_win::{formats, Clipboard, Getter};
        use std::path::PathBuf;

        if let Ok(_clip) = Clipboard::new_attempts(5) {
            let mut paths: Vec<PathBuf> = Vec::new();
            if formats::FileList.read_clipboard(&mut paths).is_ok() {
                for p in paths {
                    if let Some(mime) = mime_for_extension(&p) {
                        if let Ok(bytes) = fs::read(&p) {
                            let name = p
                                .file_name()
                                .map(|n| n.to_string_lossy().to_string())
                                .unwrap_or_else(|| "clipboard-file".to_string());
                            items.push(NativeClipboardItem {
                                name,
                                mime_type: mime.to_string(),
                                bytes,
                            });
                        }
                    }
                }
            }
        }
    }

    if !items.is_empty() {
        return Ok(items);
    }

    if let Ok(mut cb) = arboard::Clipboard::new() {
        if let Ok(img) = cb.get_image() {
            if let Some(rgba) =
                RgbaImage::from_raw(img.width as u32, img.height as u32, img.bytes.into_owned())
            {
                let mut png_bytes = Cursor::new(Vec::new());
                if rgba.write_to(&mut png_bytes, ImageFormat::Png).is_ok() {
                    items.push(NativeClipboardItem {
                        name: "pasted-clipboard.png".to_string(),
                        mime_type: "image/png".to_string(),
                        bytes: png_bytes.into_inner(),
                    });
                }
            }
        }
    }

    Ok(items)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn recognizes_supported_extensions() {
        assert_eq!(mime_for_extension(&PathBuf::from("doc.PDF")), Some("application/pdf"));
        assert_eq!(mime_for_extension(&PathBuf::from("photo.jpeg")), Some("image/jpeg"));
        assert_eq!(mime_for_extension(&PathBuf::from("archive.zip")), None);
    }
}
