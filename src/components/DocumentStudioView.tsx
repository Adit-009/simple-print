import {
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Crop,
  Download,
  Eye,
  FileText,
  Image as ImageIcon,
  Loader2,
  Plus,
  Printer,
  ScanLine,
  Sliders,
  Sparkles,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { FINISHING_ADDONS } from '../constants/printSpecs';
import { useLockWheelToElement } from '../hooks/useLockWheelToElement';
import { computeFileTotalImpressions, usePrintStore } from '../store/usePrintStore';
import type { PaperSize, UploadedPrintFile } from '../types/print';
import {
  fileToDataUrl,
  readFilesFromNavigatorClipboard,
} from '../utils/imageProcessing';
import {
  buildPlacedDocumentsPdf,
  downloadPdfBytes,
  inspectPdfBytes,
  loadHtmlImage,
  openPdfPrintDialog,
} from '../utils/pdfEngine';
import { generateSampleHallTicketPdf } from '../utils/samplePdf';
import { DocumentPreviewCanvas } from './DocumentPreviewCanvas';
import {
  EdgeScannerModal,
  type InitialCropImage,
  type ScannedDocResult,
} from './EdgeScannerModal';
import { PageSelectorModal } from './PageSelectorModal';

export function DocumentStudioView() {
  const {
    paperSize,
    setPaperSize,
    orderMode,
    setOrderMode,
    uniformColor,
    setUniformColor,
    uniformSides,
    setUniformSides,
    uniformCopies,
    setUniformCopies,
    files,
    placedDocs,
    addFiles,
    updateImageFileContent,
    removeFile,
    updatePrintLine,
    addPrintLine,
    removePrintLine,
    selectedAddons,
    toggleAddon,
    pendingDocumentFiles,
    consumePendingDocumentFiles,
  } = usePrintStore();

  const [mobileView, setMobileView] = useState<'setup' | 'preview'>('setup');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [autoEdgeOnUpload, setAutoEdgeOnUpload] = useState(true);

  const [cropModalOpen, setCropModalOpen] = useState(false);
  const [cropTargetFileId, setCropTargetFileId] = useState<string | null>(null);
  const [cropInitialImages, setCropInitialImages] = useState<InitialCropImage[]>([]);

  const [pageModalTarget, setPageModalTarget] = useState<{
    fileId: string;
    lineId: string;
  } | null>(null);

  const multiInputRef = useRef<HTMLInputElement | null>(null);
  const leftPanelRef = useLockWheelToElement(1024);
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);

  const processIncomingFiles = useCallback(
    async (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;

    setIsAnalyzing(true);
    const parsed: UploadedPrintFile[] = [];
    const imagesForEdgeCrop: InitialCropImage[] = [];

    try {
      for (const f of incoming) {
        const isPdf = f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf');
        const id = `doc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

        if (isPdf) {
          const buf = new Uint8Array(await f.arrayBuffer());
          const info = await inspectPdfBytes(buf);
          const allPages = Array.from({ length: info.totalPages }, (_, i) => i + 1);
          parsed.push({
            id,
            name: f.name,
            sizeBytes: f.size,
            mimeType: 'application/pdf',
            kind: 'pdf',
            totalPages: info.totalPages,
            aspectRatio: info.aspectRatio,
            bytes: buf,
            thumbnailUrl: info.pagePreviews[1],
            pagePreviews: info.pagePreviews,
            lines: [
              {
                id: `${id}-line-1`,
                label: 'Section 1',
                pageSelectionMode: 'all',
                selectedPages: allPages,
                colorMode: uniformColor,
                sides: uniformSides,
                copies: 1,
              },
            ],
          });
        } else if (f.type.startsWith('image/')) {
          const dataUrl = await fileToDataUrl(f);
          if (autoEdgeOnUpload) {
            imagesForEdgeCrop.push({ filename: f.name, sourceUrl: dataUrl });
          } else {
            const buf = new Uint8Array(await f.arrayBuffer());
            const img = await loadHtmlImage(dataUrl);
            const ar = (img.naturalWidth || 1) / Math.max(1, img.naturalHeight || 1);
            parsed.push({
              id,
              name: f.name,
              sizeBytes: f.size,
              mimeType: f.type,
              kind: 'image',
              totalPages: 1,
              aspectRatio: ar,
              bytes: buf,
              thumbnailUrl: dataUrl,
              originalImageUrl: dataUrl,
              pagePreviews: { 1: dataUrl },
              lines: [
                {
                  id: `${id}-line-1`,
                  label: 'Image Page',
                  pageSelectionMode: 'all',
                  selectedPages: [1],
                  colorMode: uniformColor,
                  sides: uniformSides,
                  copies: 1,
                },
              ],
            });
          }
        }
      }

      if (parsed.length > 0) addFiles(parsed);
      if (imagesForEdgeCrop.length > 0) {
        setCropTargetFileId(null);
        setCropInitialImages(imagesForEdgeCrop);
        setCropModalOpen(true);
      }
    } finally {
      setIsAnalyzing(false);
    }
  },
    [addFiles, autoEdgeOnUpload, uniformColor, uniformSides]
  );

  // Consume documents routed globally from App.tsx (PDF/Doc drops & Ctrl+V)
  useEffect(() => {
    if (pendingDocumentFiles.length === 0) return;
    const queued = consumePendingDocumentFiles();
    if (queued.length > 0) {
      void processIncomingFiles(queued);
    }
  }, [pendingDocumentFiles, consumePendingDocumentFiles, processIncomingFiles]);

  const handlePasteButtonClick = async () => {
    const res = await readFilesFromNavigatorClipboard();
    if (res.files.length > 0) {
      await processIncomingFiles(res.files);
      setPasteNotice(`Pasted ${res.files.length} file(s) from clipboard`);
      setTimeout(() => setPasteNotice(null), 2500);
      return;
    }

    const msg =
      res.reason === 'denied'
        ? 'Clipboard read blocked by browser — press Ctrl+V (or Cmd+V) directly to paste'
        : res.reason === 'empty'
          ? 'No image or PDF in system clipboard. If you copied a file from Explorer, press Ctrl+V directly!'
          : 'Press Ctrl+V (or Cmd+V) directly to paste an image or file';
    setPasteNotice(msg);
    setTimeout(() => setPasteNotice(null), 3500);
  };

  const openCropEditorForFile = (fileId: string) => {
    const target = files.find((f) => f.id === fileId);
    if (!target || target.kind !== 'image') return;
    const src = target.originalImageUrl || target.thumbnailUrl;
    if (!src) return;
    setCropTargetFileId(fileId);
    setCropInitialImages([{ filename: target.name, sourceUrl: src }]);
    setCropModalOpen(true);
  };

  const handleConfirmCropResults = async (results: ScannedDocResult[]) => {
    if (cropTargetFileId && results[0]) {
      const r = results[0];
      const res = await fetch(r.dataUrl);
      const bytes = new Uint8Array(await res.arrayBuffer());
      updateImageFileContent(cropTargetFileId, r.dataUrl, bytes, r.aspectRatio);
      return;
    }

    const added: UploadedPrintFile[] = [];
    for (const r of results) {
      const res = await fetch(r.dataUrl);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const id = `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      added.push({
        id,
        name: r.filename,
        sizeBytes: bytes.byteLength,
        mimeType: 'image/png',
        kind: 'image',
        totalPages: 1,
        aspectRatio: r.aspectRatio,
        bytes,
        thumbnailUrl: r.dataUrl,
        originalImageUrl: r.originalUrl,
        pagePreviews: { 1: r.dataUrl },
        lines: [
          {
            id: `${id}-line-1`,
            label: 'Image Page',
            pageSelectionMode: 'all',
            selectedPages: [1],
            colorMode: uniformColor,
            sides: uniformSides,
            copies: 1,
          },
        ],
      });
    }
    if (added.length > 0) addFiles(added);
  };

  const handleLoadSamplePdf = async () => {
    setIsAnalyzing(true);
    try {
      const pdfBytes = await generateSampleHallTicketPdf();
      const info = await inspectPdfBytes(pdfBytes);
      const id = `sample-${Date.now()}`;
      const allPages = Array.from({ length: info.totalPages }, (_, i) => i + 1);
      addFiles([
        {
          id,
          name: 'Sample_Hall_Ticket.pdf',
          sizeBytes: pdfBytes.byteLength,
          mimeType: 'application/pdf',
          kind: 'pdf',
          totalPages: info.totalPages,
          aspectRatio: info.aspectRatio,
          bytes: pdfBytes,
          thumbnailUrl: info.pagePreviews[1],
          pagePreviews: info.pagePreviews,
          lines: [
            {
              id: `${id}-line-1`,
              label: 'Section 1',
              pageSelectionMode: 'all',
              selectedPages: allPages,
              colorMode: uniformColor,
              sides: uniformSides,
              copies: 1,
            },
          ],
        },
      ]);
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleExport = async (action: 'print' | 'download') => {
    if (files.length === 0 || placedDocs.length === 0) return;
    setIsExporting(true);
    try {
      const pdfBytes = await buildPlacedDocumentsPdf({
        files,
        placedItems: placedDocs,
        paperSize,
      });

      if (action === 'print') {
        openPdfPrintDialog(pdfBytes, `Document Print (${paperSize} · ${placedDocs.length} pages)`, paperSize);
      } else {
        downloadPdfBytes(pdfBytes, `SimplePrint_${paperSize}_${Date.now()}.pdf`);
      }
    } finally {
      setIsExporting(false);
    }
  };

  const { totalImpressions } = computeFileTotalImpressions(files, orderMode, uniformCopies);
  const activeModalFile = pageModalTarget
    ? files.find((f) => f.id === pageModalTarget.fileId) ?? null
    : null;
  const activeModalLine =
    activeModalFile && pageModalTarget
      ? activeModalFile.lines.find((l) => l.id === pageModalTarget.lineId) ?? null
      : null;

  return (
    <div className="mx-auto max-w-7xl px-3 pb-24 pt-4 sm:px-6 lg:pb-6">
      {pasteNotice && (
        <div className="mb-4 flex items-center gap-2 rounded-2xl border border-blue-200 bg-blue-50 px-4 py-2 text-xs font-bold text-blue-900">
          <ClipboardPaste className="h-4 w-4 shrink-0 text-blue-600" />
          <span>{pasteNotice}</span>
        </div>
      )}

      {/* Mobile View Toggle (only shown < lg) */}
      <div className="mb-4 grid grid-cols-2 gap-1 rounded-2xl border border-black/10 bg-white p-1 lg:hidden">
        <button
          type="button"
          onClick={() => setMobileView('setup')}
          className={`rounded-xl py-2 text-xs font-bold transition ${
            mobileView === 'setup' ? 'bg-[#0D0F14] text-white' : 'text-slate-600'
          }`}
        >
          1. Files &amp; Settings ({files.length})
        </button>
        <button
          type="button"
          onClick={() => setMobileView('preview')}
          className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold transition ${
            mobileView === 'preview' ? 'bg-[#0D0F14] text-white' : 'text-slate-600'
          }`}
        >
          <Eye className="h-3.5 w-3.5" />
          2. Print Preview
        </button>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
        {/* LEFT PANEL: Simple 3-Step Setup */}
        <div
          ref={leftPanelRef}
          data-testid="document-left-panel"
          className={`space-y-4 lg:sticky lg:top-20 lg:col-span-5 lg:max-h-[calc(100vh-5.5rem)] lg:overflow-y-auto lg:overscroll-contain lg:pr-1 xl:col-span-4 ${
            mobileView === 'preview' ? 'hidden lg:block' : 'block'
          }`}
        >
          {/* Card 1: Upload Files */}
          <section className="rounded-3xl border border-black/[0.08] bg-white p-4 shadow-2xs">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-extrabold text-[#0D0F14]">1. Add Files</h2>
              {isAnalyzing && (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Loading...
                </span>
              )}
            </div>

            <div
              onClick={() => multiInputRef.current?.click()}
              className="cursor-pointer rounded-2xl border-2 border-dashed border-slate-300 bg-[#FAF9F6] px-4 py-6 text-center transition hover:border-blue-400"
            >
              <UploadCloud className="mx-auto mb-2 h-7 w-7 text-blue-600" />
              <div className="text-sm font-bold text-[#0D0F14]">
                Tap, Drag &amp; Drop, or Paste (Ctrl+V)
              </div>
              <p className="mt-0.5 text-xs text-slate-500">
                Select multiple PDFs or photos at once
              </p>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void handlePasteButtonClick();
                }}
                className="mt-2.5 inline-flex items-center gap-1.5 rounded-xl border border-black/10 bg-white px-3 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
              >
                <ClipboardPaste className="h-3.5 w-3.5 text-blue-600" />
                Paste from Clipboard
              </button>
            </div>

            <input
              ref={multiInputRef}
              type="file"
              accept="application/pdf,image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files) void processIncomingFiles(e.target.files);
                e.target.value = '';
              }}
            />

            {/* Quick Demos when empty */}
            {files.length === 0 && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => void handleLoadSamplePdf()}
                  className="inline-flex items-center gap-1 font-bold text-blue-600 hover:underline"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Try Sample PDF
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCropTargetFileId(null);
                    setCropInitialImages([]);
                    setCropModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1 font-bold text-emerald-700 hover:underline"
                >
                  <ScanLine className="h-3.5 w-3.5" />
                  Try Edge Crop Demo
                </button>
              </div>
            )}

            {/* Uploaded File List */}
            {files.length > 0 && (
              <div className="mt-3 space-y-2">
                {files.map((file) => (
                  <div
                    key={file.id}
                    className="rounded-2xl border border-black/[0.07] bg-[#FAF9F6] p-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        {file.thumbnailUrl ? (
                          <img
                            src={file.thumbnailUrl}
                            alt={file.name}
                            className="h-10 w-8 shrink-0 rounded border border-black/10 bg-white object-cover"
                          />
                        ) : (
                          <div className="flex h-10 w-8 shrink-0 items-center justify-center rounded bg-slate-200">
                            {file.kind === 'pdf' ? (
                              <FileText className="h-4 w-4 text-slate-600" />
                            ) : (
                              <ImageIcon className="h-4 w-4 text-slate-600" />
                            )}
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="truncate text-xs font-bold text-[#0D0F14]">
                            {file.name}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {file.totalPages} {file.totalPages === 1 ? 'page' : 'pages'}
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        {file.kind === 'image' && (
                          <button
                            type="button"
                            onClick={() => openCropEditorForFile(file.id)}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2 py-1 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100"
                          >
                            <Crop className="h-3 w-3" />
                            Crop
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => removeFile(file.id)}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          title="Remove"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {orderMode === 'file-level' && (
                      <div className="mt-2 space-y-2 border-t border-black/[0.06] pt-2">
                        {file.lines.map((line) => {
                          const count =
                            line.pageSelectionMode === 'all'
                              ? file.totalPages
                              : line.selectedPages.length;
                          return (
                            <div
                              key={line.id}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white p-2 text-[11px]"
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  setPageModalTarget({ fileId: file.id, lineId: line.id })
                                }
                                className="font-bold text-blue-600 hover:underline"
                              >
                                {line.label}: {count}p
                              </button>

                              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-0.5 font-bold">
                                <button
                                  type="button"
                                  onClick={() =>
                                    updatePrintLine(file.id, line.id, { colorMode: 'bw' })
                                  }
                                  className={`rounded px-2 py-0.5 ${
                                    line.colorMode === 'bw'
                                      ? 'bg-[#0D0F14] text-white'
                                      : 'text-slate-600'
                                  }`}
                                >
                                  B&amp;W
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updatePrintLine(file.id, line.id, { colorMode: 'color' })
                                  }
                                  className={`rounded px-2 py-0.5 ${
                                    line.colorMode === 'color'
                                      ? 'bg-blue-600 text-white'
                                      : 'text-slate-600'
                                  }`}
                                >
                                  Color
                                </button>
                              </div>

                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    updatePrintLine(file.id, line.id, {
                                      copies: Math.max(1, line.copies - 1),
                                    })
                                  }
                                  className="h-6 w-6 rounded border border-slate-200 font-bold"
                                >
                                  −
                                </button>
                                <span className="w-5 text-center font-bold">{line.copies}</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updatePrintLine(file.id, line.id, {
                                      copies: line.copies + 1,
                                    })
                                  }
                                  className="h-6 w-6 rounded border border-slate-200 font-bold"
                                >
                                  +
                                </button>
                              </div>

                              {file.lines.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => removePrintLine(file.id, line.id)}
                                  className="text-rose-600"
                                >
                                  ×
                                </button>
                              )}
                            </div>
                          );
                        })}

                        <button
                          type="button"
                          onClick={() => addPrintLine(file.id)}
                          className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 hover:underline"
                        >
                          <Plus className="h-3 w-3" />
                          Split another page range
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Card 2: Simple Print Options */}
          <section className="space-y-3.5 rounded-3xl border border-black/[0.08] bg-white p-4 shadow-2xs">
            <h2 className="text-sm font-extrabold text-[#0D0F14]">2. Print Options</h2>

            {/* Color */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setUniformColor('bw')}
                className={`rounded-xl border py-2.5 text-xs font-bold transition ${
                  uniformColor === 'bw'
                    ? 'border-[#0D0F14] bg-[#0D0F14] text-white'
                    : 'border-black/10 bg-slate-50 text-slate-700'
                }`}
              >
                Black &amp; White
              </button>
              <button
                type="button"
                onClick={() => setUniformColor('color')}
                className={`rounded-xl border py-2.5 text-xs font-bold transition ${
                  uniformColor === 'color'
                    ? 'border-blue-600 bg-blue-600 text-white'
                    : 'border-black/10 bg-slate-50 text-slate-700'
                }`}
              >
                Full Color
              </button>
            </div>

            {/* Paper Size + Copies */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex gap-1 rounded-xl bg-[#F4F3EF] p-1">
                {(['A4', 'A3', 'Legal'] as PaperSize[]).map((size) => (
                  <button
                    key={size}
                    type="button"
                    onClick={() => setPaperSize(size)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                      paperSize === size
                        ? 'bg-white text-[#0D0F14] shadow-2xs'
                        : 'text-slate-600'
                    }`}
                  >
                    {size}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-xs font-semibold text-slate-500">Copies</span>
                <button
                  type="button"
                  disabled={uniformCopies <= 1}
                  onClick={() => setUniformCopies(uniformCopies - 1)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-black/10 font-bold disabled:opacity-40"
                >
                  −
                </button>
                <input
                  type="number"
                  min={1}
                  max={99}
                  value={uniformCopies}
                  onChange={(e) => setUniformCopies(parseInt(e.target.value, 10) || 1)}
                  className="h-8 w-12 rounded-lg border border-black/10 text-center text-xs font-bold"
                />
                <button
                  type="button"
                  onClick={() => setUniformCopies(uniformCopies + 1)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-black/10 font-bold"
                >
                  +
                </button>
              </div>
            </div>

            {/* Collapsible More Options (keeps UI super clean!) */}
            <div className="border-t border-black/[0.06] pt-2.5">
              <button
                type="button"
                onClick={() => setShowAdvanced((s) => !s)}
                className="flex w-full items-center justify-between text-xs font-bold text-slate-600 hover:text-[#0D0F14]"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Sliders className="h-3.5 w-3.5" />
                  More options (2-Sided, Per-file pages, Binding, Edge Crop)
                </span>
                {showAdvanced ? (
                  <ChevronUp className="h-4 w-4" />
                ) : (
                  <ChevronDown className="h-4 w-4" />
                )}
              </button>

              {showAdvanced && (
                <div className="mt-3 space-y-3 rounded-2xl bg-[#FAF9F6] p-3 text-xs">
                  {/* Sides */}
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-700">Print Sides</span>
                    <div className="flex gap-1 rounded-lg bg-white p-0.5 ring-1 ring-black/10">
                      <button
                        type="button"
                        onClick={() => setUniformSides('single')}
                        className={`rounded-md px-2.5 py-1 text-[11px] font-bold ${
                          uniformSides === 'single' ? 'bg-[#0D0F14] text-white' : 'text-slate-600'
                        }`}
                      >
                        1-Sided
                      </button>
                      <button
                        type="button"
                        onClick={() => setUniformSides('double')}
                        className={`rounded-md px-2.5 py-1 text-[11px] font-bold ${
                          uniformSides === 'double' ? 'bg-[#0D0F14] text-white' : 'text-slate-600'
                        }`}
                      >
                        2-Sided
                      </button>
                    </div>
                  </div>

                  {/* Per-file customization toggle */}
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-700">Custom Pages Per File</span>
                    <button
                      type="button"
                      onClick={() =>
                        setOrderMode(orderMode === 'uniform' ? 'file-level' : 'uniform')
                      }
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-bold ${
                        orderMode === 'file-level'
                          ? 'bg-blue-600 text-white'
                          : 'bg-white text-slate-700 ring-1 ring-black/10'
                      }`}
                    >
                      {orderMode === 'file-level' ? 'Enabled' : 'Enable'}
                    </button>
                  </div>

                  {/* Auto Edge Detect toggle */}
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-700">
                      Auto-Detect Edges on Image Upload
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={autoEdgeOnUpload}
                      onClick={() => setAutoEdgeOnUpload((v) => !v)}
                      className={`relative inline-flex h-5 w-10 items-center rounded-full transition ${
                        autoEdgeOnUpload ? 'bg-emerald-600' : 'bg-slate-300'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition ${
                          autoEdgeOnUpload ? 'translate-x-5.5' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>

                  {/* Finishing add-ons */}
                  <div>
                    <div className="mb-1.5 font-semibold text-slate-700">Finishing Add-ons</div>
                    <div className="flex flex-wrap gap-1.5">
                      {FINISHING_ADDONS.map((addon) => {
                        const active = selectedAddons.includes(addon.id);
                        return (
                          <button
                            key={addon.id}
                            type="button"
                            onClick={() => toggleAddon(addon.id)}
                            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold ${
                              active
                                ? 'border-blue-600 bg-blue-50 text-blue-800'
                                : 'border-black/10 bg-white text-slate-600'
                            }`}
                          >
                            {active && <Check className="h-3 w-3" />}
                            {addon.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* Desktop Action Buttons */}
          <div className="hidden grid-cols-2 gap-2.5 lg:grid">
            <button
              type="button"
              disabled={files.length === 0 || isExporting}
              onClick={() => void handleExport('print')}
              className="inline-flex items-center justify-center gap-2 rounded-2xl bg-blue-600 px-4 py-3.5 text-sm font-bold text-white shadow-sm hover:bg-blue-700 disabled:opacity-40"
            >
              {isExporting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Printer className="h-4 w-4" />
              )}
              Print ({totalImpressions}p)
            </button>
            <button
              type="button"
              disabled={files.length === 0 || isExporting}
              onClick={() => void handleExport('download')}
              className="inline-flex items-center justify-center gap-2 rounded-2xl bg-[#0D0F14] px-4 py-3.5 text-sm font-bold text-white shadow-sm hover:bg-slate-800 disabled:opacity-40"
            >
              <Download className="h-4 w-4" />
              Download PDF
            </button>
          </div>
        </div>

        {/* RIGHT PANEL: Responsive Print Preview */}
        <div
          className={`min-h-[480px] lg:col-span-7 xl:col-span-8 ${
            mobileView === 'setup' ? 'hidden lg:block' : 'block'
          }`}
        >
          <DocumentPreviewCanvas
            onLoadSample={() => void handleLoadSamplePdf()}
            onTriggerUpload={() => multiInputRef.current?.click()}
            onCropImageFile={openCropEditorForFile}
          />
        </div>
      </div>

      {/* Mobile Sticky Bottom Action Bar */}
      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-black/10 bg-white/95 px-4 py-3 backdrop-blur-md lg:hidden">
        {mobileView === 'setup' ? (
          <button
            type="button"
            onClick={() => setMobileView('preview')}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#0D0F14] py-3 text-sm font-bold text-white"
          >
            <Eye className="h-4 w-4" />
            <span>Preview &amp; Print ({totalImpressions} pages)</span>
          </button>
        ) : (
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={files.length === 0 || isExporting}
              onClick={() => void handleExport('print')}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 py-3 text-xs font-bold text-white disabled:opacity-40"
            >
              <Printer className="h-4 w-4" />
              Print Now
            </button>
            <button
              type="button"
              disabled={files.length === 0 || isExporting}
              onClick={() => void handleExport('download')}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#0D0F14] py-3 text-xs font-bold text-white disabled:opacity-40"
            >
              <Download className="h-4 w-4" />
              Download PDF
            </button>
          </div>
        )}
      </div>

      <EdgeScannerModal
        isOpen={cropModalOpen}
        allowMultiple={cropTargetFileId === null}
        initialImages={cropInitialImages}
        onClose={() => {
          setCropModalOpen(false);
          setCropTargetFileId(null);
          setCropInitialImages([]);
        }}
        onConfirmBatch={(results) => void handleConfirmCropResults(results)}
      />

      {activeModalFile && activeModalLine && (
        <PageSelectorModal
          file={activeModalFile}
          line={activeModalLine}
          onClose={() => setPageModalTarget(null)}
        />
      )}
    </div>
  );
}
