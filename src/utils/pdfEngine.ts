import { PDFDocument, rgb, StandardFonts, degrees } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { ID_CARD_MM, mmToPt, PAPER_SPECS, PASSPORT_SHEET_SPECS } from '../constants/printSpecs';
import type {
  PaperSize,
  PassportSheetSize,
  PlacedDocumentItem,
  PlacedPhotoItem,
  UploadedPrintFile,
} from '../types/print';
import { applyImageAdjustments } from './imageProcessing';
import {
  isTauriDesktop,
  nativeSavePdfBytes,
} from './platformBridge';
import { usePrintStore } from '../store/usePrintStore';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

/**
 * Render a single PDF page (1-based) to a crisp PNG data URL using PDF.js Web Worker.
 */
export async function renderPdfPageToDataUrl(
  bytes: Uint8Array,
  pageNumber: number,
  targetWidth = 680
): Promise<string> {
  const copy = bytes.slice();
  const loadingTask = pdfjsLib.getDocument({ data: copy });
  const pdf = await loadingTask.promise;
  const page = await pdf.getPage(pageNumber);
  const baseViewport = page.getViewport({ scale: 1 });
  const scale = targetWidth / baseViewport.width;
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  await page.render({ canvasContext: ctx, viewport, canvas }).promise;
  const dataUrl = canvas.toDataURL('image/png');
  await pdf.destroy();
  return dataUrl;
}

/**
 * Read PDF metadata (total page count, aspect ratio, + initial page previews) in milliseconds.
 */
export async function inspectPdfBytes(bytes: Uint8Array): Promise<{
  totalPages: number;
  aspectRatio: number;
  pagePreviews: Record<number, string>;
}> {
  const copy = bytes.slice();
  const loadingTask = pdfjsLib.getDocument({ data: copy });
  const pdf = await loadingTask.promise;
  const totalPages = pdf.numPages;

  const firstPage = await pdf.getPage(1);
  const baseVp = firstPage.getViewport({ scale: 1 });
  const aspectRatio = baseVp.width / Math.max(1, baseVp.height);

  // Pre-render up to first 6 pages right away so preview canvas opens instantaneously
  const previews: Record<number, string> = {};
  const eagerCount = Math.min(totalPages, 6);
  for (let p = 1; p <= eagerCount; p++) {
    const page = p === 1 ? firstPage : await pdf.getPage(p);
    const vp1 = page.getViewport({ scale: 1 });
    const scale = 520 / vp1.width;
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      await page.render({ canvasContext: ctx, viewport, canvas }).promise;
      previews[p] = canvas.toDataURL('image/png');
    }
  }

  await pdf.destroy();
  return { totalPages, aspectRatio, pagePreviews: previews };
}

export function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

async function convertDataUrlToGrayscalePng(dataUrl: string): Promise<Uint8Array> {
  const img = await loadHtmlImage(dataUrl);
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth || img.width;
  canvas.height = img.naturalHeight || img.height;
  const ctx = canvas.getContext('2d')!;
  ctx.filter = 'grayscale(100%) contrast(108%)';
  ctx.drawImage(img, 0, 0);
  const blob = await new Promise<Blob>((resolve) =>
    canvas.toBlob((b) => resolve(b!), 'image/png')
  );
  return new Uint8Array(await blob.arrayBuffer());
}

async function dataUrlToUint8Array(dataUrl: string): Promise<{ bytes: Uint8Array; isPng: boolean }> {
  const res = await fetch(dataUrl);
  const buf = await res.arrayBuffer();
  const isPng = dataUrl.startsWith('data:image/png');
  return { bytes: new Uint8Array(buf), isPng };
}

