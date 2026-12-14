import {
  Check,
  Loader2,
  Maximize,
  Plus,
  RotateCcw,
  ScanLine,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Point2D, ScanFilter } from '../types/print';
import {
  detectDocumentEdges,
  fileToDataUrl,
  warpDocumentPerspective,
} from '../utils/imageProcessing';
import { loadHtmlImage } from '../utils/pdfEngine';

export interface ScannedDocResult {
  dataUrl: string;
  originalUrl: string;
  filename: string;
  aspectRatio: number;
}

export interface InitialCropImage {
  filename: string;
  sourceUrl: string;
}

interface ScanQueueItem {
  id: string;
  filename: string;
  sourceUrl: string;
  corners: [Point2D, Point2D, Point2D, Point2D];
  edgeDetectEnabled: boolean;
  filter: ScanFilter;
  warpedUrl: string | null;
  warpedWidth: number;
  warpedHeight: number;
  detectMs: number | null;
  warpMs: number | null;
}

interface EdgeScannerModalProps {
  isOpen: boolean;
  title?: string;
  allowMultiple?: boolean;
  initialImages?: InitialCropImage[];
  initialDataUrl?: string | null;
  onClose: () => void;
  onConfirmBatch: (results: ScannedDocResult[]) => void;
}

const FULL_CORNERS: [Point2D, Point2D, Point2D, Point2D] = [
  { x: 0.01, y: 0.01 },
  { x: 0.99, y: 0.01 },
  { x: 0.99, y: 0.99 },
  { x: 0.01, y: 0.99 },
];

