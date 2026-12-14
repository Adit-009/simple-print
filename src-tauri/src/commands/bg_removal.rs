use image::{imageops::FilterType, ImageFormat, Luma, RgbaImage};
use ort::{execution_providers::CPUExecutionProvider, session::Session, value::Tensor};
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Manager};

static BG_SESSION: OnceLock<Mutex<Session>> = OnceLock::new();
static ORT_INIT: OnceLock<Result<(), String>> = OnceLock::new();

#[cfg(target_os = "windows")]
fn set_dll_search_dir(dir: &Path) {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    extern "system" {
        fn SetDllDirectoryW(lp_path_name: *const u16) -> i32;
    }
    let wide: Vec<u16> = dir
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    unsafe {
        SetDllDirectoryW(wide.as_ptr());
    }
}

#[cfg(not(target_os = "windows"))]
fn set_dll_search_dir(_dir: &Path) {}

fn resolve_resource_path(app: &AppHandle, rel_subpath: &str) -> Option<PathBuf> {
    if let Ok(res_dir) = app.path().resource_dir() {
        let candidate = res_dir.join("resources").join(rel_subpath);
        if candidate.exists() {
            return Some(candidate);
        }
        let direct = res_dir.join(rel_subpath);
        if direct.exists() {
            return Some(direct);
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let dev_res = dir.join("resources").join(rel_subpath);
            if dev_res.exists() {
                return Some(dev_res);
            }
            let local_res = PathBuf::from("src-tauri/resources").join(rel_subpath);
            if local_res.exists() {
                return Some(local_res);
            }
        }
    }
    let manifest_rel = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("resources")
        .join(rel_subpath);
    if manifest_rel.exists() {
        return Some(manifest_rel);
    }
    None
}

fn ensure_ort_initialized_from_path(dylib: &Path) -> Result<(), String> {
    let res = ORT_INIT.get_or_init(|| {
        if let Some(bin_dir) = dylib.parent() {
            set_dll_search_dir(bin_dir);
        }
        ort::init_from(dylib.to_string_lossy().as_ref())
            .commit()
            .map(|_| ())
            .map_err(|e| format!("Failed loading {}: {e}", dylib.display()))
    });
    res.clone()
}

fn get_or_init_session_with_paths(
    ort_dll: &Path,
    model_path: &Path,
) -> Result<&'static Mutex<Session>, String> {
    if let Some(sess) = BG_SESSION.get() {
        return Ok(sess);
    }
    ensure_ort_initialized_from_path(ort_dll)?;

    let threads = std::thread::available_parallelism()
        .map(|n| n.get().clamp(2, 8))
        .unwrap_or(4);

    let session = Session::builder()
        .map_err(|e| format!("ORT builder error: {e}"))?
        .with_intra_threads(threads)
        .map_err(|e| format!("ORT thread config error: {e}"))?
        .with_execution_providers([CPUExecutionProvider::default().build()])
        .map_err(|e| format!("ORT CPU EP error: {e}"))?
        .commit_from_file(model_path)
        .map_err(|e| format!("Failed loading ISNet ONNX model: {e}"))?;

    let _ = BG_SESSION.set(Mutex::new(session));
    BG_SESSION
        .get()
        .ok_or_else(|| "Failed initializing ONNX session cache".to_string())
}

pub fn remove_bg_with_paths(
    image_bytes: &[u8],
    ort_dll: &Path,
    model_path: &Path,
) -> Result<Vec<u8>, String> {
    let session_mutex = get_or_init_session_with_paths(ort_dll, model_path)?;
    let dyn_img = image::load_from_memory(image_bytes)
        .map_err(|e| format!("Image decode failed: {e}"))?;

    let orig_w = dyn_img.width();
    let orig_h = dyn_img.height();
    let orig_rgba = dyn_img.to_rgba8();

    const MODEL_SIZE: u32 = 1024;
    let resized = dyn_img
        .resize_exact(MODEL_SIZE, MODEL_SIZE, FilterType::Triangle)
        .to_rgb8();

    let plane = (MODEL_SIZE * MODEL_SIZE) as usize;
    let mut chw = vec![0.0_f32; 3 * plane];
    let raw = resized.as_raw();
    for i in 0..plane {
        chw[i] = (raw[i * 3] as f32 - 128.0) / 256.0;
        chw[plane + i] = (raw[i * 3 + 1] as f32 - 128.0) / 256.0;
        chw[2 * plane + i] = (raw[i * 3 + 2] as f32 - 128.0) / 256.0;
    }

    let input_tensor = Tensor::from_array(([1usize, 3, 1024, 1024], chw.into_boxed_slice()))
        .map_err(|e| format!("Tensor error: {e}"))?;

    let mask_vec: Vec<f32> = {
        let mut session = session_mutex
            .lock()
            .map_err(|_| "ORT session mutex poisoned".to_string())?;
        let output_names: Vec<String> = session
            .outputs
            .iter()
            .map(|o| o.name.clone())
            .collect();
        let outputs = session
            .run(ort::inputs!["input" => input_tensor])
            .map_err(|e| format!("ONNX inference error: {e}"))?;
        let output_val = outputs
            .get("output")
            .unwrap_or(&outputs[0]);
        let (_shape, slice) = output_val
            .try_extract_tensor::<f32>()
            .map_err(|e| format!("Mask extract error (outputs={output_names:?}): {e}"))?;
        slice.to_vec()
    };

    let mut mask_u8 = vec![0_u8; plane];
    for i in 0..plane.min(mask_vec.len()) {
        mask_u8[i] = (mask_vec[i].clamp(0.0, 1.0) * 255.0).round() as u8;
    }

    let mask_img = image::ImageBuffer::<Luma<u8>, Vec<u8>>::from_raw(MODEL_SIZE, MODEL_SIZE, mask_u8)
        .ok_or_else(|| "Mask buffer size mismatch".to_string())?;
    let scaled_mask =
        image::imageops::resize(&mask_img, orig_w, orig_h, FilterType::Triangle);

    let mut out_rgba = RgbaImage::new(orig_w, orig_h);
    let src_raw = orig_rgba.as_raw();
    let mask_raw = scaled_mask.as_raw();
    let out_raw = out_rgba.as_mut();
    for i in 0..(orig_w * orig_h) as usize {
        out_raw[i * 4] = src_raw[i * 4];
        out_raw[i * 4 + 1] = src_raw[i * 4 + 1];
        out_raw[i * 4 + 2] = src_raw[i * 4 + 2];
        out_raw[i * 4 + 3] = mask_raw[i];
    }

    let mut cursor = Cursor::new(Vec::new());
    out_rgba
        .write_to(&mut cursor, ImageFormat::Png)
        .map_err(|e| format!("PNG encode error: {e}"))?;
    Ok(cursor.into_inner())
}