function getPdfRotatedDrawBox(
  xPt: number,
  yPt: number,
  wPt: number,
  hPt: number,
  rotationDeg = 0
): { x: number; y: number; width: number; height: number; rotate?: ReturnType<typeof degrees> } {
  const rot = ((Math.round(rotationDeg / 90) * 90) % 360 + 360) % 360;
  if (rot === 90) {
    return { x: xPt, y: yPt + hPt, width: hPt, height: wPt, rotate: degrees(-90) };
  }
  if (rot === 180) {
    return { x: xPt + wPt, y: yPt + hPt, width: wPt, height: hPt, rotate: degrees(180) };
  }
  if (rot === 270) {
    return { x: xPt + wPt, y: yPt, width: hPt, height: wPt, rotate: degrees(90) };
  }
  return { x: xPt, y: yPt, width: wPt, height: hPt };
}

/**
 * Build exact WYSIWYG print-ready PDF from the user's custom Print Preview placements!
 * Preserves exact dragged/resized/rotated (xMm, yMm, widthMm, heightMm, rotationDeg) on every A4/A3/Legal sheet.
 */
export async function buildPlacedDocumentsPdf(params: {
  files: UploadedPrintFile[];
  placedItems: PlacedDocumentItem[];
  paperSize: PaperSize;
}): Promise<Uint8Array> {
  const { files, placedItems, paperSize } = params;
  const outDoc = await PDFDocument.create();
  const spec = PAPER_SPECS[paperSize];

  const loadedPdfDocs = new Map<string, PDFDocument>();
  for (const f of files) {
    if (f.kind === 'pdf') {
      loadedPdfDocs.set(f.id, await PDFDocument.load(f.bytes));
    }
  }

  const maxSheetIdx = placedItems.reduce((m, it) => Math.max(m, it.sheetIndex), 0);

  for (let s = 0; s <= maxSheetIdx; s++) {
    const sheetItems = placedItems.filter((it) => it.sheetIndex === s);
    if (sheetItems.length === 0) continue;

    const page = outDoc.addPage([spec.widthPt, spec.heightPt]);

    for (const item of sheetItems) {
      const file = files.find((f) => f.id === item.fileId);
      if (!file) continue;

      const xPt = mmToPt(item.xMm);
      const wPt = mmToPt(item.widthMm);
      const hPt = mmToPt(item.heightMm);
      const yPt = spec.heightPt - mmToPt(item.yMm) - hPt;
      const rot = item.rotationDeg ?? 0;

      const needsPixelAdjust =
        item.colorMode === 'bw' ||
        item.brightness !== 1 ||
        item.density !== 1 ||
        item.autoColor;

      if (file.kind === 'pdf' && !needsPixelAdjust) {
        const srcDoc = loadedPdfDocs.get(file.id);
        if (srcDoc) {
          const srcPage = srcDoc.getPage(Math.max(0, Math.min(file.totalPages - 1, item.pageNumber - 1)));
          const embeddedPage = await outDoc.embedPage(srcPage);
          const box = getPdfRotatedDrawBox(xPt, yPt, wPt, hPt, rot);
          page.drawPage(embeddedPage, box);
          continue;
        }
      }

      // Image or adjusted/B&W PDF page
      const srcPreview =
        file.kind === 'pdf'
          ? await renderPdfPageToDataUrl(file.bytes, item.pageNumber, 1400)
          : file.thumbnailUrl!;

      const adjustedDataUrl =
        needsPixelAdjust || rot !== 0
          ? await applyImageAdjustments(srcPreview, {
              brightness: item.brightness,
              density: item.density,
              autoColor: item.autoColor,
              grayscale: item.colorMode === 'bw',
              rotationDeg: rot,
            })
          : srcPreview;

      const { bytes: finalBytes, isPng } = await dataUrlToUint8Array(adjustedDataUrl);
      const embeddedImg = isPng
        ? await outDoc.embedPng(finalBytes)
        : await outDoc.embedJpg(finalBytes);

      page.drawImage(embeddedImg, {
        x: xPt,
        y: yPt,
        width: wPt,
        height: hPt,
      });
    }
  }

  return await outDoc.save();
}

