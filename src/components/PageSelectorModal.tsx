import { ChevronLeft, ChevronRight, Loader2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { usePrintStore } from '../store/usePrintStore';
import type { PrintLineConfig, UploadedPrintFile } from '../types/print';
import { renderPdfPageToDataUrl } from '../utils/pdfEngine';

interface PageSelectorModalProps {
  file: UploadedPrintFile;
  line: PrintLineConfig;
  onClose: () => void;
}

export function PageSelectorModal({ file, line, onClose }: PageSelectorModalProps) {
  const { updatePrintLine, setPagePreview } = usePrintStore();
  const [currentPage, setCurrentPage] = useState(1);
  const [mode, setMode] = useState<'all' | 'custom'>(line.pageSelectionMode);
  const [selected, setSelected] = useState<number[]>(line.selectedPages);
  const [loadingPreview, setLoadingPreview] = useState(false);

  const previewUrl =
    file.kind === 'image' ? file.thumbnailUrl : file.pagePreviews[currentPage];

  useEffect(() => {
    if (file.kind !== 'pdf' || file.pagePreviews[currentPage]) return;
    let cancelled = false;
    setLoadingPreview(true);
    void renderPdfPageToDataUrl(file.bytes, currentPage, 560)
      .then((url) => {
        if (!cancelled) setPagePreview(file.id, currentPage, url);
      })
      .finally(() => {
        if (!cancelled) setLoadingPreview(false);
      });
    return () => {
      cancelled = true;
    };
  }, [file.id, file.kind, file.bytes, file.pagePreviews, currentPage, setPagePreview]);

  const togglePage = (p: number) => {
    setMode('custom');
    setSelected((prev) => {
      const exists = prev.includes(p);
      if (exists && prev.length === 1) return prev; // Keep at least 1 page
      return exists ? prev.filter((x) => x !== p) : [...prev, p].sort((a, b) => a - b);
    });
  };

  const handleApply = () => {
    const finalPages =
      mode === 'all'
        ? Array.from({ length: file.totalPages }, (_, i) => i + 1)
        : selected;
    updatePrintLine(file.id, line.id, {
      pageSelectionMode: mode,
      selectedPages: finalPages,
    });
    onClose();
  };

  const activeCount = mode === 'all' ? file.totalPages : selected.length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 backdrop-blur-xs">
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Preview &amp; Configure Pages</h3>
            <p className="text-xs text-slate-500">
              {file.name} · {line.label}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* Live Document Preview */}
          <div className="rounded-xl border border-slate-200 bg-slate-100 p-3">
            <div className="mb-2 flex items-center justify-between text-xs font-semibold text-slate-600">
              <span>Live Document Preview</span>
              <span>
                Page {currentPage} of {file.totalPages}
              </span>
            </div>

            <div className="flex h-72 items-center justify-center overflow-hidden rounded-lg bg-white shadow-inner">
              {loadingPreview && !previewUrl ? (
                <Loader2 className="h-6 w-6 animate-spin text-indigo-600" />
              ) : previewUrl ? (
                <img
                  src={previewUrl}
                  alt={`Page ${currentPage}`}
                  className="max-h-full max-w-full object-contain"
                />
              ) : (
                <span className="text-xs text-slate-400">Preview unavailable</span>
              )}
            </div>

            {file.totalPages > 1 && (
              <div className="mt-3 flex items-center justify-center gap-3">
                <button
                  type="button"
                  disabled={currentPage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  Previous
                </button>
                <span className="text-xs font-bold text-slate-700">
                  {currentPage} / {file.totalPages}
                </span>
                <button
                  type="button"
                  disabled={currentPage >= file.totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(file.totalPages, p + 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 disabled:opacity-40"
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* Print Mode */}
          <div>
            <p className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">
              Select Print Mode
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setMode('all')}
                className={`rounded-xl border px-3.5 py-2.5 text-xs font-bold transition ${
                  mode === 'all'
                    ? 'border-indigo-600 bg-indigo-50 text-indigo-800 ring-1 ring-indigo-600'
                    : 'border-slate-200 bg-white text-slate-700'
                }`}
              >
                All Pages ({file.totalPages})
              </button>
              <button
                type="button"
                onClick={() => setMode('custom')}
                className={`rounded-xl border px-3.5 py-2.5 text-xs font-bold transition ${
                  mode === 'custom'
                    ? 'border-indigo-600 bg-indigo-50 text-indigo-800 ring-1 ring-indigo-600'
                    : 'border-slate-200 bg-white text-slate-700'
                }`}
              >
                Custom Selection ({selected.length})
              </button>
            </div>
          </div>

          {mode === 'custom' && (
            <div>
              <p className="mb-2 text-xs text-slate-500">
                Tap page numbers to include or exclude them:
              </p>
              <div className="flex flex-wrap gap-2">
                {Array.from({ length: file.totalPages }, (_, i) => i + 1).map((p) => {
                  const isSelected = selected.includes(p);
                  return (
                    <button
                      key={p}
                      type="button"
                      onClick={() => {
                        togglePage(p);
                        setCurrentPage(p);
                      }}
                      className={`h-9 min-w-[2.25rem] rounded-lg border px-2.5 text-xs font-bold transition ${
                        isSelected
                          ? 'border-indigo-600 bg-indigo-600 text-white'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {p}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleApply}
            className="rounded-xl bg-indigo-600 px-5 py-2 text-xs font-bold text-white hover:bg-indigo-700"
          >
            Apply ({activeCount} {activeCount === 1 ? 'Page' : 'Pages'})
          </button>
        </div>
      </div>
    </div>
  );
}
