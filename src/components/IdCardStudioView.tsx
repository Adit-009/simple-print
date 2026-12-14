import {
  CreditCard,
  Download,
  Loader2,
  Printer,
  ScanLine,
  Upload,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { extractFilesFromClipboard, fileToDataUrl } from '../utils/imageProcessing';
import {
  buildIdCardPdf,
  downloadPdfBytes,
  openPdfPrintDialog,
} from '../utils/pdfEngine';
import { EdgeScannerModal } from './EdgeScannerModal';

export function IdCardStudioView() {
  const [frontUrl, setFrontUrl] = useState<string | null>(null);
  const [backUrl, setBackUrl] = useState<string | null>(null);
  const [isColor, setIsColor] = useState<boolean>(true);
  const [copies, setCopies] = useState<number>(1);
  const [scanSide, setScanSide] = useState<'front' | 'back' | null>(null);
  const [scanInitialUrl, setScanInitialUrl] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);

  const frontInputRef = useRef<HTMLInputElement | null>(null);
  const backInputRef = useRef<HTMLInputElement | null>(null);

  const handleFileUpload = useCallback(async (side: 'front' | 'back', file: File) => {
    if (!file.type.startsWith('image/')) return;
    const url = await fileToDataUrl(file);
    setScanInitialUrl(url);
    setScanSide(side);
  }, []);

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const pasted = extractFilesFromClipboard(e.clipboardData).find((f) =>
        f.type.startsWith('image/')
      );
      if (pasted) {
        e.preventDefault();
        void handleFileUpload(frontUrl ? 'back' : 'front', pasted);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [frontUrl, handleFileUpload]);

  const handleExport = async (action: 'print' | 'download') => {
    if (!frontUrl) return;
    setIsExporting(true);
    try {
      const pdfBytes = await buildIdCardPdf({
        frontDataUrl: frontUrl,
        backDataUrl: backUrl,
        copies,
        isColor,
      });

      if (action === 'print') {
        openPdfPrintDialog(pdfBytes, `ID Card Copy (${isColor ? 'Color' : 'B&W'})`, 'A4');
      } else {
        downloadPdfBytes(pdfBytes, `ID_Card_A4_${Date.now()}.pdf`);
      }
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5 px-4 py-6">
      <div className="rounded-3xl border border-black/[0.08] bg-white p-5 shadow-2xs">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <span className="font-mono-tech text-[10px] font-bold uppercase tracking-wider text-slate-400">
              ISO CR-80 Standard · 85.6 × 53.98 mm
            </span>
            <h2 className="mt-0.5 text-base font-extrabold text-[#0D0F14]">
              A4 Real-Size ID Card Copy
            </h2>
          </div>
          <CreditCard className="h-5 w-5 text-blue-600" />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <div className="text-xs font-bold text-slate-700">Front Side (Required)</div>
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                const f = e.dataTransfer.files?.[0];
                if (f && f.type.startsWith('image/')) {
                  e.preventDefault();
                  e.stopPropagation();
                  void handleFileUpload('front', f);
                }
              }}
              className="studio-dot-grid flex h-44 flex-col items-center justify-center overflow-hidden rounded-2xl border border-dashed border-slate-300 p-2"
            >
              {frontUrl ? (
                <img
                  src={frontUrl}
                  alt="Front ID"
                  className={`max-h-full max-w-full rounded object-contain shadow-sm ${
                    !isColor ? 'grayscale' : ''
                  }`}
                />
              ) : (
                <span className="text-center text-xs text-slate-400">
                  Drag, paste (Ctrl+V), or tap below to add Front
                </span>
              )}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => frontInputRef.current?.click()}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#0D0F14] px-3 py-2 text-xs font-bold text-white hover:bg-slate-800"
              >
                <Upload className="h-3.5 w-3.5" />
                {frontUrl ? 'Replace Front' : 'Add Front Photo'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setScanInitialUrl(frontUrl);
                  setScanSide('front');
                }}
                className="inline-flex items-center gap-1 rounded-xl border border-emerald-600/25 bg-emerald-500/10 px-3 py-2 text-xs font-bold text-emerald-900 hover:bg-emerald-500/20"
              >
                <ScanLine className="h-3.5 w-3.5" />
                Edge Scan
              </button>
            </div>
            <input
              ref={frontInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleFileUpload('front', f);
                e.target.value = '';
              }}
            />
          </div>

          <div className="space-y-2">
            <div className="text-xs font-bold text-slate-700">Back Side (Optional)</div>
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                const f = e.dataTransfer.files?.[0];
                if (f && f.type.startsWith('image/')) {
                  e.preventDefault();
                  e.stopPropagation();
                  void handleFileUpload('back', f);
                }
              }}
              className="studio-dot-grid flex h-44 flex-col items-center justify-center overflow-hidden rounded-2xl border border-dashed border-slate-300 p-2"
            >
              {backUrl ? (
                <img
                  src={backUrl}
                  alt="Back ID"
                  className={`max-h-full max-w-full rounded object-contain shadow-sm ${
                    !isColor ? 'grayscale' : ''
                  }`}
                />
              ) : (
                <span className="text-center text-xs text-slate-400">
                  Drag, paste (Ctrl+V), or tap below (optional)
                </span>
              )}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => backInputRef.current?.click()}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-black/10 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                <Upload className="h-3.5 w-3.5" />
                {backUrl ? 'Replace Back' : 'Add Back Photo'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setScanInitialUrl(backUrl);
                  setScanSide('back');
                }}
                className="inline-flex items-center gap-1 rounded-xl border border-emerald-600/25 bg-emerald-500/10 px-3 py-2 text-xs font-bold text-emerald-900 hover:bg-emerald-500/20"
              >
                <ScanLine className="h-3.5 w-3.5" />
                Edge Scan
              </button>
            </div>
            <input
              ref={backInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleFileUpload('back', f);
                e.target.value = '';
              }}
            />
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-black/[0.08] bg-white p-4 shadow-2xs">
        <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setIsColor(false)}
            className={`rounded-lg px-4 py-2 text-xs font-bold ${
              !isColor ? 'bg-[#0D0F14] text-white' : 'text-slate-600'
            }`}
          >
            B&amp;W
          </button>
          <button
            type="button"
            onClick={() => setIsColor(true)}
            className={`rounded-lg px-4 py-2 text-xs font-bold ${
              isColor ? 'bg-blue-600 text-white' : 'text-slate-600'
            }`}
          >
            Colour
          </button>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs font-bold text-slate-600">Copies:</span>
          <button
            type="button"
            disabled={copies <= 1}
            onClick={() => setCopies((c) => Math.max(1, c - 1))}
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-black/10 font-bold disabled:opacity-40"
          >
            −
          </button>
          <input
            type="number"
            min={1}
            max={40}
            value={copies}
            onChange={(e) =>
              setCopies(Math.max(1, Math.min(40, parseInt(e.target.value, 10) || 1)))
            }
            className="font-mono-tech h-9 w-16 rounded-xl border border-black/10 text-center text-xs font-bold"
          />
          <button
            type="button"
            onClick={() => setCopies((c) => Math.min(40, c + 1))}
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-black/10 font-bold"
          >
            +
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          disabled={!frontUrl || isExporting}
          onClick={() => void handleExport('print')}
          className="inline-flex items-center justify-center gap-2 rounded-2xl bg-blue-600 px-5 py-3 text-xs font-bold text-white shadow-sm hover:bg-blue-700 disabled:opacity-40"
        >
          {isExporting ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Printer className="h-4 w-4" />
          )}
          Print ID Sheet
        </button>
        <button
          type="button"
          disabled={!frontUrl || isExporting}
          onClick={() => void handleExport('download')}
          className="inline-flex items-center justify-center gap-2 rounded-2xl bg-[#0D0F14] px-5 py-3 text-xs font-bold text-white shadow-sm hover:bg-slate-800 disabled:opacity-40"
        >
          <Download className="h-4 w-4" />
          Download A4 PDF
        </button>
      </div>

      <EdgeScannerModal
        isOpen={scanSide !== null}
        allowMultiple={false}
        title={scanSide === 'back' ? 'Scan Back Side of ID Card' : 'Scan Front Side of ID Card'}
        initialDataUrl={scanInitialUrl}
        onClose={() => {
          setScanSide(null);
          setScanInitialUrl(null);
        }}
        onConfirmBatch={(results) => {
          if (!results[0]) return;
          if (scanSide === 'front') setFrontUrl(results[0].dataUrl);
          else if (scanSide === 'back') setBackUrl(results[0].dataUrl);
        }}
      />
    </div>
  );
}