/**
 * Build an exact 300-DPI-accurate multi-sheet PDF for one or multiple persons' Passport Photos
 * using each item's dragged positions and custom dimensions.
 */
export async function buildPassportSheetPdf(params: {
  photoDataUrls: Record<string, string>;
  sheetSize: PassportSheetSize;
  placedItems: PlacedPhotoItem[];
  showCutGuides: boolean;
  addBorder: boolean;
  borderWidthMm?: number;
}): Promise<Uint8Array> {
  const {
    photoDataUrls,
    sheetSize,
    placedItems,
    showCutGuides,
    addBorder,
    borderWidthMm = addBorder ? 0.35 : 0,
  } = params;
  const spec = PASSPORT_SHEET_SPECS[sheetSize];
  const doc = await PDFDocument.create();

  const embeddedByPerson = new Map<string, Awaited<ReturnType<PDFDocument['embedPng']>>>();
  for (const [personId, url] of Object.entries(photoDataUrls)) {
    if (!url) continue;
    const { bytes, isPng } = await dataUrlToUint8Array(url);
    const embedded = isPng ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
    embeddedByPerson.set(personId, embedded);
  }

  const maxSheetIdx = placedItems.reduce((m, it) => Math.max(m, it.sheetIndex), 0);

  for (let s = 0; s <= maxSheetIdx; s++) {
    const page = doc.addPage([spec.widthPt, spec.heightPt]);
    const sheetItems = placedItems.filter((it) => it.sheetIndex === s);

    for (const item of sheetItems) {
      const embedded = embeddedByPerson.get(item.personId);
      if (!embedded) continue;

      const xPt = mmToPt(item.xMm);
      const wPt = mmToPt(item.widthMm);
      const hPt = mmToPt(item.heightMm);
      const yPt = spec.heightPt - mmToPt(item.yMm) - hPt;
      const box = getPdfRotatedDrawBox(xPt, yPt, wPt, hPt, item.rotationDeg ?? 0);

      page.drawImage(embedded, box);

      if (borderWidthMm > 0) {
        page.drawRectangle({
          x: xPt,
          y: yPt,
          width: wPt,
          height: hPt,
          borderColor: rgb(0.58, 0.64, 0.72),
          borderWidth: mmToPt(borderWidthMm),
        });
      }

      if (showCutGuides) {
        const tick = 5;
        const c = rgb(0.45, 0.5, 0.58);
        const corners = [
          [xPt, yPt],
          [xPt + wPt, yPt],
          [xPt, yPt + hPt],
          [xPt + wPt, yPt + hPt],
        ];
        for (const [cx, cy] of corners) {
          page.drawLine({
            start: { x: cx - tick, y: cy },
            end: { x: cx + tick, y: cy },
            thickness: 0.35,
            color: c,
          });
          page.drawLine({
            start: { x: cx, y: cy - tick },
            end: { x: cx, y: cy + tick },
            thickness: 0.35,
            color: c,
          });
        }
      }
    }
  }

  return await doc.save();
}

/**
 * Build A4 real-size ID Card Copy PDF (Front + Back side-by-side at exact 85.6 × 53.98 mm).
 */
