import {
  Download,
  Grid2x2,
  Loader2,
  Printer,
  Scissors,
  Trash2,
  Upload,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { extractFilesFromClipboard, fileToDataUrl } from '../utils/imageProcessing';
import {
  buildCollagePdf,
  downloadPdfBytes,
  openPdfPrintDialog,
} from '../utils/pdfEngine';

export function CollageStudioView() {
  const [photos, setPhotos] = useState<Array<{ id: string; url: string; name: string }>>([]);
  const [showGuides, setShowGuides] = useState(true);
  const [isExporting, setIsExporting] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const handleFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const remaining = 12 - photos.length;
      const picked = Array.from(fileList).slice(0, Math.max(0, remaining));
      const added: Array<{ id: string; url: string; name: string }> = [];
      for (const f of picked) {
        if (!f.type.startsWith('image/')) continue;
        added.push({
          id: `col-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          url: await fileToDataUrl(f),
          name: f.name,
        });
      }
      if (added.length > 0) setPhotos((prev) => [...prev, ...added]);
    },
    [photos.length]
  );

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const pasted = extractFilesFromClipboard(e.clipboardData).filter((f) =>
        f.type.startsWith('image/')
      );
      if (pasted.length > 0) {
        e.preventDefault();
        void handleFiles(pasted);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handleFiles]);

  const handleExport = async (action: 'print' | 'download') => {
    if (photos.length === 0) return;
    setIsExporting(true);
    try {
      const pdfBytes = await buildCollagePdf({
        photoUrls: photos.map((p) => p.url),
        showScissorGuides: showGuides,
      });

      if (action === 'print') {
        openPdfPrintDialog(pdfBytes, `A4 Photo Collage (${photos.length} photos)`, 'A4');
      } else {
        downloadPdfBytes(pdfBytes, `Photo_Collage_${photos.length}photos_${Date.now()}.pdf`);
      }
    } finally {
      setIsExporting(false);
    }
  };

  const cols = photos.length <= 1 ? 1 : photos.length <= 4 ? 2 : 3;

  return (
    <div className="mx-auto max-w-4xl space-y-5 px-4 py-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-black/[0.08] bg-white p-4 shadow-2xs">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0D0F14] text-white">
            <Grid2x2 className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-sm font-extrabold text-[#0D0F14]">
              Multi-Photo A4 Collage Sheet ({photos.length}/12 Photos)
            </h2>
            <p className="text-xs text-slate-500">
              Auto-arranges 1–12 photos onto one A4 sheet with optional scissor guides.
            </p>
          </div>
        </div>

        <label className="flex cursor-pointer items-center gap-1.5 text-xs font-bold text-slate-700">
          <input
            type="checkbox"
            checked={showGuides}
            onChange={(e) => setShowGuides(e.target.checked)}
            className="accent-blue-600"
          />
          <Scissors className="h-3.5 w-3.5 text-slate-500" />
          Smart Scissor Guides
        </label>
      </div>

      {photos.length < 12 && (
        <button
          type="button"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            if (e.dataTransfer.files) void handleFiles(e.dataTransfer.files);
          }}
          onClick={() => inputRef.current?.click()}
          className="flex w-full flex-col items-center justify-center rounded-3xl border-2 border-dashed border-slate-300 bg-white px-6 py-8 text-center transition hover:border-blue-500 hover:bg-blue-50/30"
        >
          <Upload className="mb-2 h-8 w-8 text-blue-600" />
          <span className="text-sm font-extrabold text-[#0D0F14]">
            Tap, Drag &amp; Drop, or Paste (Ctrl+V) up to 12 Photos ({12 - photos.length} left)
          </span>
          <span className="mt-1 text-xs text-slate-500">JPG, PNG, WEBP</span>
        </button>
      )}
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files) void handleFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {photos.length > 0 && (
        <div className="studio-dot-grid rounded-3xl border border-black/[0.08] p-6">
          <div
            className="studio-paper-shadow mx-auto grid aspect-[210/297] max-w-md gap-2 rounded-xs bg-white p-3 ring-1 ring-black/10"
            style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
          >
            {photos.map((p) => (
              <div
                key={p.id}
                className={`group relative flex items-center justify-center overflow-hidden rounded bg-slate-50 p-1 ${
                  showGuides ? 'border border-dashed border-slate-400' : ''
                }`}
              >
                <img src={p.url} alt={p.name} className="max-h-full max-w-full object-contain" />
                <button
                  type="button"
                  onClick={() => setPhotos((prev) => prev.filter((x) => x.id !== p.id))}
                  className="absolute right-1 top-1 rounded-md bg-white/95 p-1 text-rose-600 opacity-0 shadow-xs transition group-hover:opacity-100"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          disabled={photos.length === 0 || isExporting}
          onClick={() => void handleExport('print')}
          className="inline-flex items-center justify-center gap-2 rounded-2xl bg-blue-600 px-5 py-3 text-xs font-bold text-white shadow-sm hover:bg-blue-700 disabled:opacity-40"
        >
          {isExporting ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Printer className="h-4 w-4" />
          )}
          Print Collage A4
        </button>
        <button
          type="button"
          disabled={photos.length === 0 || isExporting}
          onClick={() => void handleExport('download')}
          className="inline-flex items-center justify-center gap-2 rounded-2xl bg-[#0D0F14] px-5 py-3 text-xs font-bold text-white shadow-sm hover:bg-slate-800 disabled:opacity-40"
        >
          <Download className="h-4 w-4" />
          Download A4 PDF
        </button>
      </div>
    </div>
  );
}
