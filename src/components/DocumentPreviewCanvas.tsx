import Konva from 'konva';
import {
  ChevronLeft,
  ChevronRight,
  Crop,
  Maximize2,
  RotateCcw,
  RotateCw,
  Sparkles,
  Sun,
  UploadCloud,
  Wand2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Image as KonvaImage, Layer, Line, Rect, Stage, Transformer } from 'react-konva';
import { PAPER_SPECS } from '../constants/printSpecs';
import { useContainerWidth } from '../hooks/useContainerWidth';
import { usePrintStore } from '../store/usePrintStore';
import type { DocumentLayoutPreset, PlacedDocumentItem } from '../types/print';
import { applyImageAdjustments } from '../utils/imageProcessing';
import { loadHtmlImage, renderPdfPageToDataUrl } from '../utils/pdfEngine';
import { StudioSlider } from './StudioSlider';

interface DocumentPreviewCanvasProps {
  onLoadSample: () => void;
  onTriggerUpload: () => void;
  onCropImageFile: (fileId: string) => void;
}

function DraggablePageNode({
  item,
  isSelected,
  pxPerMm,
  stageW,
  stageH,
  onSelect,
  onChange,
  onCopyStart,
  onCopyCancel,
  onCopyEnd,
}: {
  item: PlacedDocumentItem;
  isSelected: boolean;
  pxPerMm: number;
  stageW: number;
  stageH: number;
  onSelect: () => void;
  onChange: (patch: Partial<PlacedDocumentItem>) => void;
  onCopyStart: (img: HTMLImageElement) => void;
  onCopyCancel: () => void;
  onCopyEnd: (xMm: number, yMm: number) => void;
}) {
  const shapeRef = useRef<Konva.Image | null>(null);
  const trRef = useRef<Konva.Transformer | null>(null);
  const isCopyDragRef = useRef(false);
  const [renderedImg, setRenderedImg] = useState<HTMLImageElement | null>(null);

  useEffect(() => {
    if (!item.previewUrl) {
      setRenderedImg(null);
      return;
    }
    let cancelled = false;
    void applyImageAdjustments(
      item.previewUrl,
      {
        brightness: item.brightness,
        density: item.density,
        autoColor: item.autoColor,
        grayscale: item.colorMode === 'bw',
        rotationDeg: item.rotationDeg ?? 0,
      },
      900
    )
      .then((adjustedUrl) => loadHtmlImage(adjustedUrl))
      .then((img) => {
        if (!cancelled) setRenderedImg(img);
      });
    return () => {
      cancelled = true;
    };
  }, [
    item.previewUrl,
    item.brightness,
    item.density,
    item.autoColor,
    item.colorMode,
    item.rotationDeg,
  ]);

  useEffect(() => {
    if (isSelected && trRef.current && shapeRef.current) {
      trRef.current.nodes([shapeRef.current]);
      trRef.current.getLayer()?.batchDraw();
    }
  }, [isSelected, renderedImg]);

  const activeImg = renderedImg;
  const xPx = item.xMm * pxPerMm;
  const yPx = item.yMm * pxPerMm;
  const wPx = Math.max(20, item.widthMm * pxPerMm);
  const hPx = Math.max(20, item.heightMm * pxPerMm);

  return (
    <>
      {activeImg ? (
        <KonvaImage
          ref={shapeRef}
          image={activeImg}
          x={xPx}
          y={yPx}
          width={wPx}
          height={hPx}
          stroke={isSelected ? '#2563EB' : '#cbd5e1'}
          strokeWidth={isSelected ? 1.5 : 0.75}
          draggable
          onClick={onSelect}
          onTap={onSelect}
          dragBoundFunc={(pos) => ({
            x: Math.max(-wPx * 0.25, Math.min(stageW - wPx * 0.75, pos.x)),
            y: Math.max(-hPx * 0.25, Math.min(stageH - hPx * 0.75, pos.y)),
          })}
          onMouseDown={(e) => {
            const c = e.target.getStage()?.container();
            if (c) c.style.cursor = e.evt?.ctrlKey || e.evt?.metaKey ? 'copy' : 'grabbing';
          }}
          onDragStart={(e) => {
            const isCtrl = Boolean(e.evt?.ctrlKey || e.evt?.metaKey);
            isCopyDragRef.current = isCtrl;
            if (isCtrl && activeImg) {
              const c = e.target.getStage()?.container();
              if (c) c.style.cursor = 'copy';
              onCopyStart(activeImg);
            }
          }}
          onDragMove={(e) => {
            if (!isCopyDragRef.current && (e.evt?.ctrlKey || e.evt?.metaKey) && activeImg) {
              isCopyDragRef.current = true;
              const c = e.target.getStage()?.container();
              if (c) c.style.cursor = 'copy';
              onCopyStart(activeImg);
            }
          }}
          onDragEnd={(e) => {
            const c = e.target.getStage()?.container();
            if (c) c.style.cursor = 'grab';
            const nextXMm = Number((e.target.x() / pxPerMm).toFixed(1));
            const nextYMm = Number((e.target.y() / pxPerMm).toFixed(1));
            const isCopy =
              isCopyDragRef.current || Boolean(e.evt?.ctrlKey || e.evt?.metaKey);
            isCopyDragRef.current = false;

            if (isCopy) {
              e.target.position({ x: xPx, y: yPx });
              if (Math.hypot(nextXMm - item.xMm, nextYMm - item.yMm) > 0.5) {
                onCopyEnd(nextXMm, nextYMm);
              } else {
                onCopyCancel();
              }
              return;
            }

            onChange({
              xMm: nextXMm,
              yMm: nextYMm,
            });
          }}
          onTransformEnd={() => {
            const node = shapeRef.current;
            if (!node) return;
            const scaleX = node.scaleX();
            const scaleY = node.scaleY();
            node.scaleX(1);
            node.scaleY(1);
            const nextW = Math.max(15, (node.width() * scaleX) / pxPerMm);
            const nextH = Math.max(15, (node.height() * scaleY) / pxPerMm);
            onChange({
              xMm: Number((node.x() / pxPerMm).toFixed(1)),
              yMm: Number((node.y() / pxPerMm).toFixed(1)),
              widthMm: Number(nextW.toFixed(1)),
              heightMm: Number(nextH.toFixed(1)),
            });
          }}
          onMouseEnter={(e) => {
            const c = e.target.getStage()?.container();
            if (c) c.style.cursor = 'grab';
          }}
          onMouseLeave={(e) => {
            const c = e.target.getStage()?.container();
            if (c) c.style.cursor = 'default';
          }}
        />
      ) : (
        <Rect
          x={xPx}
          y={yPx}
          width={wPx}
          height={hPx}
          fill="#f8fafc"
          stroke="#cbd5e1"
          dash={[4, 4]}
          onClick={onSelect}
          onTap={onSelect}
        />
      )}

      {isSelected && activeImg && (
        <Transformer
          ref={trRef}
          rotateEnabled={false}
          anchorSize={10}
          anchorCornerRadius={3}
          anchorFill="#ffffff"
          anchorStroke="#2563EB"
          borderStroke="#2563EB"
          keepRatio={false}
          boundBoxFunc={(oldBox, newBox) => {
            if (newBox.width < 20 || newBox.height < 20) return oldBox;
            return newBox;
          }}
        />
      )}
    </>
  );
}