#[tauri::command]
pub fn remove_bg_native(app: AppHandle, image_bytes: Vec<u8>) -> Result<Vec<u8>, String> {
    let ort_dll = resolve_resource_path(&app, "bin/onnxruntime.dll")
        .ok_or_else(|| "onnxruntime.dll not bundled in resources/bin".to_string())?;
    let model_path = resolve_resource_path(&app, "models/isnet_quint8.onnx")
        .ok_or_else(|| "isnet_quint8.onnx not bundled in resources/models".to_string())?;
    remove_bg_with_paths(&image_bytes, &ort_dll, &model_path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runs_offline_onnx_bg_removal_with_bundled_assets() {
        let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let ort_dll = manifest_dir.join("resources/bin/onnxruntime.dll");
        let model_path = manifest_dir.join("resources/models/isnet_quint8.onnx");
        assert!(ort_dll.exists(), "missing bundled onnxruntime.dll");
        assert!(model_path.exists(), "missing bundled isnet_quint8.onnx");

        // Also verify against the bundled real-style portrait test image if available, or
        // create a natural textured portrait with facial features, eyes, hair, and clothing
        let w = 240u32;
        let h = 300u32;
        let mut img = RgbaImage::from_fn(w, h, |x, y| {
            let nx = x as f32 / w as f32;
            let ny = y as f32 / h as f32;
            // Subtle studio gradient background
            let bg_r = (232.0 - ny * 18.0) as u8;
            let bg_g = (236.0 - ny * 14.0) as u8;
            let bg_b = (242.0 - nx * 8.0) as u8;
            let mut px = [bg_r, bg_g, bg_b, 255];

            let cx = 120.0_f32;
            let dx = x as f32 - cx;
            // Hair dome
            let dy_hair = (y as f32 - 82.0) / 56.0;
            if (dx / 46.0).powi(2) + dy_hair.powi(2) <= 1.0 && y <= 115 {
                px = [28, 22, 20, 255];
            }
            // Face oval
            let dy_face = (y as f32 - 108.0) / 54.0;
            if (dx / 40.0).powi(2) + dy_face.powi(2) <= 1.0 && y >= 66 {
                let shade = (1.0 - (dx / 45.0).powi(2) * 0.2).clamp(0.75, 1.0);
                px = [
                    (214.0 * shade) as u8,
                    (162.0 * shade) as u8,
                    (132.0 * shade) as u8,
                    255,
                ];
                // Eyes & eyebrows & mouth so salience / IS-Net detects a clear person
                let eye_y = (y as f32 - 102.0).abs() < 4.5;
                if eye_y && ((x as f32 - 102.0).abs() < 5.5 || (x as f32 - 138.0).abs() < 5.5) {
                    px = [32, 24, 20, 255];
                }
                if (y as f32 - 132.0).abs() < 3.0 && dx.abs() < 12.0 {
                    px = [155, 82, 78, 255];
                }
            }
            // Neck + suit & tie
            if dx.abs() < 18.0 && y >= 152 && y < 185 {
                px = [196, 146, 118, 255];
            }
            if y >= 180 && (dx / (78.0 + (y as f32 - 180.0) * 0.15)).abs() <= 1.0 {
                px = if dx.abs() < 14.0 && y < 235 {
                    [238, 240, 245, 255]
                } else {
                    [34, 46, 74, 255]
                };
            }
            image::Rgba(px)
        });
        let _ = &mut img;

        let mut png_in = Cursor::new(Vec::new());
        img.write_to(&mut png_in, ImageFormat::Png).unwrap();
        let out_bytes = remove_bg_with_paths(png_in.get_ref(), &ort_dll, &model_path)
            .expect("native ONNX background removal should succeed");
        let out_img = image::load_from_memory(&out_bytes).unwrap().to_rgba8();
        assert_eq!(out_img.dimensions(), (w, h));
        let non_zero_alpha = out_img.pixels().filter(|p| p[3] > 20).count();
        eprintln!(
            "BG removal stats: corner_alpha={}, center_alpha={}, non_zero_alpha={}/{}",
            out_img.get_pixel(5, 5)[3],
            out_img.get_pixel(120, 120)[3],
            non_zero_alpha,
            w * h
        );
        assert!(
            out_img.get_pixel(5, 5)[3] < 40,
            "corner background pixel should become transparent, got {}",
            out_img.get_pixel(5, 5)[3]
        );
        assert!(
            out_img.get_pixel(120, 120)[3] > 180,
            "center portrait pixel should stay opaque, got {}",
            out_img.get_pixel(120, 120)[3]
        );
    }
}
