export type PaperSize = 'A4' | 'A3' | 'Legal';
export type OrderMode = 'uniform' | 'file-level';
export type ColorMode = 'bw' | 'color';
export type PrintSides = 'single' | 'double';

export type AppStudioMode = 'documents' | 'passport' | 'id-card' | 'collage';

export type DocumentLayoutPreset = '1up' | '2up' | '4up' | 'custom';

export type ScanFilter = 'original' | 'magic' | 'bw' | 'grayscale';

export interface Point2D {
  x: number; // normalized 0..1
  y: number;
}

export interface FinishingAddon {
  id: 'staple' | 'spiral' | 'lamination';
  name: string;
  description: string;
  priceNote: string;
}

export interface PrintLineConfig {
  id: string;
  label: string;
  pageSelectionMode: 'all' | 'custom';
  selectedPages: number[]; // 1-based page numbers
  colorMode: ColorMode;
  sides: PrintSides;
  copies: number;
}

export interface UploadedPrintFile {
  id: string;
  name: string;
  sizeBytes: number;
  mimeType: string;
  kind: 'pdf' | 'image';
  totalPages: number;
  /** Natural aspect ratio (width / height) of page 1 or image */
  aspectRatio: number;
  /** Raw bytes stored in memory for PDF assembly */
  bytes: Uint8Array;
  /** Preview data URL for images or first page thumbnail */
  thumbnailUrl?: string;
  /** Original uncropped image data URL (preserved for re-cropping/edge detection) */
  originalImageUrl?: string;
  /** Cached per-page preview data URLs (1-based index -> dataUrl) */
  pagePreviews: Record<number, string>;
  lines: PrintLineConfig[];
}

export interface PlacedDocumentItem {
  id: string;
  fileId: string;
  lineId: string;
  fileName: string;
  pageNumber: number; // 1-based
  copyIndex: number;
  sheetIndex: number;
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
  colorMode: ColorMode;
  brightness: number; // 0.5 .. 1.5 (default 1)
  density: number; // 0.6 .. 1.8 (default 1)
  autoColor: boolean; // automatic color correction
  rotationDeg?: number; // 0 | 90 | 180 | 270
  previewUrl: string;
}

export type PassportSheetSize = 'A4' | '4x6' | '5x7';
export type SizeUnit = 'mm' | 'cm' | 'inch';
export type PhotoSizeMode = 'fixed' | 'free';

export interface PassportPreset {
  id: string;
  name: string;
  subtitle: string;
  widthMm: number;
  heightMm: number;
}

export interface PassportPerson {
  id: string;
  label: string;
  originalUrl: string;
  cutoutUrl: string | null;
  useCutout: boolean;
  bgEngine: 'ai-wasm' | 'fast-edge' | null;
  bgColor: string;
  copiesInput: string;
  sizeMode: PhotoSizeMode;
  widthMm: number;
  heightMm: number;
  zoom: number;
  offsetY: number;
  brightness: number;
  density: number;
  autoColor: boolean;
  rotationDeg?: number; // 0 | 90 | 180 | 270 (portrait orientation inside tile)
  composedTileUrl: string | null;
}

export interface PlacedPhotoItem {
  id: string;
  personId: string;
  sheetIndex: number;
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
  rotationDeg?: number; // 0 | 90 | 180 | 270 (tile orientation on sheet)
}

export interface SavedPrintJob {
  id: string;
  tokenCode: string;
  createdAt: number;
  title: string;
  jobType: 'documents' | 'passport' | 'id-card' | 'collage';
  summaryText: string;
  totalSheets: number;
  customerName?: string;
  customerMobile?: string;
  /** Print-ready PDF bytes for instant reprint / download */
  pdfBytes: Uint8Array;
  status: 'ready' | 'printed';
}
