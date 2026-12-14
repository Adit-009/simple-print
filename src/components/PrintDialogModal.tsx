import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Layers,
  Loader2,
  Printer,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePrintStore } from '../store/usePrintStore';
import {
  fallbackBrowserSystemPrint,
  getPdfDocumentPrintMeta,
  renderPdfPagesAtDpi,
  renderPdfPageToDataUrl,
} from '../utils/pdfEngine';
import {
  isTauriDesktop,
  nativeGetPrinterCapabilities,
  nativeListPrinters,
  nativeOpenPrinterDriverProperties,
  nativePrintPagesDirect,
  type PrinterCapabilities,
  type PrinterSummary,
} from '../utils/platformBridge';

function parsePageRange(input: string, totalPages: number): number[] | null {
  const cleaned = input.trim();
  if (!cleaned) return null;
  const pages = new Set<number>();
  for (const part of cleaned.split(',')) {
    const token = part.trim();
    if (!token) continue;
    if (token.includes('-')) {
      const [aStr, bStr] = token.split('-').map((s) => s.trim());
      const a = Number(aStr);
      const b = Number(bStr);
      if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b < a || b > totalPages) {
        return null;
      }
      for (let p = a; p <= b; p++) pages.add(p);
    } else {
      const p = Number(token);
      if (!Number.isInteger(p) || p < 1 || p > totalPages) return null;
      pages.add(p);
    }
  }
  return pages.size > 0 ? Array.from(pages).sort((a, b) => a - b) : null;
}

function matchBestPaperId(
  caps: PrinterCapabilities,
  targetWidthMm?: number,
  targetHeightMm?: number
): number | null {
  if (targetWidthMm && targetHeightMm && caps.papers.length > 0) {
    let bestId: number | null = null;
    let bestDiff = Infinity;
    for (const paper of caps.papers) {
      const d1 =
        Math.abs(paper.widthMm - targetWidthMm) + Math.abs(paper.heightMm - targetHeightMm);
      const d2 =
        Math.abs(paper.heightMm - targetWidthMm) + Math.abs(paper.widthMm - targetHeightMm);
      const diff = Math.min(d1, d2);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestId = paper.id;
      }
    }
    if (bestDiff <= 12 && bestId !== null) return bestId;
  }
  return caps.defaultPaperId ?? caps.papers[0]?.id ?? null;
}

const PRINT_PRESET_QUALITIES = [
  { label: 'Draft (150 DPI · Fast)', dpi: 150, devQuality: -1 },
  { label: 'Normal (300 DPI · Standard)', dpi: 300, devQuality: -3 },
  { label: 'High / Photo (600 DPI · Crisp)', dpi: 600, devQuality: -4 },
] as const;