export function DocumentPreviewCanvas({
  onLoadSample,
  onTriggerUpload,
  onCropImageFile,
}: DocumentPreviewCanvasProps) {
  const {
    studioMode,
    paperSize,
    files,
    placedDocs,
    selectedPlacedDocId,
    setSelectedPlacedDocId,
    activePreviewSheet,
    setActivePreviewSheet,
    layoutPreset,
    setLayoutPreset,
    marginMm,
    updatePlacedDoc,
    rotatePlacedDoc,
    duplicatePlacedDoc,
    applyAdjustmentsToAllDocs,
    resetPreviewLayout,
    setPagePreview,
  } = usePrintStore();

  const [docCopyGhost, setDocCopyGhost] = useState<{
    item: PlacedDocumentItem;
    img: HTMLImageElement;
  } | null>(null);

  const { containerRef, containerWidth } = useContainerWidth(440);
  const spec = PAPER_SPECS[paperSize];
  const stageW = Math.max(240, Math.min(460, containerWidth - 32));
  const pxPerMm = stageW / spec.widthMm;
  const stageH = Math.round(spec.heightMm * pxPerMm);

  const totalSheets = useMemo(
    () => Math.max(1, placedDocs.reduce((m, it) => Math.max(m, it.sheetIndex + 1), 1)),
    [placedDocs]
  );

  const currentSheetItems = useMemo(
    () => placedDocs.filter((it) => it.sheetIndex === activePreviewSheet),
    [placedDocs, activePreviewSheet]
  );

  useEffect(() => {
    for (const item of currentSheetItems) {
      if (item.previewUrl) continue;
      const file = files.find((f) => f.id === item.fileId);
      if (!file || file.kind !== 'pdf') continue;
      void renderPdfPageToDataUrl(file.bytes, item.pageNumber, 520).then((url) => {
        setPagePreview(file.id, item.pageNumber, url);
      });
    }
  }, [currentSheetItems, files, setPagePreview]);

  const selectedItem =
    currentSheetItems.find((it) => it.id === selectedPlacedDocId) ??
    currentSheetItems[0] ??
    null;

  // Arrow keys align the selected document on the print preview sheet (1mm default, Shift=5mm, Alt=0.25mm)
  useEffect(() => {
    if (studioMode !== 'documents') return;
    const activeTarget = selectedPlacedDocId
      ? currentSheetItems.find((it) => it.id === selectedPlacedDocId) ?? null
      : null;
    if (!activeTarget) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }

      let dxMm = 0;
      let dyMm = 0;
      const step = e.shiftKey ? 5 : e.altKey ? 0.25 : 1;
      if (e.key === 'ArrowLeft') dxMm = -step;
      else if (e.key === 'ArrowRight') dxMm = step;
      else if (e.key === 'ArrowUp') dyMm = -step;
      else if (e.key === 'ArrowDown') dyMm = step;
      else return;

      e.preventDefault();
      const nextX = Math.max(
        -activeTarget.widthMm * 0.25,
        Math.min(spec.widthMm - activeTarget.widthMm * 0.75, activeTarget.xMm + dxMm)
      );
      const nextY = Math.max(
        -activeTarget.heightMm * 0.25,
        Math.min(spec.heightMm - activeTarget.heightMm * 0.75, activeTarget.yMm + dyMm)
      );
      updatePlacedDoc(activeTarget.id, {
        xMm: Number(nextX.toFixed(2)),
        yMm: Number(nextY.toFixed(2)),
      });
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    studioMode,
    selectedPlacedDocId,
    currentSheetItems,
    spec.widthMm,
    spec.heightMm,
    updatePlacedDoc,
  ]);

  const selectedFileKind = selectedItem
    ? files.find((f) => f.id === selectedItem.fileId)?.kind ?? null
    : null;

  const applyQuickSize = (preset: 'full' | 'half' | 'quarter' | 'card') => {
    if (!selectedItem) return;
    const file = files.find((f) => f.id === selectedItem.fileId);
    const ar = file?.aspectRatio || 0.707;
    const usableW = spec.widthMm - marginMm * 2;
    const usableH = spec.heightMm - marginMm * 2;

    let targetW = usableW;
    let targetH = targetW / ar;

    if (preset === 'full') {
      if (targetH > usableH) {
        targetH = usableH;
        targetW = targetH * ar;
      }
    } else if (preset === 'half') {
      targetW = usableW * 0.68;
      targetH = targetW / ar;
      if (targetH > usableH * 0.5) {
        targetH = usableH * 0.5;
        targetW = targetH * ar;
      }
    } else if (preset === 'quarter') {
      targetW = usableW * 0.46;
      targetH = targetW / ar;
    } else if (preset === 'card') {
      targetW = 85.6;
      targetH = 54;
    }

    updatePlacedDoc(selectedItem.id, {
      widthMm: Number(targetW.toFixed(1)),
      heightMm: Number(targetH.toFixed(1)),
      xMm: Number(((spec.widthMm - targetW) / 2).toFixed(1)),
      yMm: Number(((spec.heightMm - targetH) / 2).toFixed(1)),
    });
  };

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-3xl border border-black/[0.08] bg-white shadow-xs">
      {/* Clean Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.07] bg-white px-3 py-2.5 sm:px-4">
        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              { id: '1up', label: '1 / Page' },
              { id: '2up', label: '2 / Page' },
              { id: '4up', label: '4 / Page' },
            ] as Array<{ id: DocumentLayoutPreset; label: string }>
          ).map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => setLayoutPreset(preset.id)}
              className={`rounded-xl px-2.5 py-1.5 text-xs font-bold transition ${
                layoutPreset === preset.id
                  ? 'bg-[#0D0F14] text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {preset.label}
            </button>
          ))}
          {layoutPreset === 'custom' && (
            <span className="rounded-xl bg-blue-50 px-2.5 py-1.5 text-xs font-bold text-blue-700">
              Custom Placed
            </span>
          )}
        </div>

        {files.length > 0 && (
          <button
            type="button"
            onClick={resetPreviewLayout}
            className="inline-flex items-center gap-1 rounded-xl border border-black/10 px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset
          </button>
        )}
      </div>

      {/* Selected Document Controls (Size + Image Adjustments) */}
      {selectedItem && (
        <div className="space-y-2 border-b border-black/[0.06] bg-slate-50/80 px-3 py-2 text-xs sm:px-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'full', label: 'Full' },
                  { id: 'half', label: 'Half' },
                  { id: 'quarter', label: 'Small' },
                  { id: 'card', label: 'Card' },
                ] as const
              ).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => applyQuickSize(s.id)}
                  className="rounded-lg border border-black/10 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:border-blue-500 hover:text-blue-700"
                >
                  {s.label}
                </button>
              ))}

              <button
                type="button"
                onClick={() =>
                  updatePlacedDoc(selectedItem.id, {
                    xMm: Number(((spec.widthMm - selectedItem.widthMm) / 2).toFixed(1)),
                    yMm: Number(((spec.heightMm - selectedItem.heightMm) / 2).toFixed(1)),
                  })
                }
                className="inline-flex items-center gap-1 rounded-lg bg-blue-50 px-2.5 py-1 text-[11px] font-bold text-blue-700 hover:bg-blue-100"
              >
                <Maximize2 className="h-3 w-3" />
                Center
              </button>

              <button
                type="button"
                aria-label="Rotate document left"
                title="Rotate 90° Left"
                onClick={() => rotatePlacedDoc(selectedItem.id, -90)}
                className="inline-flex items-center gap-1 rounded-lg border border-black/10 bg-white px-2 py-1 text-[11px] font-bold text-slate-700 hover:border-blue-500 hover:text-blue-700"
              >
                <RotateCcw className="h-3 w-3" />
                90°
              </button>
              <button
                type="button"
                aria-label="Rotate document right"
                title="Rotate 90° Right"
                onClick={() => rotatePlacedDoc(selectedItem.id, 90)}
                className="inline-flex items-center gap-1 rounded-lg border border-black/10 bg-white px-2 py-1 text-[11px] font-bold text-slate-700 hover:border-blue-500 hover:text-blue-700"
              >
                <RotateCw className="h-3 w-3" />
                90°
              </button>
              {(selectedItem.rotationDeg ?? 0) !== 0 && (
                <span className="font-mono-tech rounded-md bg-blue-50 px-1.5 py-0.5 text-[10px] font-bold text-blue-700">
                  {selectedItem.rotationDeg}°
                </span>
              )}

              {selectedFileKind === 'image' && (
                <button
                  type="button"
                  onClick={() => onCropImageFile(selectedItem.fileId)}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100"
                >
                  <Crop className="h-3 w-3" />
                  Crop / Edges
                </button>
              )}
            </div>

            <div className="flex items-center gap-1 text-[11px] font-semibold text-slate-600">
              <input
                type="number"
                aria-label="Width in mm"
                min={15}
                max={spec.widthMm}
                value={Math.round(selectedItem.widthMm)}
                onChange={(e) =>
                  updatePlacedDoc(selectedItem.id, {
                    widthMm: Math.max(15, Math.min(spec.widthMm, Number(e.target.value) || 20)),
                  })
                }
                className="w-12 rounded-lg border border-slate-300 bg-white px-1.5 py-1 text-center font-bold text-slate-900"
              />
              <span>×</span>
              <input
                type="number"
                aria-label="Height in mm"
                min={15}
                max={spec.heightMm}
                value={Math.round(selectedItem.heightMm)}
                onChange={(e) =>
                  updatePlacedDoc(selectedItem.id, {
                    heightMm: Math.max(15, Math.min(spec.heightMm, Number(e.target.value) || 20)),
                  })
                }
                className="w-12 rounded-lg border border-slate-300 bg-white px-1.5 py-1 text-center font-bold text-slate-900"
              />
              <span className="text-slate-400">mm</span>
            </div>
          </div>

          {/* Brightness, Density & Auto Color Correction */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.05] pt-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() =>
                  updatePlacedDoc(selectedItem.id, { autoColor: !selectedItem.autoColor })
                }
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 font-bold transition ${
                  selectedItem.autoColor
                    ? 'border-blue-600 bg-blue-600 text-white'
                    : 'border-black/10 bg-white text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Wand2 className="h-3 w-3" />
                Auto Color {selectedItem.autoColor ? 'ON' : 'Fix'}
              </button>

              <label className="flex items-center gap-2 font-semibold text-slate-600">
                <Sun className="h-3.5 w-3.5 text-amber-500" />
                <span className="whitespace-nowrap">
                  Brightness{' '}
                  <span className="font-mono-tech text-[#0D0F14]">
                    {Math.round(selectedItem.brightness * 100)}%
                  </span>
                </span>
                <StudioSlider
                  aria-label="Document brightness"
                  min={0.6}
                  max={1.45}
                  step={0.05}
                  value={selectedItem.brightness}
                  onChange={(e) =>
                    updatePlacedDoc(selectedItem.id, {
                      brightness: parseFloat(e.target.value),
                    })
                  }
                  className="w-24 sm:w-28"
                />
              </label>

              <label className="flex items-center gap-2 font-semibold text-slate-600">
                <span className="whitespace-nowrap">
                  Density{' '}
                  <span className="font-mono-tech text-[#0D0F14]">
                    {Math.round(selectedItem.density * 100)}%
                  </span>
                </span>
                <StudioSlider
                  aria-label="Document ink density"
                  min={0.65}
                  max={1.65}
                  step={0.05}
                  value={selectedItem.density}
                  onChange={(e) =>
                    updatePlacedDoc(selectedItem.id, {
                      density: parseFloat(e.target.value),
                    })
                  }
                  className="w-24 sm:w-28"
                />
              </label>
            </div>

            <div className="flex items-center gap-2">
              {placedDocs.length > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    applyAdjustmentsToAllDocs({
                      brightness: selectedItem.brightness,
                      density: selectedItem.density,
                      autoColor: selectedItem.autoColor,
                    })
                  }
                  className="font-bold text-blue-600 hover:underline"
                >
                  Apply to All
                </button>
              )}
              {(selectedItem.brightness !== 1 ||
                selectedItem.density !== 1 ||
                selectedItem.autoColor) && (
                <button
                  type="button"
                  onClick={() =>
                    updatePlacedDoc(selectedItem.id, {
                      brightness: 1,
                      density: 1,
                      autoColor: false,
                    })
                  }
                  className="font-semibold text-slate-500 hover:text-[#0D0F14]"
                >
                  Reset Tone
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Responsive Paper Workspace */}
      <div
        ref={containerRef}
        className="studio-dot-grid flex flex-1 items-center justify-center overflow-hidden p-4 sm:p-6"
      >
        {files.length === 0 ? (
          <div className="studio-paper-shadow flex w-full max-w-[340px] flex-col items-center justify-center rounded-sm border border-black/10 bg-white px-6 py-12 text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-700">
              <UploadCloud className="h-6 w-6" />
            </div>
            <h3 className="text-base font-extrabold text-[#0D0F14]">
              Your Print Preview Appears Here
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
              Upload any PDF or photo. You can drag and resize pages directly on the {spec.name}{' '}
              paper sheet before printing.
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={onTriggerUpload}
                className="rounded-xl bg-[#0D0F14] px-4 py-2.5 text-xs font-bold text-white hover:bg-slate-800"
              >
                Choose Files
              </button>
              <button
                type="button"
                onClick={onLoadSample}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-50 px-4 py-2.5 text-xs font-bold text-blue-700 hover:bg-blue-100"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Try Sample PDF
              </button>
            </div>
          </div>
        ) : (
          <div className="studio-paper-shadow relative rounded-xs bg-white ring-1 ring-black/10">
            <Stage
              width={stageW}
              height={stageH}
              onMouseDown={(e) => {
                if (e.target === e.target.getStage()) setSelectedPlacedDocId(null);
              }}
              onTouchStart={(e) => {
                if (e.target === e.target.getStage()) setSelectedPlacedDocId(null);
              }}
            >
              <Layer>
                <Rect x={0} y={0} width={stageW} height={stageH} fill="#FFFFFF" listening={false} />

                {marginMm > 0 && (
                  <Rect
                    x={marginMm * pxPerMm}
                    y={marginMm * pxPerMm}
                    width={(spec.widthMm - marginMm * 2) * pxPerMm}
                    height={(spec.heightMm - marginMm * 2) * pxPerMm}
                    stroke="#e2e8f0"
                    strokeWidth={0.8}
                    dash={[4, 4]}
                    listening={false}
                  />
                )}

                <Line
                  points={[stageW / 2, 0, stageW / 2, stageH]}
                  stroke="#f1f5f9"
                  strokeWidth={0.8}
                  listening={false}
                />
                <Line
                  points={[0, stageH / 2, stageW, stageH / 2]}
                  stroke="#f1f5f9"
                  strokeWidth={0.8}
                  listening={false}
                />

                {docCopyGhost && (
                  <KonvaImage
                    image={docCopyGhost.img}
                    x={docCopyGhost.item.xMm * pxPerMm}
                    y={docCopyGhost.item.yMm * pxPerMm}
                    width={Math.max(20, docCopyGhost.item.widthMm * pxPerMm)}
                    height={Math.max(20, docCopyGhost.item.heightMm * pxPerMm)}
                    stroke="#cbd5e1"
                    strokeWidth={0.75}
                    listening={false}
                  />
                )}

                {currentSheetItems.map((item) => (
                  <DraggablePageNode
                    key={item.id}
                    item={item}
                    isSelected={item.id === (selectedItem?.id ?? null)}
                    pxPerMm={pxPerMm}
                    stageW={stageW}
                    stageH={stageH}
                    onSelect={() => setSelectedPlacedDocId(item.id)}
                    onChange={(patch) => updatePlacedDoc(item.id, patch)}
                    onCopyStart={(img) => setDocCopyGhost({ item, img })}
                    onCopyCancel={() => setDocCopyGhost(null)}
                    onCopyEnd={(xMm, yMm) => {
                      setDocCopyGhost(null);
                      duplicatePlacedDoc(item.id, xMm, yMm);
                    }}
                  />
                ))}
              </Layer>
            </Stage>
          </div>
        )}
      </div>

      {/* Simple Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.07] bg-white px-4 py-2.5 text-xs">
        <span className="text-slate-500">
          {spec.name} · Drag, resize, or use Arrow keys to align
          {selectedPlacedDocId && selectedItem
            ? ` (X: ${selectedItem.xMm.toFixed(1)}mm, Y: ${selectedItem.yMm.toFixed(1)}mm)`
            : ''}
        </span>

        {files.length > 0 && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={activePreviewSheet <= 0}
              onClick={() => setActivePreviewSheet(Math.max(0, activePreviewSheet - 1))}
              className="rounded-lg border border-slate-200 p-1 text-slate-700 hover:bg-slate-50 disabled:opacity-35"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="font-bold text-[#0D0F14]">
              {activePreviewSheet + 1} / {totalSheets}
            </span>
            <button
              type="button"
              disabled={activePreviewSheet >= totalSheets - 1}
              onClick={() =>
                setActivePreviewSheet(Math.min(totalSheets - 1, activePreviewSheet + 1))
              }
              className="rounded-lg border border-slate-200 p-1 text-slate-700 hover:bg-slate-50 disabled:opacity-35"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