export async function buildIdCardPdf(params: {
  frontDataUrl: string;
  backDataUrl?: string | null;
  copies: number;
  isColor: boolean;
}): Promise<Uint8Array> {
  const { frontDataUrl, backDataUrl, copies, isColor } = params;
  const doc = await PDFDocument.create();
  const a4 = PAPER_SPECS.A4;

  const frontBytes = isColor
    ? (await dataUrlToUint8Array(frontDataUrl)).bytes
    : await convertDataUrlToGrayscalePng(frontDataUrl);
  const frontPng =
    !isColor || frontDataUrl.startsWith('data:image/png')
      ? await doc.embedPng(frontBytes)
      : await doc.embedJpg(frontBytes);

  let backEmbedded = null;
  if (backDataUrl) {
    const backBytes = isColor
      ? (await dataUrlToUint8Array(backDataUrl)).bytes
      : await convertDataUrlToGrayscalePng(backDataUrl);
    backEmbedded =
      !isColor || backDataUrl.startsWith('data:image/png')
        ? await doc.embedPng(backBytes)
        : await doc.embedJpg(backBytes);
  }

  const cardW = mmToPt(ID_CARD_MM.width);
  const cardH = mmToPt(ID_CARD_MM.height);
  const gapX = mmToPt(10);
  const gapY = mmToPt(12);
  const startY = a4.heightPt - mmToPt(22) - cardH;

  const rowsPerPage = 4;
  const totalPages = Math.max(1, Math.ceil(copies / rowsPerPage));

  let remaining = copies;
  for (let p = 0; p < totalPages; p++) {
    const page = doc.addPage([a4.widthPt, a4.heightPt]);
    const rowsThisPage = Math.min(rowsPerPage, remaining);
    remaining -= rowsThisPage;

    for (let r = 0; r < rowsThisPage; r++) {
      const y = startY - r * (cardH + gapY);
      const totalRowW = backEmbedded ? cardW * 2 + gapX : cardW;
      const startX = (a4.widthPt - totalRowW) / 2;

      page.drawImage(frontPng, { x: startX, y, width: cardW, height: cardH });
      page.drawRectangle({
        x: startX,
        y,
        width: cardW,
        height: cardH,
        borderColor: rgb(0.78, 0.82, 0.88),
        borderWidth: 0.6,
      });

      if (backEmbedded) {
        const bx = startX + cardW + gapX;
        page.drawImage(backEmbedded, { x: bx, y, width: cardW, height: cardH });
        page.drawRectangle({
          x: bx,
          y,
          width: cardW,
          height: cardH,
          borderColor: rgb(0.78, 0.82, 0.88),
          borderWidth: 0.6,
        });
      }
    }
  }

  return await doc.save();
}

/**
 * Build A4 Photo Collage PDF (1-12 photos auto-arranged cleanly with scissor cut guides).
 */
export async function buildCollagePdf(params: {
  photoUrls: string[];
  showScissorGuides: boolean;
}): Promise<Uint8Array> {
  const { photoUrls, showScissorGuides } = params;
  const doc = await PDFDocument.create();
  const a4 = PAPER_SPECS.A4;
  const page = doc.addPage([a4.widthPt, a4.heightPt]);
  const font = await doc.embedFont(StandardFonts.Helvetica);

  const count = Math.min(12, photoUrls.length);
  const cols = count <= 1 ? 1 : count <= 4 ? 2 : 3;
  const rows = Math.ceil(count / cols);

  const margin = mmToPt(10);
  const gap = mmToPt(6);
  const cellW = (a4.widthPt - margin * 2 - gap * (cols - 1)) / cols;
  const cellH = (a4.heightPt - margin * 2 - gap * (rows - 1)) / rows;

  for (let i = 0; i < count; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = margin + col * (cellW + gap);
    const y = a4.heightPt - margin - (row + 1) * cellH - row * gap;

    const { bytes, isPng } = await dataUrlToUint8Array(photoUrls[i]);
    const embedded = isPng ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);

    const scale = Math.min(cellW / embedded.width, cellH / embedded.height);
    const drawW = embedded.width * scale;
    const drawH = embedded.height * scale;
    const dx = x + (cellW - drawW) / 2;
    const dy = y + (cellH - drawH) / 2;

    page.drawImage(embedded, { x: dx, y: dy, width: drawW, height: drawH });

    if (showScissorGuides) {
      page.drawRectangle({
        x,
        y,
        width: cellW,
        height: cellH,
        borderColor: rgb(0.6, 0.65, 0.72),
        borderWidth: 0.6,
        borderDashArray: [4, 3],
      });
    }
  }

  if (showScissorGuides) {
    page.drawText('Simple Print Collage Sheet · Cut along dashed lines', {
      x: margin,
      y: mmToPt(4),
      size: 7.5,
      font,
      color: rgb(0.5, 0.55, 0.62),
      rotate: degrees(0),
    });
  }

  return await doc.save();
}

