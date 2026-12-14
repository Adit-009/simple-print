use serde::{Deserialize, Serialize};
use std::fs;
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PrinterSummary {
    pub name: String,
    pub driver_name: String,
    pub port_name: String,
    pub location: String,
    pub status_label: String,
    pub is_default: bool,
    pub is_offline: bool,
    pub has_error: bool,
    pub queued_jobs: u32,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PrinterPaperSize {
    pub id: u16,
    pub name: String,
    pub width_mm: f32,
    pub height_mm: f32,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PrinterOptionItem {
    pub id: u32,
    pub name: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PrinterResolutionOption {
    pub x_dpi: i32,
    pub y_dpi: i32,
    pub label: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PrinterMarginsMm {
    pub left: f32,
    pub top: f32,
    pub right: f32,
    pub bottom: f32,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PrinterCapabilities {
    pub printer_name: String,
    pub papers: Vec<PrinterPaperSize>,
    pub bins: Vec<PrinterOptionItem>,
    pub media_types: Vec<PrinterOptionItem>,
    pub resolutions: Vec<PrinterResolutionOption>,
    pub default_paper_id: Option<u16>,
    pub default_bin_id: Option<u32>,
    pub default_media_type_id: Option<u32>,
    pub default_orientation: String,
    pub default_color: String,
    pub default_duplex: String,
    pub supports_duplex: bool,
    pub supports_color: bool,
    pub supports_collate: bool,
    pub max_copies: u16,
    pub margins_mm: PrinterMarginsMm,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DriverSelectedProps {
    pub accepted: bool,
    pub paper_id: Option<u16>,
    pub bin_id: Option<u32>,
    pub orientation: String,
    pub color: String,
    pub duplex: String,
    pub copies: u16,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrintPageInput {
    pub png_bytes: Vec<u8>,
    pub width_mm: f32,
    pub height_mm: f32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectPrintRequest {
    pub printer_name: String,
    pub document_title: String,
    pub pages: Vec<PrintPageInput>,
    pub copies: u16,
    pub collate: bool,
    pub orientation: String,
    pub paper_id: Option<u16>,
    pub bin_id: Option<u32>,
    pub media_type_id: Option<u32>,
    pub color_mode: String,
    pub duplex: String,
    pub quality_dpi: Option<i16>,
    pub scale_mode: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectPrintResult {
    pub printer_name: String,
    pub sheets_spooled: usize,
}

/// Pure helper used both by Windows GDI scaler and unit tests.
pub fn compute_print_dest_rect(
    page_w_mm: f32,
    page_h_mm: f32,
    img_w: u32,
    img_h: u32,
    phys_w: i32,
    phys_h: i32,
    off_x: i32,
    off_y: i32,
    horz_res: i32,
    vert_res: i32,
    dpi_x: i32,
    dpi_y: i32,
    scale_mode: &str,
) -> (i32, i32, i32, i32) {
    let target_dpi_x = dpi_x.max(72) as f64;
    let target_dpi_y = dpi_y.max(72) as f64;
    let page_px_w = (page_w_mm.max(1.0) as f64 / 25.4) * target_dpi_x;
    let page_px_h = (page_h_mm.max(1.0) as f64 / 25.4) * target_dpi_y;

    let printable_w = horz_res.max(1) as f64;
    let printable_h = vert_res.max(1) as f64;
    let phys_w_f = phys_w.max(horz_res).max(1) as f64;
    let phys_h_f = phys_h.max(vert_res).max(1) as f64;

    match scale_mode {
        "fit" => {
            let aspect = (img_w.max(1) as f64) / (img_h.max(1) as f64);
            let box_aspect = printable_w / printable_h;
            let (dw, dh) = if aspect > box_aspect {
                (printable_w, printable_w / aspect)
            } else {
                (printable_h * aspect, printable_h)
            };
            let dx = (printable_w - dw) * 0.5;
            let dy = (printable_h - dh) * 0.5;
            (dx.round() as i32, dy.round() as i32, dw.round().max(1.0) as i32, dh.round().max(1.0) as i32)
        }
        "shrink" if page_px_w > printable_w + 2.0 || page_px_h > printable_h + 2.0 => {
            let ratio = (printable_w / page_px_w).min(printable_h / page_px_h);
            let dw = page_px_w * ratio;
            let dh = page_px_h * ratio;
            let dx = (printable_w - dw) * 0.5;
            let dy = (printable_h - dh) * 0.5;
            (dx.round() as i32, dy.round() as i32, dw.round().max(1.0) as i32, dh.round().max(1.0) as i32)
        }
        _ => {
            // Actual 100% millimeter size centered on physical sheet, translated into printable DC coordinates
            let dx = (phys_w_f - page_px_w) * 0.5 - off_x as f64;
            let dy = (phys_h_f - page_px_h) * 0.5 - off_y as f64;
            (
                dx.round() as i32,
                dy.round() as i32,
                page_px_w.round().max(1.0) as i32,
                page_px_h.round().max(1.0) as i32,
            )
        }
    }
}

#[cfg(target_os = "windows")]
mod win32_print {
    use super::*;
    use image::GenericImageView;
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::Graphics::Gdi::{
        CreateDCW, CreateICW, DeleteDC, GetDeviceCaps, ResetDCW, SetStretchBltMode, StretchDIBits,
        BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DEVMODEW, DIB_RGB_COLORS, DMCOLLATE_FALSE,
        DMCOLLATE_TRUE, DMCOLOR_COLOR, DMCOLOR_MONOCHROME, DMDUP_HORIZONTAL, DMDUP_SIMPLEX,
        DMDUP_VERTICAL, DMORIENT_LANDSCAPE, DMORIENT_PORTRAIT, DM_COLLATE, DM_COLOR, DM_COPIES,
        DM_DEFAULTSOURCE, DM_DUPLEX, DM_MEDIATYPE, DM_ORIENTATION, DM_PAPERSIZE, DM_PRINTQUALITY,
        HALFTONE, HDC, HORZRES, LOGPIXELSX, LOGPIXELSY, PHYSICALHEIGHT, PHYSICALOFFSETX,
        PHYSICALOFFSETY, PHYSICALWIDTH, VERTRES,
    };
    use windows_sys::Win32::Graphics::Printing::{
        ClosePrinter, DocumentPropertiesW, EnumPrintersW, GetDefaultPrinterW, OpenPrinterW,
        PRINTER_ATTRIBUTE_WORK_OFFLINE, PRINTER_ENUM_CONNECTIONS, PRINTER_ENUM_LOCAL,
        PRINTER_HANDLE, PRINTER_INFO_2W, PRINTER_STATUS_BUSY, PRINTER_STATUS_DOOR_OPEN,
        PRINTER_STATUS_ERROR, PRINTER_STATUS_NO_TONER, PRINTER_STATUS_OFFLINE,
        PRINTER_STATUS_PAPER_JAM, PRINTER_STATUS_PAPER_OUT, PRINTER_STATUS_PAUSED,
        PRINTER_STATUS_PRINTING,
    };
    use windows_sys::Win32::Storage::Xps::{
        DeviceCapabilitiesW, EndDoc, EndPage, StartDocW, StartPage, DC_BINNAMES, DC_BINS,
        DC_COLLATE, DC_COLORDEVICE, DC_COPIES, DC_DUPLEX, DC_ENUMRESOLUTIONS, DC_MEDIATYPENAMES,
        DC_MEDIATYPES, DC_PAPERNAMES, DC_PAPERS, DC_PAPERSIZE, DOCINFOW,
    };

    const DM_OUT_BUFFER_FLAG: u32 = 2;
    const DM_IN_BUFFER_FLAG: u32 = 8;
    const DM_IN_PROMPT_FLAG: u32 = 4;

    fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    unsafe fn from_wide_ptr(ptr: *const u16) -> String {
        if ptr.is_null() {
            return String::new();
        }
        let mut len = 0usize;
        while *ptr.add(len) != 0 {
            len += 1;
        }
        String::from_utf16_lossy(std::slice::from_raw_parts(ptr, len))
    }

    fn from_wide_fixed(slice: &[u16]) -> String {
        let end = slice.iter().position(|&c| c == 0).unwrap_or(slice.len());
        String::from_utf16_lossy(&slice[..end]).trim().to_string()
    }

    struct PrinterGuard(PRINTER_HANDLE);
    impl Drop for PrinterGuard {
        fn drop(&mut self) {
            if !self.0.Value.is_null() {
                unsafe {
                    ClosePrinter(self.0);
                }
            }
        }
    }

    struct DcGuard(HDC);
    impl Drop for DcGuard {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    DeleteDC(self.0);
                }
            }
        }
    }

    fn status_from_flags(status: u32, attrs: u32) -> (String, bool, bool) {
        let work_offline = (attrs & PRINTER_ATTRIBUTE_WORK_OFFLINE) != 0;
        let offline = work_offline || (status & PRINTER_STATUS_OFFLINE) != 0;
        let has_error = (status
            & (PRINTER_STATUS_ERROR
                | PRINTER_STATUS_PAPER_OUT
                | PRINTER_STATUS_PAPER_JAM
                | PRINTER_STATUS_DOOR_OPEN
                | PRINTER_STATUS_NO_TONER))
            != 0;

        let label = if (status & PRINTER_STATUS_PAPER_OUT) != 0 {
            "Out of Paper"
        } else if (status & PRINTER_STATUS_PAPER_JAM) != 0 {
            "Paper Jam"
        } else if (status & PRINTER_STATUS_DOOR_OPEN) != 0 {
            "Cover Open"
        } else if (status & PRINTER_STATUS_ERROR) != 0 {
            "Error"
        } else if (status & PRINTER_STATUS_PAUSED) != 0 {
            "Paused"
        } else if offline {
            "Offline"
        } else if (status & PRINTER_STATUS_PRINTING) != 0 {
            "Printing"
        } else if (status & PRINTER_STATUS_BUSY) != 0 {
            "Busy"
        } else {
            "Ready"
        };
        (label.to_string(), offline, has_error)
    }

    fn default_printer_name() -> Option<String> {
        let mut len: u32 = 0;
        unsafe {
            GetDefaultPrinterW(null_mut(), &mut len);
        }
        if len == 0 {
            return None;
        }
        let mut buf = vec![0u16; len as usize];
        let ok = unsafe { GetDefaultPrinterW(buf.as_mut_ptr(), &mut len) };
        if ok != 0 {
            Some(from_wide_fixed(&buf))
        } else {
            None
        }
    }

    pub fn list_printers_win32() -> Result<Vec<PrinterSummary>, String> {
        let default_name = default_printer_name().unwrap_or_default();
        let flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
        let mut needed: u32 = 0;
        let mut count: u32 = 0;
        unsafe {
            EnumPrintersW(flags, null(), 2, null_mut(), 0, &mut needed, &mut count);
        }
        if needed == 0 {
            return Ok(Vec::new());
        }
        let mut buf = vec![0u8; needed as usize];
        let ok = unsafe {
            EnumPrintersW(
                flags,
                null(),
                2,
                buf.as_mut_ptr(),
                needed,
                &mut needed,
                &mut count,
            )
        };
        if ok == 0 {
            return Err("Unable to enumerate Windows printers".to_string());
        }

        let infos = unsafe {
            std::slice::from_raw_parts(buf.as_ptr() as *const PRINTER_INFO_2W, count as usize)
        };
        let mut out = Vec::with_capacity(infos.len());
        for info in infos {
            let name = unsafe { from_wide_ptr(info.pPrinterName) };
            if name.is_empty() {
                continue;
            }
            let driver_name = unsafe { from_wide_ptr(info.pDriverName) };
            let port_name = unsafe { from_wide_ptr(info.pPortName) };
            let location = unsafe { from_wide_ptr(info.pLocation) };
            let (status_label, is_offline, has_error) =
                status_from_flags(info.Status, info.Attributes);
            let is_default = !default_name.is_empty() && name.eq_ignore_ascii_case(&default_name);
            out.push(PrinterSummary {
                name,
                driver_name,
                port_name,
                location,
                status_label,
                is_default,
                is_offline,
                has_error,
                queued_jobs: info.cJobs,
            });
        }

        out.sort_by(|a, b| {
            b.is_default
                .cmp(&a.is_default)
                .then_with(|| a.is_offline.cmp(&b.is_offline))
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        Ok(out)
    }

    fn read_printer_devmode_buf(printer_name: &str) -> Result<(Vec<u8>, String), String> {
        // Fast path: read the spooler-cached DEVMODEW + PortName from EnumPrintersW(level=2)
        // so slow/USB/offline vendor drivers never stall DocumentPropertiesW(DM_OUT_BUFFER) for minutes!
        let flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
        let mut needed: u32 = 0;
        let mut count: u32 = 0;
        unsafe {
            EnumPrintersW(flags, null(), 2, null_mut(), 0, &mut needed, &mut count);
        }
        if needed > 0 {
            let mut ebuf = vec![0u8; needed as usize];
            let ok = unsafe {
                EnumPrintersW(
                    flags,
                    null(),
                    2,
                    ebuf.as_mut_ptr(),
                    needed,
                    &mut needed,
                    &mut count,
                )
            };
            if ok != 0 {
                let infos = unsafe {
                    std::slice::from_raw_parts(
                        ebuf.as_ptr() as *const PRINTER_INFO_2W,
                        count as usize,
                    )
                };
                for info in infos {
                    let name = unsafe { from_wide_ptr(info.pPrinterName) };
                    if name.eq_ignore_ascii_case(printer_name) && !info.pDevMode.is_null() {
                        let dm = unsafe { &*info.pDevMode };
                        let total = (dm.dmSize as usize) + (dm.dmDriverExtra as usize);
                        if total >= std::mem::size_of::<DEVMODEW>() {
                            let bytes = unsafe {
                                std::slice::from_raw_parts(
                                    info.pDevMode as *const u8,
                                    total,
                                )
                                .to_vec()
                            };
                            let port = unsafe { from_wide_ptr(info.pPortName) };
                            return Ok((bytes, port));
                        }
                    }
                }
            }
        }

        // Fallback if pDevMode was null in EnumPrintersW: zero-initialized standard DEVMODEW
        let mut dm = DEVMODEW::default();
        dm.dmSize = std::mem::size_of::<DEVMODEW>() as u16;
        let bytes = unsafe {
            std::slice::from_raw_parts(
                (&dm as *const DEVMODEW) as *const u8,
                std::mem::size_of::<DEVMODEW>(),
            )
            .to_vec()
        };
        Ok((bytes, String::new()))
    }

    pub fn get_printer_capabilities_win32(
        printer_name: &str,
    ) -> Result<PrinterCapabilities, String> {
        let (dm_buf, port_name) = read_printer_devmode_buf(printer_name)?;
        let dm = unsafe { &*(dm_buf.as_ptr() as *const DEVMODEW) };
        let name_w = to_wide(printer_name);
        let port_w = to_wide(&port_name);

        // Paper sizes
        let mut papers = Vec::new();
        let n_papers = unsafe {
            DeviceCapabilitiesW(name_w.as_ptr(), port_w.as_ptr(), DC_PAPERS, null_mut(), dm)
        };
        if n_papers > 0 {
            let n = n_papers as usize;
            let mut ids = vec![0u16; n];
            let mut names = vec![0u16; n * 64];
            let mut sizes = vec![windows_sys::Win32::Foundation::POINT { x: 0, y: 0 }; n];
            unsafe {
                DeviceCapabilitiesW(
                    name_w.as_ptr(),
                    port_w.as_ptr(),
                    DC_PAPERS,
                    ids.as_mut_ptr(),
                    dm,
                );
                DeviceCapabilitiesW(
                    name_w.as_ptr(),
                    port_w.as_ptr(),
                    DC_PAPERNAMES,
                    names.as_mut_ptr(),
                    dm,
                );
                DeviceCapabilitiesW(
                    name_w.as_ptr(),
                    port_w.as_ptr(),
                    DC_PAPERSIZE,
                    sizes.as_mut_ptr() as *mut u16,
                    dm,
                );
            }
            for i in 0..n {
                let label = from_wide_fixed(&names[i * 64..(i + 1) * 64]);
                if !label.is_empty() {
                    papers.push(PrinterPaperSize {
                        id: ids[i],
                        name: label,
                        width_mm: (sizes[i].x as f32) / 10.0,
                        height_mm: (sizes[i].y as f32) / 10.0,
                    });
                }
            }
        }

        // Paper bins / trays
        let mut bins = Vec::new();
        let n_bins = unsafe {
            DeviceCapabilitiesW(name_w.as_ptr(), port_w.as_ptr(), DC_BINS, null_mut(), dm)
        };
        if n_bins > 0 {
            let n = n_bins as usize;
            let mut ids = vec![0u16; n];
            let mut names = vec![0u16; n * 24];
            unsafe {
                DeviceCapabilitiesW(
                    name_w.as_ptr(),
                    port_w.as_ptr(),
                    DC_BINS,
                    ids.as_mut_ptr(),
                    dm,
                );
                DeviceCapabilitiesW(
                    name_w.as_ptr(),
                    port_w.as_ptr(),
                    DC_BINNAMES,
                    names.as_mut_ptr(),
                    dm,
                );
            }
            for i in 0..n {
                let label = from_wide_fixed(&names[i * 24..(i + 1) * 24]);
                if !label.is_empty() {
                    bins.push(PrinterOptionItem {
                        id: ids[i] as u32,
                        name: label,
                    });
                }
            }
        }

        // Media types
        let mut media_types = Vec::new();
        let n_media = unsafe {
            DeviceCapabilitiesW(
                name_w.as_ptr(),
                port_w.as_ptr(),
                DC_MEDIATYPES,
                null_mut(),
                dm,
            )
        };
        if n_media > 0 {
            let n = n_media as usize;
            let mut ids = vec![0u32; n];
            let mut names = vec![0u16; n * 64];
            unsafe {
                DeviceCapabilitiesW(
                    name_w.as_ptr(),
                    port_w.as_ptr(),
                    DC_MEDIATYPES,
                    ids.as_mut_ptr() as *mut u16,
                    dm,
                );
                DeviceCapabilitiesW(
                    name_w.as_ptr(),
                    port_w.as_ptr(),
                    DC_MEDIATYPENAMES,
                    names.as_mut_ptr(),
                    dm,
                );
            }
            for i in 0..n {
                let label = from_wide_fixed(&names[i * 64..(i + 1) * 64]);
                if !label.is_empty() {
                    media_types.push(PrinterOptionItem {
                        id: ids[i],
                        name: label,
                    });
                }
            }
        }

        // Resolutions
        let mut resolutions = Vec::new();
        let n_res = unsafe {
            DeviceCapabilitiesW(
                name_w.as_ptr(),
                port_w.as_ptr(),
                DC_ENUMRESOLUTIONS,
                null_mut(),
                dm,
            )
        };
        if n_res > 0 {
            let n = n_res as usize;
            let mut pairs = vec![0i32; n * 2];
            unsafe {
                DeviceCapabilitiesW(
                    name_w.as_ptr(),
                    port_w.as_ptr(),
                    DC_ENUMRESOLUTIONS,
                    pairs.as_mut_ptr() as *mut u16,
                    dm,
                );
            }
            for i in 0..n {
                let xd = pairs[i * 2];
                let yd = pairs[i * 2 + 1];
                if xd > 0 && yd > 0 {
                    let label = if xd == yd {
                        format!("{xd} DPI")
                    } else {
                        format!("{xd} × {yd} DPI")
                    };
                    resolutions.push(PrinterResolutionOption {
                        x_dpi: xd,
                        y_dpi: yd,
                        label,
                    });
                }
            }
        }

        let supports_duplex = unsafe {
            DeviceCapabilitiesW(name_w.as_ptr(), port_w.as_ptr(), DC_DUPLEX, null_mut(), dm) == 1
        };
        let supports_color = unsafe {
            DeviceCapabilitiesW(
                name_w.as_ptr(),
                port_w.as_ptr(),
                DC_COLORDEVICE,
                null_mut(),
                dm,
            ) == 1
        };
        let supports_collate = unsafe {
            DeviceCapabilitiesW(name_w.as_ptr(), port_w.as_ptr(), DC_COLLATE, null_mut(), dm) == 1
        };
        let max_copies_raw = unsafe {
            DeviceCapabilitiesW(name_w.as_ptr(), port_w.as_ptr(), DC_COPIES, null_mut(), dm)
        };
        let max_copies = if max_copies_raw > 1 {
            (max_copies_raw.min(999)) as u16
        } else {
            99
        };

        // Hardware printable margins via Information Context
        let mut margins_mm = PrinterMarginsMm {
            left: 4.2,
            top: 4.2,
            right: 4.2,
            bottom: 4.2,
        };
        let driver_w = to_wide("WINSPOOL");
        let hic = unsafe { CreateICW(driver_w.as_ptr(), name_w.as_ptr(), null(), dm) };
        if !hic.is_null() {
            let _ic_guard = DcGuard(hic);
            let dpi_x = unsafe { GetDeviceCaps(hic, LOGPIXELSX as i32) }.max(72) as f32;
            let dpi_y = unsafe { GetDeviceCaps(hic, LOGPIXELSY as i32) }.max(72) as f32;
            let phys_w = unsafe { GetDeviceCaps(hic, PHYSICALWIDTH as i32) } as f32;
            let phys_h = unsafe { GetDeviceCaps(hic, PHYSICALHEIGHT as i32) } as f32;
            let horz = unsafe { GetDeviceCaps(hic, HORZRES as i32) } as f32;
            let vert = unsafe { GetDeviceCaps(hic, VERTRES as i32) } as f32;
            let off_x = unsafe { GetDeviceCaps(hic, PHYSICALOFFSETX as i32) } as f32;
            let off_y = unsafe { GetDeviceCaps(hic, PHYSICALOFFSETY as i32) } as f32;
            let px_to_mm_x = 25.4 / dpi_x;
            let px_to_mm_y = 25.4 / dpi_y;
            margins_mm = PrinterMarginsMm {
                left: (off_x * px_to_mm_x).max(0.0),
                top: (off_y * px_to_mm_y).max(0.0),
                right: ((phys_w - off_x - horz).max(0.0)) * px_to_mm_x,
                bottom: ((phys_h - off_y - vert).max(0.0)) * px_to_mm_y,
            };
        }

        let dev0 = unsafe { &dm.Anonymous1.Anonymous1 };
        let default_orientation = if dev0.dmOrientation == DMORIENT_LANDSCAPE as i16 {
            "landscape"
        } else {
            "portrait"
        }
        .to_string();
        let default_color = if !supports_color || dm.dmColor == DMCOLOR_MONOCHROME {
            "monochrome"
        } else {
            "color"
        }
        .to_string();
        let default_duplex = if !supports_duplex {
            "simplex"
        } else if dm.dmDuplex == DMDUP_VERTICAL {
            "vertical"
        } else if dm.dmDuplex == DMDUP_HORIZONTAL {
            "horizontal"
        } else {
            "simplex"
        }
        .to_string();

        Ok(PrinterCapabilities {
            printer_name: printer_name.to_string(),
            papers,
            bins,
            media_types,
            resolutions,
            default_paper_id: if dev0.dmPaperSize > 0 {
                Some(dev0.dmPaperSize as u16)
            } else {
                None
            },
            default_bin_id: if dev0.dmDefaultSource > 0 {
                Some(dev0.dmDefaultSource as u32)
            } else {
                None
            },
            default_media_type_id: if dm.dmMediaType > 0 {
                Some(dm.dmMediaType)
            } else {
                None
            },
            default_orientation,
            default_color,
            default_duplex,
            supports_duplex,
            supports_color,
            supports_collate,
            max_copies,
            margins_mm,
        })
    }

    pub fn open_printer_driver_properties_win32(
        hwnd: HWND,
        printer_name: &str,
    ) -> Result<DriverSelectedProps, String> {
        let (mut dm_buf, _) = read_printer_devmode_buf(printer_name)?;
        let name_w = to_wide(printer_name);
        let mut hprinter = PRINTER_HANDLE { Value: null_mut() };
        let opened = unsafe { OpenPrinterW(name_w.as_ptr(), &mut hprinter, null()) };
        if opened == 0 || hprinter.Value.is_null() {
            return Err(format!("Could not open printer \"{printer_name}\""));
        }
        let _guard = PrinterGuard(hprinter);

        let in_buf = dm_buf.clone();
        let rc = unsafe {
            DocumentPropertiesW(
                hwnd,
                hprinter,
                name_w.as_ptr(),
                dm_buf.as_mut_ptr() as *mut DEVMODEW,
                in_buf.as_ptr() as *const DEVMODEW,
                DM_IN_PROMPT_FLAG | DM_IN_BUFFER_FLAG | DM_OUT_BUFFER_FLAG,
            )
        };
        if rc != 1 {
            return Ok(DriverSelectedProps {
                accepted: false,
                paper_id: None,
                bin_id: None,
                orientation: "portrait".to_string(),
                color: "color".to_string(),
                duplex: "simplex".to_string(),
                copies: 1,
            });
        }

        let dm = unsafe { &*(dm_buf.as_ptr() as *const DEVMODEW) };
        let dev0 = unsafe { &dm.Anonymous1.Anonymous1 };
        Ok(DriverSelectedProps {
            accepted: true,
            paper_id: if dev0.dmPaperSize > 0 {
                Some(dev0.dmPaperSize as u16)
            } else {
                None
            },
            bin_id: if dev0.dmDefaultSource > 0 {
                Some(dev0.dmDefaultSource as u32)
            } else {
                None
            },
            orientation: if dev0.dmOrientation == DMORIENT_LANDSCAPE as i16 {
                "landscape"
            } else {
                "portrait"
            }
            .to_string(),
            color: if dm.dmColor == DMCOLOR_MONOCHROME {
                "monochrome"
            } else {
                "color"
            }
            .to_string(),
            duplex: match dm.dmDuplex {
                DMDUP_VERTICAL => "vertical",
                DMDUP_HORIZONTAL => "horizontal",
                _ => "simplex",
            }
            .to_string(),
            copies: (dev0.dmCopies.max(1) as u16).min(99),
        })
    }

    fn apply_devmode_settings(
        dm: &mut DEVMODEW,
        orientation_is_landscape: bool,
        req: &DirectPrintRequest,
    ) {
        dm.dmFields |= DM_ORIENTATION | DM_COPIES | DM_COLOR | DM_DUPLEX | DM_COLLATE;
        dm.Anonymous1.Anonymous1.dmOrientation = if orientation_is_landscape {
            DMORIENT_LANDSCAPE as i16
        } else {
            DMORIENT_PORTRAIT as i16
        };
        // Handle multi-copy & collation cleanly in our spool loop so every driver produces exact copies
        dm.Anonymous1.Anonymous1.dmCopies = 1;
        dm.dmCollate = if req.collate {
            DMCOLLATE_TRUE
        } else {
            DMCOLLATE_FALSE
        };
        dm.dmColor = if req.color_mode == "monochrome" {
            DMCOLOR_MONOCHROME
        } else {
            DMCOLOR_COLOR
        };
        dm.dmDuplex = match req.duplex.as_str() {
            "vertical" => DMDUP_VERTICAL,
            "horizontal" => DMDUP_HORIZONTAL,
            _ => DMDUP_SIMPLEX,
        };
        if let Some(pid) = req.paper_id {
            dm.dmFields |= DM_PAPERSIZE;
            dm.Anonymous1.Anonymous1.dmPaperSize = pid as i16;
        }
        if let Some(bid) = req.bin_id {
            dm.dmFields |= DM_DEFAULTSOURCE;
            dm.Anonymous1.Anonymous1.dmDefaultSource = bid as i16;
        }
        if let Some(mid) = req.media_type_id {
            dm.dmFields |= DM_MEDIATYPE;
            dm.dmMediaType = mid;
        }
        if let Some(q) = req.quality_dpi {
            dm.dmFields |= DM_PRINTQUALITY;
            dm.Anonymous1.Anonymous1.dmPrintQuality = q;
        }
    }

    struct PreparedDibPage {
        width: u32,
        height: u32,
        width_mm: f32,
        height_mm: f32,
        bgra_top_down: Vec<u8>,
    }

    pub fn print_pages_direct_win32(req: DirectPrintRequest) -> Result<DirectPrintResult, String> {
        if req.pages.is_empty() {
            return Err("No pages selected to print".to_string());
        }

        let monochrome = req.color_mode == "monochrome";
        let mut prepared = Vec::with_capacity(req.pages.len());
        for (idx, p) in req.pages.iter().enumerate() {
            let dyn_img = image::load_from_memory(&p.png_bytes)
                .map_err(|e| format!("Failed decoding page {}: {e}", idx + 1))?;
            let (w, h) = dyn_img.dimensions();
            let rgba = dyn_img.to_rgba8();
            let raw = rgba.as_raw();
            let mut bgra = Vec::with_capacity((w * h * 4) as usize);
            for chunk in raw.chunks_exact(4) {
                let a = chunk[3] as u32;
                let inv = 255 - a;
                let r = ((chunk[0] as u32 * a + 255 * inv) / 255) as u8;
                let g = ((chunk[1] as u32 * a + 255 * inv) / 255) as u8;
                let b = ((chunk[2] as u32 * a + 255 * inv) / 255) as u8;
                if monochrome {
                    let lum = ((r as u32 * 299 + g as u32 * 587 + b as u32 * 114) / 1000) as u8;
                    bgra.push(lum);
                    bgra.push(lum);
                    bgra.push(lum);
                    bgra.push(0);
                } else {
                    bgra.push(b);
                    bgra.push(g);
                    bgra.push(r);
                    bgra.push(0);
                }
            }
            prepared.push(PreparedDibPage {
                width: w,
                height: h,
                width_mm: p.width_mm,
                height_mm: p.height_mm,
                bgra_top_down: bgra,
            });
        }

        let (mut dm_buf, _) = read_printer_devmode_buf(&req.printer_name)?;
        let name_w = to_wide(&req.printer_name);
        let mut hprinter = PRINTER_HANDLE { Value: null_mut() };
        let opened = unsafe { OpenPrinterW(name_w.as_ptr(), &mut hprinter, null()) };
        if opened == 0 || hprinter.Value.is_null() {
            return Err(format!("Could not open printer \"{}\"", req.printer_name));
        }
        let _pguard = PrinterGuard(hprinter);

        let initial_landscape = match req.orientation.as_str() {
            "landscape" => true,
            "portrait" => false,
            _ => prepared[0].width_mm > prepared[0].height_mm,
        };

        {
            let dm = unsafe { &mut *(dm_buf.as_mut_ptr() as *mut DEVMODEW) };
            apply_devmode_settings(dm, initial_landscape, &req);
        }
        // Merge user settings into printer DEVMODEW cleanly; fallback to direct DEVMODEW if driver blocks
        let merged = unsafe {
            DocumentPropertiesW(
                0 as HWND,
                hprinter,
                name_w.as_ptr(),
                dm_buf.as_mut_ptr() as *mut DEVMODEW,
                dm_buf.as_ptr() as *const DEVMODEW,
                DM_IN_BUFFER_FLAG | DM_OUT_BUFFER_FLAG,
            )
        };
        let dm_for_dc = if merged >= 0 {
            dm_buf.as_ptr() as *const DEVMODEW
        } else {
            dm_buf.as_ptr() as *const DEVMODEW
        };

        let driver_w = to_wide("WINSPOOL");
        let hdc = unsafe {
            CreateDCW(
                driver_w.as_ptr(),
                name_w.as_ptr(),
                null(),
                dm_for_dc,
            )
        };
        if hdc.is_null() {
            return Err(format!(
                "Unable to create printer device context for \"{}\"",
                req.printer_name
            ));
        }
        let _dc_guard = DcGuard(hdc);

        let doc_name = to_wide(if req.document_title.trim().is_empty() {
            "Simple Print Job"
        } else {
            req.document_title.trim()
        });
        let doc_info = DOCINFOW {
            cbSize: std::mem::size_of::<DOCINFOW>() as i32,
            lpszDocName: doc_name.as_ptr(),
            lpszOutput: null(),
            lpszDatatype: null(),
            fwType: 0,
        };

        let job_id = unsafe { StartDocW(hdc, &doc_info) };
        if job_id <= 0 {
            return Err(format!(
                "Failed starting print job on \"{}\"",
                req.printer_name
            ));
        }

        let copies = req.copies.max(1) as usize;
        let mut order: Vec<usize> = Vec::with_capacity(prepared.len() * copies);
        if req.collate {
            for _ in 0..copies {
                for idx in 0..prepared.len() {
                    order.push(idx);
                }
            }
        } else {
            for idx in 0..prepared.len() {
                for _ in 0..copies {
                    order.push(idx);
                }
            }
        }

        let mut last_landscape = initial_landscape;
        for &page_idx in &order {
            let page = &prepared[page_idx];
            if req.orientation == "auto" {
                let want_landscape = page.width_mm > page.height_mm;
                if want_landscape != last_landscape {
                    let dm = unsafe { &mut *(dm_buf.as_mut_ptr() as *mut DEVMODEW) };
                    apply_devmode_settings(dm, want_landscape, &req);
                    unsafe {
                        ResetDCW(hdc, dm_buf.as_ptr() as *const DEVMODEW);
                    }
                    last_landscape = want_landscape;
                }
            }

            if unsafe { StartPage(hdc) } <= 0 {
                unsafe {
                    EndDoc(hdc);
                }
                return Err("Printer driver failed on StartPage".to_string());
            }

            unsafe {
                SetStretchBltMode(hdc, HALFTONE as i32);
            }
            let dpi_x = unsafe { GetDeviceCaps(hdc, LOGPIXELSX as i32) };
            let dpi_y = unsafe { GetDeviceCaps(hdc, LOGPIXELSY as i32) };
            let phys_w = unsafe { GetDeviceCaps(hdc, PHYSICALWIDTH as i32) };
            let phys_h = unsafe { GetDeviceCaps(hdc, PHYSICALHEIGHT as i32) };
            let off_x = unsafe { GetDeviceCaps(hdc, PHYSICALOFFSETX as i32) };
            let off_y = unsafe { GetDeviceCaps(hdc, PHYSICALOFFSETY as i32) };
            let horz_res = unsafe { GetDeviceCaps(hdc, HORZRES as i32) };
            let vert_res = unsafe { GetDeviceCaps(hdc, VERTRES as i32) };

            let (dx, dy, dw, dh) = compute_print_dest_rect(
                page.width_mm,
                page.height_mm,
                page.width,
                page.height,
                phys_w,
                phys_h,
                off_x,
                off_y,
                horz_res,
                vert_res,
                dpi_x,
                dpi_y,
                &req.scale_mode,
            );

            let bmi = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: page.width as i32,
                    biHeight: -(page.height as i32), // top-down DIB
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB,
                    biSizeImage: 0,
                    biXPelsPerMeter: 0,
                    biYPelsPerMeter: 0,
                    biClrUsed: 0,
                    biClrImportant: 0,
                },
                bmiColors: [unsafe { std::mem::zeroed() }],
            };

            let scanlines = unsafe {
                StretchDIBits(
                    hdc,
                    dx,
                    dy,
                    dw,
                    dh,
                    0,
                    0,
                    page.width as i32,
                    page.height as i32,
                    page.bgra_top_down.as_ptr() as *const core::ffi::c_void,
                    &bmi,
                    DIB_RGB_COLORS,
                    0x00CC0020, // SRCCOPY
                )
            };
            unsafe {
                EndPage(hdc);
            }
            if scanlines == 0 {
                unsafe {
                    EndDoc(hdc);
                }
                return Err("Failed writing page bitmap to printer spooler".to_string());
            }
        }

        unsafe {
            EndDoc(hdc);
        }

        Ok(DirectPrintResult {
            printer_name: req.printer_name,
            sheets_spooled: order.len(),
        })
    }
}

#[tauri::command]
pub fn list_printers() -> Result<Vec<PrinterSummary>, String> {
    #[cfg(target_os = "windows")]
    {
        win32_print::list_printers_win32()
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(Vec::new())
    }
}

#[tauri::command]
pub fn get_printer_capabilities(printer_name: String) -> Result<PrinterCapabilities, String> {
    #[cfg(target_os = "windows")]
    {
        win32_print::get_printer_capabilities_win32(&printer_name)
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err(format!("Unsupported platform for printer {printer_name}"))
    }
}

#[tauri::command]
pub fn open_printer_driver_properties(
    app: AppHandle,
    printer_name: String,
) -> Result<DriverSelectedProps, String> {
    #[cfg(target_os = "windows")]
    {
        let hwnd = app
            .get_webview_window("main")
            .and_then(|w| w.hwnd().ok())
            .map(|h| h.0 as windows_sys::Win32::Foundation::HWND)
            .unwrap_or(std::ptr::null_mut());
        win32_print::open_printer_driver_properties_win32(hwnd, &printer_name)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, printer_name);
        Err("Driver properties dialog is only supported on Windows".to_string())
    }
}

#[tauri::command]
pub fn print_pages_direct(request: DirectPrintRequest) -> Result<DirectPrintResult, String> {
    #[cfg(target_os = "windows")]
    {
        win32_print::print_pages_direct_win32(request)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = request;
        Err("Direct printing requires Windows".to_string())
    }
}

#[tauri::command]
pub fn print_pdf_native(app: AppHandle, pdf_bytes: Vec<u8>) -> Result<(), String> {
    let temp_dir = app
        .path()
        .temp_dir()
        .map_err(|e| format!("Temp dir error: {e}"))?;
    fs::create_dir_all(&temp_dir).map_err(|e| format!("Temp dir create error: {e}"))?;

    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let pdf_path = temp_dir.join(format!("SimplePrint_{ts}.pdf"));
    fs::write(&pdf_path, &pdf_bytes).map_err(|e| format!("Failed writing temp PDF: {e}"))?;

    #[cfg(target_os = "windows")]
    {
        let escaped = pdf_path.to_string_lossy().replace('\'', "''");
        let status = Command::new("powershell")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                &format!("Start-Process -FilePath '{escaped}' -Verb Print"),
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .status();

        if status.as_ref().map(|s| s.success()).unwrap_or(false) {
            return Ok(());
        }
        return Err("Default PDF print verb unavailable; use Simple Print's built-in printer dialog.".to_string());
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = Command::new("xdg-open")
            .arg(&pdf_path)
            .spawn()
            .map_err(|e| format!("Failed opening PDF: {e}"))?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn computes_actual_and_fit_print_rectangles() {
        // A4 210x297mm on 600 DPI printer with 100px (4.23mm) margins
        let (dx, dy, dw, dh) = compute_print_dest_rect(
            210.0,
            297.0,
            2480,
            3508,
            4961,
            7016,
            100,
            100,
            4761,
            6816,
            600,
            600,
            "actual",
        );
        assert_eq!(dw, 4961);
        assert_eq!(dh, 7016);
        assert_eq!(dx, -100);
        assert_eq!(dy, -100);

        let (fx, fy, fw, fh) = compute_print_dest_rect(
            210.0,
            297.0,
            2480,
            3508,
            4961,
            7016,
            100,
            100,
            4761,
            6816,
            600,
            600,
            "fit",
        );
        assert!(fw <= 4761 && fh <= 6816);
        assert!(fx >= 0 && fy >= 0);
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn enumerates_windows_printers_cleanly() {
        let printers = list_printers().expect("EnumPrintersW should succeed cleanly");
        assert!(
            !printers.is_empty(),
            "Windows should expose at least Microsoft Print to PDF / virtual printer"
        );
        if let Some(first) = printers.iter().find(|p| !p.is_offline).or(printers.first()) {
            let caps = get_printer_capabilities(first.name.clone())
                .expect("should read printer capabilities");
            assert_eq!(caps.printer_name, first.name);
        }
    }
}
