import { invoke } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { save } from '@tauri-apps/plugin-dialog';
import { readFile, writeFile } from '@tauri-apps/plugin-fs';

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

export function isTauriDesktop(): boolean {
  return typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);
}

function guessMimeFromName(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.txt')) return 'text/plain';
  return 'image/png';
}

export async function nativeSavePdfBytes(bytes: Uint8Array, defaultFilename: string): Promise<boolean> {
  if (!isTauriDesktop()) return false;
  const chosenPath = await save({
    title: 'Save Print-Ready PDF',
    defaultPath: defaultFilename,
    filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
  });
  if (!chosenPath) return true; // user cancelled cleanly
  await writeFile(chosenPath, bytes);
  return true;
}

export async function nativePrintPdfBytes(bytes: Uint8Array): Promise<boolean> {
  if (!isTauriDesktop()) return false;
  await invoke('print_pdf_native', { pdfBytes: Array.from(bytes) });
  return true;
}

export interface PrinterSummary {
  name: string;
  driverName: string;
  portName: string;
  location: string;
  statusLabel: string;
  isDefault: boolean;
  isOffline: boolean;
  hasError: boolean;
  queuedJobs: number;
}

export interface PrinterPaperSize {
  id: number;
  name: string;
  widthMm: number;
  heightMm: number;
}

export interface PrinterOptionItem {
  id: number;
  name: string;
}

export interface PrinterResolutionOption {
  xDpi: number;
  yDpi: number;
  label: string;
}

export interface PrinterMarginsMm {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface PrinterCapabilities {
  printerName: string;
  papers: PrinterPaperSize[];
  bins: PrinterOptionItem[];
  mediaTypes: PrinterOptionItem[];
  resolutions: PrinterResolutionOption[];
  defaultPaperId?: number | null;
  defaultBinId?: number | null;
  defaultMediaTypeId?: number | null;
  defaultOrientation: 'portrait' | 'landscape' | string;
  defaultColor: 'color' | 'monochrome' | string;
  defaultDuplex: 'simplex' | 'vertical' | 'horizontal' | string;
  supportsDuplex: boolean;
  supportsColor: boolean;
  supportsCollate: boolean;
  maxCopies: number;
  marginsMm: PrinterMarginsMm;
}

export interface DriverSelectedProps {
  accepted: boolean;
  paperId?: number | null;
  binId?: number | null;
  orientation: 'portrait' | 'landscape' | string;
  color: 'color' | 'monochrome' | string;
  duplex: 'simplex' | 'vertical' | 'horizontal' | string;
  copies: number;
}

export interface DirectPrintPagePayload {
  pngBytes: number[];
  widthMm: number;
  heightMm: number;
}

export interface DirectPrintRequestPayload {
  printerName: string;
  documentTitle: string;
  pages: DirectPrintPagePayload[];
  copies: number;
  collate: boolean;
  orientation: 'auto' | 'portrait' | 'landscape';
  paperId: number | null;
  binId: number | null;
  mediaTypeId: number | null;
  colorMode: 'color' | 'monochrome';
  duplex: 'simplex' | 'vertical' | 'horizontal';
  qualityDpi: number | null;
  scaleMode: 'actual' | 'fit' | 'shrink';
}

export interface DirectPrintResult {
  printerName: string;
  sheetsSpooled: number;
}

export async function nativeListPrinters(): Promise<PrinterSummary[]> {
  if (!isTauriDesktop()) return [];
  return await invoke<PrinterSummary[]>('list_printers');
}

export async function nativeGetPrinterCapabilities(
  printerName: string
): Promise<PrinterCapabilities> {
  return await invoke<PrinterCapabilities>('get_printer_capabilities', { printerName });
}

export async function nativeOpenPrinterDriverProperties(
  printerName: string
): Promise<DriverSelectedProps> {
  return await invoke<DriverSelectedProps>('open_printer_driver_properties', { printerName });
}

export async function nativePrintPagesDirect(
  request: DirectPrintRequestPayload
): Promise<DirectPrintResult> {
  return await invoke<DirectPrintResult>('print_pages_direct', { request });
}

export interface AppUpdateInfo {
  currentVersion: string;
  os: string;
  arch: string;
}

export async function nativeGetAppUpdateInfo(): Promise<AppUpdateInfo> {
  if (!isTauriDesktop()) {
    return { currentVersion: '1.0.0', os: 'web', arch: 'browser' };
  }
  return await invoke<AppUpdateInfo>('get_app_update_info');
}

export async function nativeCheckInternetConnected(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return false;
  if (!isTauriDesktop()) return typeof navigator !== 'undefined' ? navigator.onLine : true;
  try {
    return await invoke<boolean>('check_internet_connected');
  } catch {
    return false;
  }
}

export async function nativeFetchRemoteManifest(manifestUrl: string): Promise<string> {
  return await invoke<string>('fetch_remote_manifest_json', { manifestUrl });
}

export async function nativeDownloadAndInstallUpdate(
  downloadUrl: string,
  expectedSha256: string | null,
  silent: boolean
): Promise<void> {
  await invoke('download_and_install_update_from_url', {
    downloadUrl,
    expectedSha256,
    silent,
  });
}

interface NativeClipboardItem {
  name: string;
  mimeType: string;
  bytes: number[];
}

export async function nativeReadClipboardFiles(): Promise<File[] | null> {
  if (!isTauriDesktop()) return null;
  try {
    const items = await invoke<NativeClipboardItem[]>('read_system_clipboard_files');
    return items.map(
      (it) => new File([new Uint8Array(it.bytes)], it.name, { type: it.mimeType })
    );
  } catch {
    return [];
  }
}

export async function nativeReadPathsToFiles(paths: string[]): Promise<File[]> {
  const out: File[] = [];
  for (const fullPath of paths) {
    try {
      const bytes = await readFile(fullPath);
      const name = fullPath.split(/[\\/]/).pop() || `file-${Date.now()}`;
      out.push(new File([bytes], name, { type: guessMimeFromName(name) }));
    } catch {
      // Skip unreadable directories or protected paths
    }
  }
  return out;
}

export async function subscribeNativeFileDrop(
  onDropFiles: (files: File[]) => void,
  onDragStateChange: (dragging: boolean) => void
): Promise<() => void> {
  if (!isTauriDesktop()) return () => {};
  const unlisten = await getCurrentWebview().onDragDropEvent((event) => {
    if (event.payload.type === 'enter' || event.payload.type === 'over') {
      onDragStateChange(true);
    } else if (event.payload.type === 'leave') {
      onDragStateChange(false);
    } else if (event.payload.type === 'drop') {
      onDragStateChange(false);
      const paths = event.payload.paths;
      if (paths.length > 0) {
        void nativeReadPathsToFiles(paths).then((files) => {
          if (files.length > 0) onDropFiles(files);
        });
      }
    }
  });
  return unlisten;
}

export async function nativeRemovePortraitBg(imageBytes: Uint8Array): Promise<string> {
  const pngBytes = await invoke<number[]>('remove_bg_native', {
    imageBytes: Array.from(imageBytes),
  });
  const blob = new Blob([new Uint8Array(pngBytes)], { type: 'image/png' });
  return await new Promise<string>((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.readAsDataURL(blob);
  });
}