export function EdgeScannerModal({
  isOpen,
  title = 'Edge Detection & Region Crop',
  allowMultiple = true,
  initialImages,
  initialDataUrl = null,
  onClose,
  onConfirmBatch,
}: EdgeScannerModalProps) {
  const [items, setItems] = useState<ScanQueueItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [activeCornerIdx, setActiveCornerIdx] = useState<number | null>(null);

  const overlayRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeItem = items.find((it) => it.id === activeId) ?? items[0] ?? null;

  const updateItem = (id: string, patch: Partial<ScanQueueItem>) => {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  };

  const ingestSourceUrl = async (
    url: string,
    filename: string,
    autoDetect = true,
    filter: ScanFilter = 'magic'
  ) => {
    const id = `scan-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const newItem: ScanQueueItem = {
      id,
      filename,
      sourceUrl: url,
      corners: FULL_CORNERS,
      edgeDetectEnabled: autoDetect,
      filter,
      warpedUrl: null,
      warpedWidth: 800,
      warpedHeight: 1000,
      detectMs: null,
      warpMs: null,
    };

    setItems((prev) => (allowMultiple ? [...prev, newItem] : [newItem]));
    setActiveId(id);
    setIsProcessing(true);

    try {
      let corners = FULL_CORNERS;
      let detectMs: number | null = null;
      if (autoDetect) {
        const det = await detectDocumentEdges(url);
        corners = det.corners;
        detectMs = det.processingMs;
      }
      const warped = await warpDocumentPerspective(url, corners, filter);
      updateItem(id, {
        corners,
        detectMs,
        warpedUrl: warped.dataUrl,
        warpedWidth: warped.width,
        warpedHeight: warped.height,
        warpMs: warped.processingMs,
      });
    } finally {
      setIsProcessing(false);
    }
  };

  useEffect(() => {
    if (!isOpen) {
      setItems([]);
      setActiveId(null);
      return;
    }
    if (initialImages && initialImages.length > 0) {
      void (async () => {
        for (const img of initialImages) {
          await ingestSourceUrl(img.sourceUrl, img.filename, true, 'magic');
        }
      })();
      return;
    }
    if (initialDataUrl) {
      void ingestSourceUrl(initialDataUrl, 'captured-card.png', true, 'magic');
    }
  }, [isOpen, initialDataUrl, initialImages]);

  const runWarpForItem = async (
    item: ScanQueueItem,
    nextCorners: [Point2D, Point2D, Point2D, Point2D],
    nextFilter: ScanFilter,
    nextEdgeEnabled?: boolean
  ) => {
    setIsProcessing(true);
    try {
      const warped = await warpDocumentPerspective(item.sourceUrl, nextCorners, nextFilter);
      updateItem(item.id, {
        corners: nextCorners,
        filter: nextFilter,
        edgeDetectEnabled: nextEdgeEnabled ?? item.edgeDetectEnabled,
        warpedUrl: warped.dataUrl,
        warpedWidth: warped.width,
        warpedHeight: warped.height,
        warpMs: warped.processingMs,
      });
    } finally {
      setIsProcessing(false);
    }
  };

  const handleToggleEdgeDetect = async (item: ScanQueueItem) => {
    const nextEnabled = !item.edgeDetectEnabled;
    if (nextEnabled) {
      setIsProcessing(true);
      try {
        const det = await detectDocumentEdges(item.sourceUrl);
        updateItem(item.id, { detectMs: det.processingMs });
        await runWarpForItem(item, det.corners, item.filter, true);
      } finally {
        setIsProcessing(false);
      }
    } else {
      await runWarpForItem(item, FULL_CORNERS, 'original', false);
    }
  };

  const handleFilesPicked = async (fileList: FileList) => {
    const picked = allowMultiple ? Array.from(fileList) : Array.from(fileList).slice(0, 1);
    for (const f of picked) {
      if (!f.type.startsWith('image/')) continue;
      const url = await fileToDataUrl(f);
      await ingestSourceUrl(url, f.name);
    }
  };

  const handleLoadSampleSkewedDoc = async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 600;
    canvas.height = 800;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#1e2229';
    ctx.fillRect(0, 0, 600, 800);

    // Subtle desk pattern
    ctx.strokeStyle = 'rgba(255,255,255,0.03)';
    ctx.lineWidth = 2;
    for (let y = 14; y < 800; y += 26) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(600, y + 6);
      ctx.stroke();
    }

    // Portrait card on dark desk (matches real portrait upload orientation!)
    ctx.save();
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.moveTo(118, 70);
    ctx.lineTo(492, 54);
    ctx.lineTo(520, 730);
    ctx.lineTo(86, 712);
    ctx.closePath();
    ctx.fill();

    ctx.translate(302, 390);
    ctx.rotate(-0.025);
    ctx.fillStyle = '#b91c1c';
    ctx.fillRect(-165, -270, 330, 52);
    ctx.fillStyle = '#15803d';
    ctx.fillRect(-165, -214, 330, 34);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 17px sans-serif';
    ctx.fillText('GOVERNMENT IDENTITY CARD', -132, -238);

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 16px sans-serif';
    ctx.fillText('Name: Priya Verma', -150, -135);
    ctx.font = '14px sans-serif';
    ctx.fillStyle = '#334155';
    ctx.fillText('ID: 5056 3372 2835', -150, -100);
    ctx.fillText('DOB: 14 Aug 1998', -150, -70);

    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(-150, 25, 110, 140);
    ctx.fillStyle = '#334155';
    ctx.fillRect(-120, 48, 50, 50);
    ctx.fillRect(-135, 108, 80, 44);
    ctx.restore();

    const url = canvas.toDataURL('image/png');
    await loadHtmlImage(url);
    await ingestSourceUrl(url, 'sample-portrait-card.png');
  };

  const updateCornerFromPointer = (clientX: number, clientY: number) => {
    if (activeCornerIdx === null || !overlayRef.current || !activeItem) return;
    const rect = overlayRef.current.getBoundingClientRect();
    const nx = Math.min(0.99, Math.max(0.01, (clientX - rect.left) / rect.width));
    const ny = Math.min(0.99, Math.max(0.01, (clientY - rect.top) / rect.height));
    const next = [...activeItem.corners] as [Point2D, Point2D, Point2D, Point2D];
    next[activeCornerIdx] = { x: nx, y: ny };
    updateItem(activeItem.id, { corners: next });
  };

  const handlePointerUp = () => {
    if (activeCornerIdx !== null && activeItem) {
      setActiveCornerIdx(null);
      void runWarpForItem(activeItem, activeItem.corners, activeItem.filter);
    }
  };

  if (!isOpen) return null;

  const readyItems = items.filter((it) => Boolean(it.warpedUrl));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0D0F14]/75 p-3 backdrop-blur-xs">
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-black/10 bg-[#F4F3EF] shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.08] bg-white px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-600 text-white">
              <ScanLine className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-[#0D0F14]">{title}</h3>
              <p className="font-mono-tech text-[11px] text-slate-500">
                Select desired region or auto-detect paper edges
                {activeItem?.detectMs !== null && activeItem?.detectMs !== undefined
                  ? ` · Detected in ${activeItem.detectMs}ms`
                  : ''}
                {activeItem?.warpMs !== null && activeItem?.warpMs !== undefined
                  ? ` · Warped in ${activeItem.warpMs}ms`
                  : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {activeItem && (
              <button
                type="button"
                onClick={() => void handleToggleEdgeDetect(activeItem)}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
                  activeItem.edgeDetectEnabled
                    ? 'border-emerald-600 bg-emerald-600 text-white'
                    : 'border-black/10 bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <ScanLine className="h-3.5 w-3.5" />
                Edge Detect: {activeItem.edgeDetectEnabled ? 'ON' : 'OFF'}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Multi-image strip */}
        {items.length > 0 && allowMultiple && (
          <div className="flex items-center gap-2 overflow-x-auto border-b border-black/[0.07] bg-white/80 px-5 py-2">
            {items.map((it, idx) => (
              <div
                key={it.id}
                onClick={() => setActiveId(it.id)}
                className={`group relative flex shrink-0 cursor-pointer items-center gap-2 rounded-xl border px-2.5 py-1.5 transition ${
                  it.id === activeItem?.id
                    ? 'border-[#0D0F14] bg-[#0D0F14] text-white'
                    : 'border-black/10 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <img
                  src={it.warpedUrl || it.sourceUrl}
                  alt={it.filename}
                  className="h-7 w-7 rounded object-cover"
                />
                <span className="font-mono-tech text-[11px] font-bold">Image {idx + 1}</span>
                {items.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setItems((prev) => prev.filter((x) => x.id !== it.id));
                    }}
                    className="rounded p-0.5 text-slate-400 hover:text-rose-500"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>
            ))}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-dashed border-slate-300 bg-white px-3 py-2 text-[11px] font-bold text-slate-700 hover:border-blue-500 hover:text-blue-700"
            >
              <Plus className="h-3.5 w-3.5" />
              Add More
            </button>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {!activeItem ? (
            <div className="flex flex-col items-center justify-center rounded-3xl border-2 border-dashed border-slate-300 bg-white px-6 py-12 text-center">
              <ScanLine className="mb-3 h-10 w-10 text-emerald-600" />
              <h4 className="text-base font-extrabold text-[#0D0F14]">
                Select Image(s) to Detect Edges or Crop Desired Portion
              </h4>
              <p className="mt-1 max-w-md text-xs text-slate-500">
                Automatically locks onto card/paper boundaries, or drag corners freely to print
                only the portion you need.
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#0D0F14] px-4 py-2.5 text-xs font-bold text-white hover:bg-slate-800"
                >
                  <Upload className="h-4 w-4" />
                  Select Image(s)
                </button>
                <button
                  type="button"
                  onClick={() => void handleLoadSampleSkewedDoc()}
                  className="inline-flex items-center gap-2 rounded-xl border border-emerald-600/25 bg-emerald-500/10 px-4 py-2.5 text-xs font-bold text-emerald-900 hover:bg-emerald-500/20"
                >
                  <Sparkles className="h-4 w-4" />
                  Load Sample Portrait Card
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {/* Left: Tightly-bound image + corner overlay (ZERO letterbox coordinate offset!) */}
              <div className="space-y-2 rounded-2xl border border-black/[0.08] bg-white p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono-tech text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    1. Drag Corners to Select Region
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void runWarpForItem(activeItem, FULL_CORNERS, activeItem.filter, false)}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-600 hover:text-[#0D0F14]"
                      title="Select entire image"
                    >
                      <Maximize className="h-3 w-3" />
                      Full
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        setIsProcessing(true);
                        try {
                          const det = await detectDocumentEdges(activeItem.sourceUrl);
                          updateItem(activeItem.id, { detectMs: det.processingMs });
                          await runWarpForItem(activeItem, det.corners, activeItem.filter, true);
                        } finally {
                          setIsProcessing(false);
                        }
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 hover:underline"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Re-detect
                    </button>
                  </div>
                </div>

                <div className="flex h-[280px] items-center justify-center overflow-hidden rounded-xl border border-black/10 bg-[#0D0F14] p-2">
                  {/* IMPORTANT: inline-block + w-auto/h-auto ensures overlayRef bounds match exact image pixels 1:1 */}
                  <div
                    ref={overlayRef}
                    onPointerMove={(e) => updateCornerFromPointer(e.clientX, e.clientY)}
                    onPointerUp={handlePointerUp}
                    onPointerLeave={handlePointerUp}
                    className="relative inline-block touch-none select-none"
                  >
                    <img
                      src={activeItem.sourceUrl}
                      alt="Source document"
                      className="block max-h-[260px] w-auto max-w-full"
                      draggable={false}
                    />
                    <svg
                      viewBox="0 0 100 100"
                      preserveAspectRatio="none"
                      className="pointer-events-none absolute inset-0 h-full w-full"
                    >
                      <polygon
                        points={activeItem.corners
                          .map((c) => `${c.x * 100},${c.y * 100}`)
                          .join(' ')}
                        fill="rgba(16, 185, 129, 0.16)"
                        stroke="#10b981"
                        strokeWidth="1.2"
                      />
                    </svg>
                    {activeItem.corners.map((pt, idx) => (
                      <div
                        key={idx}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                          setActiveCornerIdx(idx);
                        }}
                        style={{
                          left: `${pt.x * 100}%`,
                          top: `${pt.y * 100}%`,
                        }}
                        className="font-mono-tech absolute -ml-3.5 -mt-3.5 flex h-7 w-7 cursor-grab items-center justify-center rounded-full border-2 border-white bg-emerald-600 text-[10px] font-bold text-white shadow-md active:scale-110 active:cursor-grabbing"
                      >
                        {idx + 1}
                      </div>
                    ))}

                    {activeCornerIdx !== null && (
                      <div
                        style={{
                          backgroundImage: `url(${activeItem.sourceUrl})`,
                          backgroundSize: '300% 300%',
                          backgroundPosition: `${activeItem.corners[activeCornerIdx].x * 100}% ${
                            activeItem.corners[activeCornerIdx].y * 100
                          }%`,
                        }}
                        className="pointer-events-none absolute right-2 top-2 flex h-20 w-20 items-center justify-center rounded-full border-2 border-emerald-400 shadow-xl ring-2 ring-black/40"
                      >
                        <div className="h-3 w-3 rounded-full border border-emerald-400" />
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Right: Straightened Preview & Filters */}
              <div className="space-y-2 rounded-2xl border border-black/[0.08] bg-white p-3">
                <div className="flex items-center justify-between">
                  <span className="font-mono-tech text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    2. Cropped &amp; Straightened Preview
                  </span>
                  {isProcessing && (
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-blue-600">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Processing...
                    </span>
                  )}
                </div>

                <div className="studio-dot-grid flex h-[280px] items-center justify-center overflow-hidden rounded-xl border border-black/10 p-2">
                  {activeItem.warpedUrl ? (
                    <img
                      src={activeItem.warpedUrl}
                      alt="Warped preview"
                      className="max-h-full max-w-full rounded object-contain shadow-sm"
                    />
                  ) : (
                    <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
                  )}
                </div>

                <div className="grid grid-cols-4 gap-1.5 pt-1">
                  {(
                    [
                      { id: 'original', label: 'Original' },
                      { id: 'magic', label: 'Magic Color' },
                      { id: 'bw', label: 'B&W Xerox' },
                      { id: 'grayscale', label: 'Grayscale' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => void runWarpForItem(activeItem, activeItem.corners, f.id)}
                      className={`rounded-xl border px-2 py-2 text-[11px] font-bold transition ${
                        activeItem.filter === f.id
                          ? 'border-[#0D0F14] bg-[#0D0F14] text-white'
                          : 'border-black/10 bg-slate-50 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple={allowMultiple}
            className="hidden"
            onChange={(e) => {
              if (e.target.files) void handleFilesPicked(e.target.files);
              e.target.value = '';
            }}
          />
        </div>

        {/* Footer */}
        {items.length > 0 && (
          <div className="flex items-center justify-between border-t border-black/[0.08] bg-white px-5 py-3">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="rounded-xl border border-black/10 bg-slate-50 px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100"
            >
              {allowMultiple ? '+ Add More Images' : 'Replace Image'}
            </button>

            <button
              type="button"
              disabled={readyItems.length === 0 || isProcessing}
              onClick={() => {
                onConfirmBatch(
                  readyItems.map((it) => ({
                    dataUrl: it.warpedUrl!,
                    originalUrl: it.sourceUrl,
                    filename: it.filename,
                    aspectRatio: it.warpedWidth / Math.max(1, it.warpedHeight),
                  }))
                );
                onClose();
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-5 py-2 text-xs font-bold text-white shadow-xs hover:bg-emerald-700 disabled:opacity-50"
            >
              <Check className="h-4 w-4" />
              {readyItems.length > 1
                ? `Apply All ${readyItems.length} Images`
                : 'Apply Cropped Image'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