export function PrintDialogModal() {
  const { printDialogJob, closePrintDialog } = usePrintStore();
  const desktopMode = isTauriDesktop();

  // Document pages metadata & live preview
  const [totalPages, setTotalPages] = useState(1);
  const [pagesMm, setPagesMm] = useState<Array<{ widthMm: number; heightMm: number }>>([]);
  const [previewPageNum, setPreviewPageNum] = useState(1);
  const [previewUrls, setPreviewUrls] = useState<Record<number, string>>({});
  const [loadingPreview, setLoadingPreview] = useState(false);

  // Active Windows printers & capabilities
  const [printers, setPrinters] = useState<PrinterSummary[]>([]);
  const [loadingPrinters, setLoadingPrinters] = useState(false);
  const [selectedPrinter, setSelectedPrinter] = useState<string>('');
  const [caps, setCaps] = useState<PrinterCapabilities | null>(null);
  const [loadingCaps, setLoadingCaps] = useState(false);

  // All printer properties in one place
  const [copies, setCopies] = useState(1);
  const [collate, setCollate] = useState(true);
  const [pageRangeMode, setPageRangeMode] = useState<'all' | 'current' | 'custom'>('all');
  const [customRangeText, setCustomRangeText] = useState('1');
  const [orientation, setOrientation] = useState<'auto' | 'portrait' | 'landscape'>('auto');
  const [paperId, setPaperId] = useState<number | null>(null);
  const [binId, setBinId] = useState<number | null>(null);
  const [mediaTypeId, setMediaTypeId] = useState<number | null>(null);
  const [colorMode, setColorMode] = useState<'color' | 'monochrome'>('color');
  const [duplex, setDuplex] = useState<'simplex' | 'vertical' | 'horizontal'>('simplex');
  const [qualityIdx, setQualityIdx] = useState<number>(1); // Default 300 DPI
  const [scaleMode, setScaleMode] = useState<'actual' | 'fit' | 'shrink'>('actual');

  // Print execution state
  const [printing, setPrinting] = useState(false);
  const [printStatus, setPrintStatus] = useState<string | null>(null);
  const [printError, setPrintError] = useState<string | null>(null);

  const refreshPrinters = useCallback(async () => {
    if (!desktopMode) return;
    setLoadingPrinters(true);
    setPrintError(null);
    try {
      const list = await nativeListPrinters();
      setPrinters(list);
      setSelectedPrinter((prev) => {
        if (prev && list.some((p) => p.name === prev)) return prev;
        const def = list.find((p) => p.isDefault && !p.isOffline);
        const ready = list.find((p) => !p.isOffline && !p.hasError);
        return def?.name ?? ready?.name ?? list[0]?.name ?? '';
      });
    } catch (err) {
      setPrintError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingPrinters(false);
    }
  }, [desktopMode]);

  // Initialize metadata & printers whenever dialog opens
  useEffect(() => {
    if (!printDialogJob) return;
    let cancelled = false;

    setPreviewPageNum(1);
    setPreviewUrls({});
    setCopies(1);
    setPageRangeMode('all');
    setCustomRangeText('1');
    setOrientation('auto');
    setScaleMode('actual');
    setPrintStatus(null);
    setPrintError(null);
    setLoadingPreview(true);

    void getPdfDocumentPrintMeta(printDialogJob.pdfBytes)
      .then(async (meta) => {
        if (cancelled) return;
        setTotalPages(meta.totalPages);
        setPagesMm(meta.pagesMm);
        setCustomRangeText(meta.totalPages > 1 ? `1-${meta.totalPages}` : '1');
        const firstUrl = await renderPdfPageToDataUrl(printDialogJob.pdfBytes, 1, 760);
        if (!cancelled) {
          setPreviewUrls({ 1: firstUrl });
          setLoadingPreview(false);
        }
        for (let p = 2; p <= meta.totalPages; p++) {
          if (cancelled) break;
          const url = await renderPdfPageToDataUrl(printDialogJob.pdfBytes, p, 760);
          if (!cancelled) {
            setPreviewUrls((prev) => ({ ...prev, [p]: url }));
          }
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadingPreview(false);
          setPrintError(err instanceof Error ? err.message : 'Failed loading print preview');
        }
      });

    void refreshPrinters();
    return () => {
      cancelled = true;
    };
  }, [printDialogJob, refreshPrinters]);

  // Query selected printer hardware capabilities whenever selected printer changes
  useEffect(() => {
    if (!printDialogJob || !desktopMode || !selectedPrinter) return;
    let cancelled = false;
    setLoadingCaps(true);

    void nativeGetPrinterCapabilities(selectedPrinter)
      .then((nextCaps) => {
        if (cancelled) return;
        setCaps(nextCaps);
        const targetMm = pagesMm[0];
        setPaperId(matchBestPaperId(nextCaps, targetMm?.widthMm, targetMm?.heightMm));
        setBinId(nextCaps.defaultBinId ?? nextCaps.bins[0]?.id ?? null);
        setMediaTypeId(nextCaps.defaultMediaTypeId ?? nextCaps.mediaTypes[0]?.id ?? null);
        setColorMode(
          nextCaps.supportsColor && nextCaps.defaultColor !== 'monochrome' ? 'color' : 'monochrome'
        );
        setDuplex(
          nextCaps.supportsDuplex &&
            (nextCaps.defaultDuplex === 'vertical' || nextCaps.defaultDuplex === 'horizontal')
            ? nextCaps.defaultDuplex
            : 'simplex'
        );
      })
      .catch(() => {
        if (!cancelled) setCaps(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingCaps(false);
      });

    return () => {
      cancelled = true;
    };
  }, [printDialogJob, desktopMode, selectedPrinter, pagesMm]);

  const selectedPagesList = useMemo(() => {
    if (pageRangeMode === 'all') {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }
    if (pageRangeMode === 'current') {
      return [Math.min(Math.max(1, previewPageNum), totalPages)];
    }
    return parsePageRange(customRangeText, totalPages) ?? [];
  }, [pageRangeMode, customRangeText, previewPageNum, totalPages]);

  const activePrinterInfo = useMemo(
    () => printers.find((p) => p.name === selectedPrinter) ?? null,
    [printers, selectedPrinter]
  );

  if (!printDialogJob) return null;

  const currentPageMm = pagesMm[previewPageNum - 1] ?? pagesMm[0];
  const qualityPreset = PRINT_PRESET_QUALITIES[qualityIdx] ?? PRINT_PRESET_QUALITIES[1];
  const totalSheetsToPrint = selectedPagesList.length * Math.max(1, copies);

  const handleOpenDriverProperties = async () => {
    if (!desktopMode || !selectedPrinter) return;
    try {
      const updated = await nativeOpenPrinterDriverProperties(selectedPrinter);
      if (updated.accepted) {
        if (updated.paperId) setPaperId(updated.paperId);
        if (updated.binId) setBinId(updated.binId);
        if (updated.orientation === 'portrait' || updated.orientation === 'landscape') {
          setOrientation(updated.orientation);
        }
        setColorMode(updated.color === 'monochrome' ? 'monochrome' : 'color');
        if (
          updated.duplex === 'vertical' ||
          updated.duplex === 'horizontal' ||
          updated.duplex === 'simplex'
        ) {
          setDuplex(updated.duplex);
        }
        if (updated.copies > 0) setCopies(updated.copies);
      }
    } catch (err) {
      setPrintError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDirectPrint = async () => {
    if (selectedPagesList.length === 0) {
      setPrintError('Enter a valid page range (e.g. 1-2) before printing.');
      return;
    }

    if (!desktopMode) {
      fallbackBrowserSystemPrint(printDialogJob.pdfBytes);
      return;
    }

    if (!selectedPrinter) {
      setPrintError('Select an active printer first.');
      return;
    }

    setPrinting(true);
    setPrintError(null);
    setPrintStatus(`Rendering ${selectedPagesList.length} page(s) at ${qualityPreset.dpi} DPI...`);

    try {
      const renderedPages = await renderPdfPagesAtDpi(
        printDialogJob.pdfBytes,
        selectedPagesList,
        qualityPreset.dpi,
        (done, total) => {
          setPrintStatus(`Preparing sheet ${done} of ${total} (${qualityPreset.dpi} DPI)...`);
        }
      );

      setPrintStatus(`Spooling ${totalSheetsToPrint} sheet(s) to ${selectedPrinter}...`);

      const result = await nativePrintPagesDirect({
        printerName: selectedPrinter,
        documentTitle: printDialogJob.title,
        pages: renderedPages.map((p) => ({
          pngBytes: Array.from(p.pngBytes),
          widthMm: p.widthMm,
          heightMm: p.heightMm,
        })),
        copies: Math.max(1, Math.min(99, copies)),
        collate,
        orientation,
        paperId,
        binId,
        mediaTypeId,
        colorMode,
        duplex,
        qualityDpi: qualityPreset.devQuality,
        scaleMode,
      });

      setPrintStatus(
        `Sent ${result.sheetsSpooled} sheet(s) directly to "${result.printerName}".`
      );
      setTimeout(() => {
        closePrintDialog();
      }, 1100);
    } catch (err) {
      setPrintError(err instanceof Error ? err.message : String(err));
      setPrintStatus(null);
    } finally {
      setPrinting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0D0F14]/55 p-3 backdrop-blur-[2px] sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Custom Print Section"
    >
      <div className="flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-3xl border border-black/10 bg-[#F4F3EF] shadow-2xl">
        {/* Top Bar */}
        <div className="flex items-center justify-between border-b border-black/[0.08] bg-white px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0D0F14] text-white">
              <Printer className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-extrabold text-[#0D0F14]">
                Print Studio · Direct Native Print
              </h2>
              <p className="text-[11px] font-medium text-slate-500">
                {printDialogJob.title} · {totalPages} page{totalPages === 1 ? '' : 's'}
                {currentPageMm
                  ? ` · ${currentPageMm.widthMm} × ${currentPageMm.heightMm} mm`
                  : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={closePrintDialog}
            disabled={printing}
            aria-label="Close Print Studio"
            className="rounded-xl p-2 text-slate-500 transition hover:bg-slate-100 hover:text-[#0D0F14] disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Main 2-column Print Body */}
        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-12">
          {/* LEFT: Live Sheet Preview */}
          <div className="flex flex-col items-center justify-between overflow-y-auto border-b border-black/[0.08] bg-[#E8E6DF]/80 p-4 lg:col-span-6 lg:border-r lg:border-b-0">
            <div className="flex w-full items-center justify-between gap-2 pb-3">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-[11px] font-bold text-slate-700 shadow-xs">
                <Layers className="h-3.5 w-3.5 text-blue-600" />
                Live Preview · Sheet {previewPageNum} / {totalPages}
              </span>
              <span className="rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 shadow-xs">
                {colorMode === 'monochrome' ? 'B&W Preview' : 'Full Color'} ·{' '}
                {scaleMode === 'actual'
                  ? '100% True mm'
                  : scaleMode === 'fit'
                    ? 'Fit Margins'
                    : 'Shrink Oversized'}
              </span>
            </div>

            <div className="relative flex min-h-[300px] w-full flex-1 items-center justify-center">
              {loadingPreview && !previewUrls[previewPageNum] ? (
                <div className="flex flex-col items-center gap-2 text-slate-600">
                  <Loader2 className="h-7 w-7 animate-spin text-blue-600" />
                  <p className="text-xs font-semibold">Rendering print sheet preview...</p>
                </div>
              ) : previewUrls[previewPageNum] ? (
                <div className="relative max-h-[54vh] overflow-hidden rounded-lg border border-black/15 bg-white shadow-xl">
                  <img
                    src={previewUrls[previewPageNum]}
                    alt={`Print preview page ${previewPageNum}`}
                    className={`max-h-[54vh] w-auto object-contain transition-all duration-200 ${
                      colorMode === 'monochrome' ? 'grayscale contrast-110' : ''
                    } ${scaleMode === 'fit' ? 'p-2.5' : ''}`}
                  />
                  {scaleMode === 'fit' && (
                    <div className="pointer-events-none absolute inset-2.5 rounded border border-dashed border-blue-400/70" />
                  )}
                </div>
              ) : null}
            </div>

            {/* Page switcher & thumbnails */}
            {totalPages > 1 && (
              <div className="mt-3 flex w-full items-center justify-between gap-2 rounded-2xl bg-white/90 px-3 py-2 shadow-xs">
                <button
                  type="button"
                  onClick={() => setPreviewPageNum((p) => Math.max(1, p - 1))}
                  disabled={previewPageNum <= 1}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-35"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  Prev
                </button>
                <div className="flex max-w-[260px] items-center gap-1 overflow-x-auto">
                  {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setPreviewPageNum(p)}
                      className={`h-7 min-w-[28px] rounded-lg px-2 text-xs font-bold transition ${
                        previewPageNum === p
                          ? 'bg-[#0D0F14] text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {p}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewPageNum((p) => Math.min(totalPages, p + 1))}
                  disabled={previewPageNum >= totalPages}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-35"
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* RIGHT: Active Printers & All Printer Properties */}
          <div className="flex flex-col gap-3.5 overflow-y-auto bg-white p-4 sm:p-5 lg:col-span-6">
            {/* 1. Active Printers Section */}
            <section className="rounded-2xl border border-black/[0.08] bg-[#FAF9F6] p-3.5">
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
                  Active Printers
                </span>
                <div className="flex items-center gap-1.5">
                  {desktopMode && selectedPrinter && (
                    <button
                      type="button"
                      onClick={() => void handleOpenDriverProperties()}
                      className="inline-flex items-center gap-1 rounded-lg border border-black/10 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-700 transition hover:bg-slate-100"
                    >
                      <SlidersHorizontal className="h-3 w-3" />
                      Driver Preferences
                    </button>
                  )}
                  {desktopMode && (
                    <button
                      type="button"
                      onClick={() => void refreshPrinters()}
                      disabled={loadingPrinters}
                      className="inline-flex items-center gap-1 rounded-lg border border-black/10 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-700 transition hover:bg-slate-100 disabled:opacity-40"
                    >
                      <RefreshCw
                        className={`h-3 w-3 ${loadingPrinters ? 'animate-spin' : ''}`}
                      />
                      Refresh
                    </button>
                  )}
                </div>
              </div>

              {!desktopMode ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  Running in browser mode. Use the <strong>Simple Print desktop app</strong> for
                  direct in-app Windows printer selection, or click{' '}
                  <strong>Print via Browser</strong> below.
                </div>
              ) : printers.length === 0 ? (
                <div className="rounded-xl border border-black/10 bg-white p-3 text-xs text-slate-600">
                  {loadingPrinters
                    ? 'Detecting installed Windows printers...'
                    : 'No Windows printers detected. Connect a USB/Wi-Fi printer and click Refresh.'}
                </div>
              ) : (
                <div className="max-h-40 space-y-1.5 overflow-y-auto pr-1">
                  {printers.map((pr) => {
                    const active = pr.name === selectedPrinter;
                    return (
                      <button
                        key={pr.name}
                        type="button"
                        onClick={() => setSelectedPrinter(pr.name)}
                        className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition ${
                          active
                            ? 'border-blue-600 bg-blue-50/70 ring-1 ring-blue-600/20'
                            : 'border-black/[0.07] bg-white hover:bg-slate-50'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`h-2 w-2 shrink-0 rounded-full ${
                                pr.hasError
                                  ? 'bg-red-500'
                                  : pr.isOffline
                                    ? 'bg-amber-500'
                                    : 'bg-emerald-500'
                              }`}
                            />
                            <span className="truncate text-xs font-bold text-[#0D0F14]">
                              {pr.name}
                            </span>
                            {pr.isDefault && (
                              <span className="shrink-0 rounded bg-[#0D0F14] px-1.5 py-0.5 text-[9px] font-bold text-white">
                                DEFAULT
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 truncate pl-3.5 text-[10px] text-slate-500">
                            {pr.driverName || 'Windows Driver'}
                            {pr.portName ? ` · ${pr.portName}` : ''}
                            {pr.queuedJobs > 0 ? ` · ${pr.queuedJobs} in queue` : ''}
                          </p>
                        </div>

                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            pr.hasError
                              ? 'bg-red-100 text-red-700'
                              : pr.isOffline
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {pr.statusLabel}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            {/* 2. Copies & Page Range */}
            <section className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-2xl border border-black/[0.08] bg-[#FAF9F6] p-3">
                <label className="mb-1.5 block text-[11px] font-extrabold uppercase tracking-wider text-slate-600">
                  Copies
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setCopies((c) => Math.max(1, c - 1))}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-black/10 bg-white text-sm font-bold text-[#0D0F14] hover:bg-slate-100"
                  >
                    -
                  </button>
                  <input
                    type="number"
                    min={1}
                    max={caps?.maxCopies ?? 99}
                    value={copies}
                    onChange={(e) =>
                      setCopies(Math.max(1, Math.min(99, Number(e.target.value) || 1)))
                    }
                    className="h-8 w-16 rounded-lg border border-black/10 bg-white text-center text-xs font-bold text-[#0D0F14]"
                  />
                  <button
                    type="button"
                    onClick={() => setCopies((c) => Math.min(99, c + 1))}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-black/10 bg-white text-sm font-bold text-[#0D0F14] hover:bg-slate-100"
                  >
                    +
                  </button>
                  <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-slate-700">
                    <input
                      type="checkbox"
                      checked={collate}
                      onChange={(e) => setCollate(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600"
                    />
                    Collate
                  </label>
                </div>
              </div>

              <div className="rounded-2xl border border-black/[0.08] bg-[#FAF9F6] p-3">
                <label className="mb-1.5 block text-[11px] font-extrabold uppercase tracking-wider text-slate-600">
                  Pages ({selectedPagesList.length} selected)
                </label>
                <div className="flex items-center gap-1">
                  {(['all', 'current', 'custom'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setPageRangeMode(mode)}
                      className={`flex-1 rounded-lg px-2 py-1.5 text-[11px] font-bold capitalize transition ${
                        pageRangeMode === mode
                          ? 'bg-[#0D0F14] text-white'
                          : 'border border-black/10 bg-white text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
                {pageRangeMode === 'custom' && (
                  <input
                    type="text"
                    value={customRangeText}
                    onChange={(e) => setCustomRangeText(e.target.value)}
                    placeholder={`e.g. 1-${totalPages}`}
                    className="mt-2 h-8 w-full rounded-lg border border-black/10 bg-white px-2.5 text-xs font-semibold text-[#0D0F14]"
                  />
                )}
              </div>
            </section>

            {/* 3. All Printer Properties in One Place */}
            <section className="rounded-2xl border border-black/[0.08] bg-[#FAF9F6] p-3.5">
              <div className="mb-2.5 flex items-center justify-between">
                <span className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
                  Printer Properties
                </span>
                {loadingCaps && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    Loading driver capabilities...
                  </span>
                )}
                {caps && !loadingCaps && (
                  <span className="text-[10px] font-semibold text-slate-500">
                    Min margins: {caps.marginsMm.left.toFixed(1)}×{caps.marginsMm.top.toFixed(1)} mm
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {/* Paper Size */}
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-slate-600">
                    Paper Size
                  </label>
                  <select
                    value={paperId ?? ''}
                    onChange={(e) => setPaperId(e.target.value ? Number(e.target.value) : null)}
                    className="h-9 w-full rounded-xl border border-black/10 bg-white px-2.5 text-xs font-semibold text-[#0D0F14]"
                  >
                    {caps && caps.papers.length > 0 ? (
                      caps.papers.map((ps) => (
                        <option key={`${ps.id}-${ps.name}`} value={ps.id}>
                          {ps.name} ({ps.widthMm.toFixed(0)} × {ps.heightMm.toFixed(0)} mm)
                        </option>
                      ))
                    ) : (
                      <>
                        <option value="9">A4 (210 × 297 mm)</option>
                        <option value="1">Letter (216 × 279 mm)</option>
                        <option value="119">4 × 6 Photo (102 × 152 mm)</option>
                        <option value="11">A5 (148 × 210 mm)</option>
                        <option value="5">Legal (216 × 356 mm)</option>
                      </>
                    )}
                  </select>
                </div>

                {/* Orientation */}
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-slate-600">
                    Orientation
                  </label>
                  <select
                    value={orientation}
                    onChange={(e) =>
                      setOrientation(e.target.value as 'auto' | 'portrait' | 'landscape')
                    }
                    className="h-9 w-full rounded-xl border border-black/10 bg-white px-2.5 text-xs font-semibold text-[#0D0F14]"
                  >
                    <option value="auto">Auto (Match Page Sheet)</option>
                    <option value="portrait">Portrait (Vertical)</option>
                    <option value="landscape">Landscape (Horizontal)</option>
                  </select>
                </div>

                {/* Color Mode */}
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-slate-600">
                    Color Mode
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      disabled={caps ? !caps.supportsColor : false}
                      onClick={() => setColorMode('color')}
                      className={`h-9 rounded-xl px-2 text-xs font-bold transition ${
                        colorMode === 'color'
                          ? 'bg-[#0D0F14] text-white'
                          : 'border border-black/10 bg-white text-slate-700 hover:bg-slate-100'
                      } disabled:opacity-40`}
                    >
                      Color
                    </button>
                    <button
                      type="button"
                      onClick={() => setColorMode('monochrome')}
                      className={`h-9 rounded-xl px-2 text-xs font-bold transition ${
                        colorMode === 'monochrome'
                          ? 'bg-[#0D0F14] text-white'
                          : 'border border-black/10 bg-white text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      B&amp;W / Gray
                    </button>
                  </div>
                </div>

                {/* Quality / DPI */}
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-slate-600">
                    Print Quality / DPI
                  </label>
                  <select
                    value={qualityIdx}
                    onChange={(e) => setQualityIdx(Number(e.target.value))}
                    className="h-9 w-full rounded-xl border border-black/10 bg-white px-2.5 text-xs font-semibold text-[#0D0F14]"
                  >
                    {PRINT_PRESET_QUALITIES.map((q, idx) => (
                      <option key={q.dpi} value={idx}>
                        {q.label}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Two-sided / Duplex */}
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-slate-600">
                    Two-Sided (Duplex)
                  </label>
                  <select
                    value={duplex}
                    disabled={caps ? !caps.supportsDuplex : false}
                    onChange={(e) =>
                      setDuplex(e.target.value as 'simplex' | 'vertical' | 'horizontal')
                    }
                    className="h-9 w-full rounded-xl border border-black/10 bg-white px-2.5 text-xs font-semibold text-[#0D0F14] disabled:bg-slate-100 disabled:text-slate-400"
                  >
                    <option value="simplex">One-Sided (Simplex)</option>
                    {(!caps || caps.supportsDuplex) && (
                      <>
                        <option value="vertical">Two-Sided · Flip Long Edge</option>
                        <option value="horizontal">Two-Sided · Flip Short Edge</option>
                      </>
                    )}
                  </select>
                </div>

                {/* Scaling Mode */}
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-slate-600">
                    Scale / Sizing
                  </label>
                  <select
                    value={scaleMode}
                    onChange={(e) =>
                      setScaleMode(e.target.value as 'actual' | 'fit' | 'shrink')
                    }
                    className="h-9 w-full rounded-xl border border-black/10 bg-white px-2.5 text-xs font-semibold text-[#0D0F14]"
                  >
                    <option value="actual">Actual Size (100% True mm)</option>
                    <option value="fit">Fit to Printable Margins</option>
                    <option value="shrink">Shrink Oversized Only</option>
                  </select>
                </div>

                {/* Tray / Source */}
                {caps && caps.bins.length > 0 && (
                  <div>
                    <label className="mb-1 block text-[11px] font-bold text-slate-600">
                      Paper Source / Tray
                    </label>
                    <select
                      value={binId ?? ''}
                      onChange={(e) => setBinId(e.target.value ? Number(e.target.value) : null)}
                      className="h-9 w-full rounded-xl border border-black/10 bg-white px-2.5 text-xs font-semibold text-[#0D0F14]"
                    >
                      {caps.bins.map((b) => (
                        <option key={`${b.id}-${b.name}`} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Media / Paper Type */}
                {caps && caps.mediaTypes.length > 0 && (
                  <div>
                    <label className="mb-1 block text-[11px] font-bold text-slate-600">
                      Paper / Media Type
                    </label>
                    <select
                      value={mediaTypeId ?? ''}
                      onChange={(e) =>
                        setMediaTypeId(e.target.value ? Number(e.target.value) : null)
                      }
                      className="h-9 w-full rounded-xl border border-black/10 bg-white px-2.5 text-xs font-semibold text-[#0D0F14]"
                    >
                      {caps.mediaTypes.map((m) => (
                        <option key={`${m.id}-${m.name}`} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {caps && caps.resolutions.length > 0 && (
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-500">
                  <Sparkles className="h-3 w-3 text-blue-600" />
                  <span>Driver supports:</span>
                  {caps.resolutions.slice(0, 4).map((r) => (
                    <span
                      key={r.label}
                      className="rounded-md bg-white px-1.5 py-0.5 font-mono font-semibold text-slate-700"
                    >
                      {r.label}
                    </span>
                  ))}
                </div>
              )}
            </section>

            {/* Status / Error Banner */}
            {printError && (
              <div className="flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-800">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                <span>{printError}</span>
              </div>
            )}
            {printStatus && (
              <div className="flex items-center gap-2 rounded-2xl border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-xs font-bold text-blue-900">
                {printing ? (
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-blue-600" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                )}
                <span>{printStatus}</span>
              </div>
            )}
          </div>
        </div>

        {/* Sticky Modal Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-black/[0.08] bg-white px-5 py-3.5">
          <div className="text-xs font-semibold text-slate-600">
            {activePrinterInfo ? (
              <span>
                Target: <strong className="text-[#0D0F14]">{activePrinterInfo.name}</strong> ·{' '}
                {totalSheetsToPrint} sheet{totalSheetsToPrint === 1 ? '' : 's'}
              </span>
            ) : (
              <span>
                {totalSheetsToPrint} sheet{totalSheetsToPrint === 1 ? '' : 's'} ready
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={printing || selectedPagesList.length === 0}
              onClick={() => void handleDirectPrint()}
              className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-xs font-extrabold text-white shadow-sm transition hover:bg-blue-700 disabled:opacity-45"
            >
              {printing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Printing...
                </>
              ) : (
                <>
                  <Printer className="h-4 w-4" />
                  {desktopMode ? 'Print Now' : 'Print via Browser'}
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