export interface RenderedPrintPage {
  pageNumber: number;
  widthMm: number;
  heightMm: number;
  pngBytes: Uint8Array;
}

/**
 * Inspect PDF page count & millimeter dimensions cleanly with PDF.js.
 */
export async function getPdfDocumentPrintMeta(
  pdfBytes: Uint8Array
): Promise<{ totalPages: number; pagesMm: Array<{ widthMm: number; heightMm: number }> }> {
  const copy = pdfBytes.slice();
  const pdf = await pdfjsLib.getDocument({ data: copy }).promise;
  const pagesMm: Array<{ widthMm: number; heightMm: number }> = [];
  const PT_TO_MM = 25.4 / 72;
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const vp = page.getViewport({ scale: 1 });
    pagesMm.push({
      widthMm: Number((vp.width * PT_TO_MM).toFixed(1)),
      heightMm: Number((vp.height * PT_TO_MM).toFixed(1)),
    });
  }
  await pdf.destroy();
  return { totalPages: pagesMm.length, pagesMm };
}

/**
 * Render selected PDF pages to crisp PNG buffers at requested print DPI (e.g. 300 or 600 DPI).
 */
export async function renderPdfPagesAtDpi(
  pdfBytes: Uint8Array,
  pageNumbers: number[],
  dpi = 300,
  onProgress?: (done: number, total: number) => void
): Promise<RenderedPrintPage[]> {
  const copy = pdfBytes.slice();
  const pdf = await pdfjsLib.getDocument({ data: copy }).promise;
  const PT_TO_MM = 25.4 / 72;
  const out: RenderedPrintPage[] = [];

  for (let i = 0; i < pageNumbers.length; i++) {
    const pageNum = pageNumbers[i];
    if (pageNum < 1 || pageNum > pdf.numPages) continue;
    const page = await pdf.getPage(pageNum);
    const baseVp = page.getViewport({ scale: 1 });
    const widthMm = baseVp.width * PT_TO_MM;
    const heightMm = baseVp.height * PT_TO_MM;

    // 72 PDF pt = 1 inch -> dpi / 72 gives exact hardware print pixels, capped safely for massive sheets
    const rawScale = dpi / 72;
    const maxEdge = 5400;
    const clampedScale = Math.min(
      rawScale,
      maxEdge / Math.max(1, baseVp.width),
      maxEdge / Math.max(1, baseVp.height)
    );
    const vp = page.getViewport({ scale: clampedScale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(vp.width));
    canvas.height = Math.max(1, Math.round(vp.height));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise;

    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('PNG encode failed'))),
        'image/png'
      )
    );
    const pngBytes = new Uint8Array(await blob.arrayBuffer());
    out.push({ pageNumber: pageNum, widthMm, heightMm, pngBytes });
    onProgress?.(i + 1, pageNumbers.length);
  }

  await pdf.destroy();
  return out;
}

export function openPdfPrintDialog(
  pdfBytes: Uint8Array,
  title = 'Print Job',
  paperSize?: PaperSize
): void {
  usePrintStore.getState().openPrintDialog({
    pdfBytes,
    title,
    paperSize,
  });
}

export function fallbackBrowserSystemPrint(pdfBytes: Uint8Array): void {
  const blob = new Blob([pdfBytes.slice()], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.src = url;
  document.body.appendChild(iframe);
  iframe.onload = () => {
    setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch {
        window.open(url, '_blank');
      }
    }, 250);
  };
}

export function downloadPdfBytes(pdfBytes: Uint8Array, filename: string): void {
  if (isTauriDesktop()) {
    void nativeSavePdfBytes(pdfBytes, filename);
    return;
  }
  const blob = new Blob([pdfBytes.slice()], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
