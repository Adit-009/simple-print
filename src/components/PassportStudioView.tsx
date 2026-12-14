import Konva from 'konva';
import {
  ClipboardPaste,
  Download,
  Eraser,
  Loader2,
  MousePointer2,
  Printer,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Scissors,
  Sparkles,
  Trash2,
  Upload,
  UserPlus,
  Wand2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Image as KonvaImage,
  Layer,
  Line,
  Rect,
  Stage,
  Transformer,
} from 'react-konva';
import { BG_COLOR_PRESETS, PASSPORT_SHEET_SPECS } from '../constants/printSpecs';
import { useContainerWidth } from '../hooks/useContainerWidth';
import { useLockWheelToElement } from '../hooks/useLockWheelToElement';
import { usePrintStore } from '../store/usePrintStore';
import { StudioSlider } from './StudioSlider';
import type {
  PassportPerson,
  PassportSheetSize,
  PhotoSizeMode,
  PlacedPhotoItem,
  SizeUnit,
} from '../types/print';
import {
  composePassportPhoto,
  fileToDataUrl,
  generateDemoPortraitDataUrl,
  preloadBackgroundRemovalModel,
  readFilesFromNavigatorClipboard,
  removePortraitBackground,
  rotateImageDataUrl,
} from '../utils/imageProcessing';
import {
  buildPassportSheetPdf,
  downloadPdfBytes,
  loadHtmlImage,
  openPdfPrintDialog,
} from '../utils/pdfEngine';

function toMm(val: number, unit: SizeUnit): number {
  if (unit === 'cm') return val * 10;
  if (unit === 'inch') return val * 25.4;
  return val;
}

function fromMm(mm: number, unit: SizeUnit): number {
  if (unit === 'cm') return Number((mm / 10).toFixed(2));
  if (unit === 'inch') return Number((mm / 25.4).toFixed(2));
  return Number(mm.toFixed(1));
}

function parseCopies(raw: string): number {
  const n = parseInt(raw, 10);
  if (Number.isNaN(n)) return 1;
  return Math.min(120, Math.max(1, n));
}

/**
 * Shelf-packs multiple persons (even with mixed dimensions!) onto one or more sheets cleanly.
 */
function autoArrangeMultiPerson(
  persons: PassportPerson[],
  sheetSize: PassportSheetSize,
  gapMm = 3,
  marginMm = 6
): PlacedPhotoItem[] {
  const sheet = PASSPORT_SHEET_SPECS[sheetSize];
  const items: PlacedPhotoItem[] = [];

  let sheetIndex = 0;
  let curX = marginMm;
  let curY = marginMm;
  let rowMaxH = 0;

  for (const person of persons) {
    const count = parseCopies(person.copiesInput);
    const w = Math.max(12, Math.min(sheet.widthMm - marginMm * 2, person.widthMm));
    const h = Math.max(12, Math.min(sheet.heightMm - marginMm * 2, person.heightMm));

    for (let i = 0; i < count; i++) {
      if (curX + w > sheet.widthMm - marginMm + 0.01) {
        curX = marginMm;
        curY += rowMaxH + gapMm;
        rowMaxH = 0;
      }
      if (curY + h > sheet.heightMm - marginMm + 0.01) {
        sheetIndex++;
        curX = marginMm;
        curY = marginMm;
        rowMaxH = 0;
      }

      items.push({
        id: `pp-${person.id}-${i}`,
        personId: person.id,
        sheetIndex,
        xMm: Number(curX.toFixed(2)),
        yMm: Number(curY.toFixed(2)),
        widthMm: Number(w.toFixed(2)),
        heightMm: Number(h.toFixed(2)),
      });

      curX += w + gapMm;
      if (h > rowMaxH) rowMaxH = h;
    }
  }

  return items;
}

const SHEET_SELECTION_CURSOR = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24' fill='none'%3E%3Cpath d='M12 2V8M12 16V22M2 12H8M16 12H22' stroke='%230D0F14' stroke-width='2.2' stroke-linecap='round'/%3E%3Cpath d='M12 2V8M12 16V22M2 12H8M16 12H22' stroke='%23FFFFFF' stroke-width='0.9' stroke-linecap='round'/%3E%3Crect x='9.5' y='9.5' width='5' height='5' rx='1' stroke='%232563EB' stroke-width='1.5' fill='rgba(37,99,235,0.22)'/%3E%3C/svg%3E") 12 12, crosshair`;

function rectsIntersect(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number }
): boolean {
  return (
    a.x <= b.x + b.width &&
    a.x + a.width >= b.x &&
    a.y <= b.y + b.height &&
    a.y + a.height >= b.y
  );
}

export function PassportStudioView() {
  const {
    studioMode,
    pendingPassportFiles,
    consumePendingPassportFiles,
    enqueueGlobalFiles,
  } = usePrintStore();

  const [persons, setPersons] = useState<PassportPerson[]>([]);
  const [activePersonId, setActivePersonId] = useState<string | null>(null);
  const [addingMode, setAddingMode] = useState<'add' | 'replace'>('add');

  const [isRemovingBg, setIsRemovingBg] = useState(false);
  const [bgProgress, setBgProgress] = useState<{ label: string; pct: number } | null>(null);

  const [unit, setUnit] = useState<SizeUnit>('mm');
  const [widthInput, setWidthInput] = useState<string>('35');
  const [heightInput, setHeightInput] = useState<string>('45');

  const [sheetSize, setSheetSize] = useState<PassportSheetSize>('A4');
  const [showCutGuides, setShowCutGuides] = useState<boolean>(true);
  const [borderWidthMm, setBorderWidthMm] = useState<number>(0.4);
  const [snapToGrid, setSnapToGrid] = useState<boolean>(true);

  const [pasteNotice, setPasteNotice] = useState<string | null>(null);

  const [konvaImgs, setKonvaImgs] = useState<Record<string, HTMLImageElement>>({});
  const [placedItems, setPlacedItems] = useState<PlacedPhotoItem[]>([]);
  const [copyOriginGhosts, setCopyOriginGhosts] = useState<PlacedPhotoItem[]>([]);
  const [selectedTileIds, setSelectedTileIds] = useState<string[]>([]);
  const [marqueeRect, setMarqueeRect] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const [activeSheetIdx, setActiveSheetIdx] = useState<number>(0);

  const [isExporting, setIsExporting] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const leftPanelRef = useLockWheelToElement(1024);
  const bgAbortRef = useRef<AbortController | null>(null);
  const stageRef = useRef<Konva.Stage | null>(null);
  const tileRefs = useRef<Record<string, Konva.Image | null>>({});
  const transformerRef = useRef<Konva.Transformer | null>(null);
  const marqueeStartRef = useRef<{ x: number; y: number } | null>(null);
  const dragSessionRef = useRef<{
    leadId: string;
    activeIds: string[];
    originsPx: Record<string, { x: number; y: number }>;
    isCopy: boolean;
  } | null>(null);
  const dragMovedRef = useRef<Record<string, boolean>>({});

  useEffect(() => {
    preloadBackgroundRemovalModel();
  }, []);

  const activePerson = persons.find((p) => p.id === activePersonId) ?? persons[0] ?? null;

  // Sync displayed width/height inputs whenever active person or unit changes
  useEffect(() => {
    if (!activePerson) return;
    setWidthInput(String(fromMm(activePerson.widthMm, unit)));
    setHeightInput(String(fromMm(activePerson.heightMm, unit)));
  }, [activePerson?.id, activePerson?.widthMm, activePerson?.heightMm, unit]);

  const updatePerson = useCallback((personId: string, patch: Partial<PassportPerson>) => {
    setPersons((prev) => prev.map((p) => (p.id === personId ? { ...p, ...patch } : p)));
  }, []);

  const sheetSpec = PASSPORT_SHEET_SPECS[sheetSize];
  const { containerRef: sheetContainerRef, containerWidth: sheetContainerWidth } =
    useContainerWidth(440);
  const stageW = Math.max(240, Math.min(440, sheetContainerWidth - 32));
  const pxPerMm = stageW / sheetSpec.widthMm;
  const stageH = Math.round(sheetSpec.heightMm * pxPerMm);

  const handleIngestPortraitUrl = useCallback(
    async (url: string, targetPersonId?: string) => {
      const id = targetPersonId || `person-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
      const isReplace = Boolean(targetPersonId);

      if (!isReplace) {
        setPersons((prev) => {
          const nextNum = prev.length + 1;
          const baseW = prev[0]?.widthMm ?? 35;
          const baseH = prev[0]?.heightMm ?? 45;
          const baseMode = prev[0]?.sizeMode ?? 'fixed';
          const newPerson: PassportPerson = {
            id,
            label: `Person ${nextNum}`,
            originalUrl: url,
            cutoutUrl: null,
            useCutout: true,
            bgEngine: null,
            bgColor: '#FFFFFF',
            copiesInput: prev.length === 0 ? '8' : '4',
            sizeMode: baseMode,
            widthMm: baseW,
            heightMm: baseH,
            zoom: 1.04,
            offsetY: 0,
            brightness: 1.0,
            density: 1.0,
            autoColor: false,
            rotationDeg: 0,
            composedTileUrl: null,
          };
          return [...prev, newPerson];
        });
        setActivePersonId(id);
      } else {
        updatePerson(id, {
          originalUrl: url,
          cutoutUrl: null,
          useCutout: true,
          composedTileUrl: null,
        });
      }

      bgAbortRef.current?.abort();
      const controller = new AbortController();
      bgAbortRef.current = controller;

      setIsRemovingBg(true);
      setBgProgress({ label: 'Starting AI background worker (@imgly)...', pct: 8 });
      try {
        const res = await removePortraitBackground(
          url,
          (label, pct) => {
            setBgProgress({ label, pct });
          },
          controller.signal
        );
        updatePerson(id, {
          cutoutUrl: res.transparentPngUrl,
          bgEngine: res.engine,
        });
      } finally {
        if (bgAbortRef.current === controller) bgAbortRef.current = null;
        setIsRemovingBg(false);
        setBgProgress(null);
      }
    },
    [updatePerson]
  );

  const handleFilePick = useCallback(
    async (file: File, mode: 'add' | 'replace' = 'add') => {
      if (!file.type.startsWith('image/')) return;
      const url = await fileToDataUrl(file);
      await handleIngestPortraitUrl(
        url,
        mode === 'replace' && activePerson ? activePerson.id : undefined
      );
    },
    [activePerson, handleIngestPortraitUrl]
  );

  // Consume photos routed globally from App.tsx (photo drops & Ctrl+V from anywhere on the site)
  useEffect(() => {
    if (pendingPassportFiles.length === 0) return;
    const queued = consumePendingPassportFiles();
    if (queued.length > 0) {
      void (async () => {
        for (const f of queued) {
          await handleFilePick(f, 'add');
        }
      })();
    }
  }, [pendingPassportFiles, consumePendingPassportFiles, handleFilePick]);

  const handlePasteButtonClick = async (mode: 'add' | 'replace' = 'add') => {
    const res = await readFilesFromNavigatorClipboard();
    if (res.files.length > 0) {
      const hasDocs = res.files.some(
        (f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name)
      );
      if (hasDocs) {
        enqueueGlobalFiles(res.files);
        return;
      }
      for (let i = 0; i < res.files.length; i++) {
        await handleFilePick(res.files[i], i === 0 ? mode : 'add');
      }
      setPasteNotice(`Pasted ${res.files.length} portrait(s) from clipboard`);
      setTimeout(() => setPasteNotice(null), 2500);
      return;
    }

    const msg =
      res.reason === 'denied'
        ? 'Clipboard permission denied by browser — press Ctrl+V (or Cmd+V) directly to paste'
        : res.reason === 'empty'
          ? 'No image in system clipboard. If you copied a file in Explorer, press Ctrl+V directly!'
          : 'Press Ctrl+V (or Cmd+V) directly to paste a copied portrait photo';
    setPasteNotice(msg);
    setTimeout(() => setPasteNotice(null), 3500);
  };

  const handleLoadSample = async (asNewPerson = false) => {
    const variant = asNewPerson ? persons.length : 0;
    const demoUrl = await generateDemoPortraitDataUrl(variant);
    await handleIngestPortraitUrl(demoUrl);
  };

  // Re-compose 300 DPI portrait tiles for any person whose visual/dimension settings change
  const personRenderKey = persons
    .map(
      (p) =>
        `${p.id}|${p.useCutout ? p.cutoutUrl?.length ?? 0 : 0}|${p.originalUrl.length}|${
          p.bgColor
        }|${p.widthMm}|${p.heightMm}|${p.zoom}|${p.offsetY}|${p.brightness}|${p.density}|${
          p.autoColor
        }|${p.rotationDeg ?? 0}`
    )
    .join(';;');

  useEffect(() => {
    if (persons.length === 0) return;
    let cancelled = false;

    void (async () => {
      for (const p of persons) {
        const fg = p.useCutout && p.cutoutUrl ? p.cutoutUrl : p.originalUrl;
        if (!fg) continue;
        const tileUrl = await composePassportPhoto({
          foregroundUrl: fg,
          bgColor: p.bgColor,
          widthMm: p.widthMm,
          heightMm: p.heightMm,
          zoom: p.zoom,
          offsetX: 0,
          offsetY: p.offsetY,
          brightness: p.brightness,
          density: p.density,
          autoColor: p.autoColor,
          rotationDeg: p.rotationDeg ?? 0,
        });
        if (cancelled) return;
        const img = await loadHtmlImage(tileUrl);
        if (cancelled) return;
        setKonvaImgs((prev) => ({
          ...prev,
          [p.id]: img,
          [`${p.id}:0`]: img,
        }));
        setPersons((prev) =>
          prev.map((x) => (x.id === p.id ? { ...x, composedTileUrl: tileUrl } : x))
        );
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [personRenderKey]);

  // Cache rotated tile previews cleanly whenever tiles are rotated 90/180/270 degrees on the sheet
  const rotatedTileKeys = Array.from(
    new Set(
      placedItems
        .filter((it) => (it.rotationDeg ?? 0) !== 0)
        .map((it) => `${it.personId}:${it.rotationDeg ?? 0}`)
    )
  ).join('|');

  useEffect(() => {
    if (!rotatedTileKeys) return;
    let cancelled = false;
    void (async () => {
      for (const entry of rotatedTileKeys.split('|')) {
        const [personId, degStr] = entry.split(':');
        const deg = parseInt(degStr, 10);
        const owner = persons.find((p) => p.id === personId);
        if (!owner?.composedTileUrl || !deg) continue;
        const rotatedUrl = await rotateImageDataUrl(owner.composedTileUrl, deg);
        if (cancelled) return;
        const img = await loadHtmlImage(rotatedUrl);
        if (cancelled) return;
        setKonvaImgs((prev) => ({ ...prev, [entry]: img }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [rotatedTileKeys, persons]);

  // Re-pack sheet grid whenever people list, copy counts, fixed dimensions, or sheet size change
  const layoutTriggerKey = persons
    .map((p) => `${p.id}:${p.copiesInput}:${p.widthMm}x${p.heightMm}:${p.sizeMode}`)
    .join('|');

  const resetGridLayout = useCallback(() => {
    const items = autoArrangeMultiPerson(persons, sheetSize);
    setPlacedItems(items);
    setSelectedTileIds([]);
    setActiveSheetIdx((prev) =>
      Math.min(prev, Math.max(0, items.reduce((m, it) => Math.max(m, it.sheetIndex), 0)))
    );
  }, [persons, sheetSize]);

  useEffect(() => {
    resetGridLayout();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutTriggerKey, sheetSize]);

  const totalSheets = useMemo(
    () => Math.max(1, placedItems.reduce((m, it) => Math.max(m, it.sheetIndex + 1), 1)),
    [placedItems]
  );

  const currentSheetItems = useMemo(
    () => placedItems.filter((it) => it.sheetIndex === activeSheetIdx),
    [placedItems, activeSheetIdx]
  );

  // Sync custom selection cursor onto Konva stage container & complete marquee on window mouseup
  useEffect(() => {
    const container = stageRef.current?.container();
    if (container) {
      container.style.cursor = SHEET_SELECTION_CURSOR;
    }
  }, [stageW, stageH, activeSheetIdx]);

  useEffect(() => {
    const finishMarquee = () => {
      if (!marqueeStartRef.current) return;
      marqueeStartRef.current = null;
      setMarqueeRect(null);
    };
    window.addEventListener('mouseup', finishMarquee);
    window.addEventListener('touchend', finishMarquee);
    return () => {
      window.removeEventListener('mouseup', finishMarquee);
      window.removeEventListener('touchend', finishMarquee);
    };
  }, []);

  // Arrow keys nudge selected photo(s) on the sheet (Shift = 5mm, Alt = 0.25mm, default = 1mm)
  useEffect(() => {
    if (studioMode !== 'passport' || selectedTileIds.length === 0) return;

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
      const selectedSet = new Set(selectedTileIds);
      setPlacedItems((prev) => {
        let minDx = -Infinity;
        let maxDx = Infinity;
        let minDy = -Infinity;
        let maxDy = Infinity;
        for (const it of prev) {
          if (!selectedSet.has(it.id) || it.sheetIndex !== activeSheetIdx) continue;
          minDx = Math.max(minDx, -it.xMm);
          maxDx = Math.min(maxDx, sheetSpec.widthMm - it.widthMm - it.xMm);
          minDy = Math.max(minDy, -it.yMm);
          maxDy = Math.min(maxDy, sheetSpec.heightMm - it.heightMm - it.yMm);
        }
        const clampedDx = Math.max(minDx, Math.min(maxDx, dxMm));
        const clampedDy = Math.max(minDy, Math.min(maxDy, dyMm));

        return prev.map((it) =>
          selectedSet.has(it.id) && it.sheetIndex === activeSheetIdx
            ? {
                ...it,
                xMm: Number((it.xMm + clampedDx).toFixed(2)),
                yMm: Number((it.yMm + clampedDy).toFixed(2)),
              }
            : it
        );
      });
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [studioMode, selectedTileIds, activeSheetIdx, sheetSpec.widthMm, sheetSpec.heightMm]);

  // Attach Konva Transformer to selected Free-Resize photo tiles
  const selectedFreeIds = useMemo(
    () =>
      selectedTileIds.filter((id) => {
        const item = currentSheetItems.find((it) => it.id === id);
        if (!item) return false;
        const owner = persons.find((p) => p.id === item.personId);
        return owner?.sizeMode === 'free' && Boolean(konvaImgs[item.personId]);
      }),
    [selectedTileIds, currentSheetItems, persons, konvaImgs]
  );

  useEffect(() => {
    const tr = transformerRef.current;
    if (!tr) return;
    const nodes = selectedFreeIds
      .map((id) => tileRefs.current[id])
      .filter((n): n is Konva.Image => Boolean(n));
    tr.nodes(nodes);
    tr.getLayer()?.batchDraw();
  }, [selectedFreeIds, currentSheetItems, pxPerMm]);

  const handleMultiDragEnd = (
    activeIds: string[],
    originsPx: Record<string, { x: number; y: number }>,
    dxMm: number,
    dyMm: number,
    isCopy = false
  ) => {
    // Clamp mm delta across all dragged tiles together so none overflow sheet
    let minDx = -Infinity;
    let maxDx = Infinity;
    let minDy = -Infinity;
    let maxDy = Infinity;

    for (const id of activeIds) {
      const it = placedItems.find((x) => x.id === id);
      const orig = originsPx[id];
      if (!it || !orig) continue;
      const origXMm = orig.x / pxPerMm;
      const origYMm = orig.y / pxPerMm;
      minDx = Math.max(minDx, -origXMm);
      maxDx = Math.min(maxDx, sheetSpec.widthMm - it.widthMm - origXMm);
      minDy = Math.max(minDy, -origYMm);
      maxDy = Math.min(maxDy, sheetSpec.heightMm - it.heightMm - origYMm);
    }

    const clampedDx = Math.max(minDx, Math.min(maxDx, dxMm));
    const clampedDy = Math.max(minDy, Math.min(maxDy, dyMm));

    if (isCopy) {
      // Snap original tiles back to their exact origin pixels cleanly
      for (const id of activeIds) {
        const node = tileRefs.current[id];
        const orig = originsPx[id];
        if (node && orig) node.position(orig);
      }
      if (Math.abs(clampedDx) < 0.25 && Math.abs(clampedDy) < 0.25) return;

      const stamp = Date.now();
      let seq = 0;
      const clones: PlacedPhotoItem[] = [];
      for (const id of activeIds) {
        const src = placedItems.find((x) => x.id === id);
        const orig = originsPx[id];
        if (!src || !orig) continue;
        const nextX = orig.x / pxPerMm + clampedDx;
        const nextY = orig.y / pxPerMm + clampedDy;
        clones.push({
          ...src,
          id: `pp-copy-${stamp}-${++seq}`,
          xMm: Number(Math.max(0, Math.min(sheetSpec.widthMm - src.widthMm, nextX)).toFixed(2)),
          yMm: Number(Math.max(0, Math.min(sheetSpec.heightMm - src.heightMm, nextY)).toFixed(2)),
        });
      }
      if (clones.length > 0) {
        setPlacedItems((prev) => [...prev, ...clones]);
        setSelectedTileIds(clones.map((c) => c.id));
      }
      return;
    }

    const activeSet = new Set(activeIds);
    setPlacedItems((prev) =>
      prev.map((it) => {
        if (!activeSet.has(it.id)) return it;
        const orig = originsPx[it.id];
        if (!orig) return it;
        const nextX = orig.x / pxPerMm + clampedDx;
        const nextY = orig.y / pxPerMm + clampedDy;
        return {
          ...it,
          xMm: Number(Math.max(0, Math.min(sheetSpec.widthMm - it.widthMm, nextX)).toFixed(2)),
          yMm: Number(Math.max(0, Math.min(sheetSpec.heightMm - it.heightMm, nextY)).toFixed(2)),
        };
      })
    );
  };

  const handleTransformerEnd = () => {
    const tr = transformerRef.current;
    if (!tr) return;
    const nodes = tr.nodes();
    const updates: Record<string, { xMm: number; yMm: number; widthMm: number; heightMm: number }> =
      {};

    for (const node of nodes) {
      const id = node.id();
      if (!id) continue;
      const sx = node.scaleX();
      const sy = node.scaleY();
      node.scaleX(1);
      node.scaleY(1);
      const nextW = Math.max(12, (node.width() * sx) / pxPerMm);
      const nextH = Math.max(12, (node.height() * sy) / pxPerMm);
      const nextX = Math.max(0, Math.min(sheetSpec.widthMm - 12, node.x() / pxPerMm));
      const nextY = Math.max(0, Math.min(sheetSpec.heightMm - 12, node.y() / pxPerMm));
      updates[id] = {
        xMm: Number(nextX.toFixed(2)),
        yMm: Number(nextY.toFixed(2)),
        widthMm: Number(Math.min(sheetSpec.widthMm - nextX, nextW).toFixed(2)),
        heightMm: Number(Math.min(sheetSpec.heightMm - nextY, nextH).toFixed(2)),
      };
    }

    const updatedIds = Object.keys(updates);
    if (updatedIds.length === 0) return;

    setPlacedItems((prev) =>
      prev.map((it) => (updates[it.id] ? { ...it, ...updates[it.id] } : it))
    );

    if (updatedIds.length === 1) {
      const only = updates[updatedIds[0]];
      setWidthInput(String(fromMm(only.widthMm, unit)));
      setHeightInput(String(fromMm(only.heightMm, unit)));
    }
  };

  const handleRotateSelectedTiles = (deltaDeg: 90 | -90) => {
    if (selectedTileIds.length === 0) return;
    const selectedSet = new Set(selectedTileIds);
    setPlacedItems((prev) =>
      prev.map((it) => {
        if (!selectedSet.has(it.id)) return it;
        const nextRot = (((it.rotationDeg ?? 0) + deltaDeg) % 360 + 360) % 360;
        const cx = it.xMm + it.widthMm / 2;
        const cy = it.yMm + it.heightMm / 2;
        const nextW = it.heightMm;
        const nextH = it.widthMm;
        return {
          ...it,
          rotationDeg: nextRot,
          widthMm: nextW,
          heightMm: nextH,
          xMm: Number(Math.max(0, Math.min(sheetSpec.widthMm - nextW, cx - nextW / 2)).toFixed(2)),
          yMm: Number(Math.max(0, Math.min(sheetSpec.heightMm - nextH, cy - nextH / 2)).toFixed(2)),
        };
      })
    );
  };

  const handleApplySelectedFreeSizeToPerson = () => {
    if (selectedTileIds.length === 0 || !activePerson) return;
    const tile = placedItems.find((it) => it.id === selectedTileIds[0]);
    if (!tile) return;
    updatePerson(activePerson.id, {
      widthMm: tile.widthMm,
      heightMm: tile.heightMm,
    });
  };

  const handleRemovePerson = (personId: string) => {
    if (persons.length <= 1) {
      setPersons([]);
      setActivePersonId(null);
      return;
    }
    const next = persons.filter((p) => p.id !== personId);
    setPersons(next);
    if (activePersonId === personId) setActivePersonId(next[0].id);
  };

  const handleExport = async (action: 'print' | 'download') => {
    if (persons.length === 0 || placedItems.length === 0) return;
    setIsExporting(true);
    try {
      const photoDataUrls: Record<string, string> = {};
      for (const p of persons) {
        if (p.composedTileUrl) photoDataUrls[p.id] = p.composedTileUrl;
      }

      const pdfBytes = await buildPassportSheetPdf({
        photoDataUrls,
        sheetSize,
        placedItems,
        showCutGuides,
        addBorder: borderWidthMm > 0,
        borderWidthMm,
      });

      const totalCopies = placedItems.length;

      if (action === 'print') {
        openPdfPrintDialog(
          pdfBytes,
          persons.length > 1
            ? `Multi-Person Photos (${persons.length} people)`
            : `Passport Photos (${totalCopies} copies)`
        );
      } else {
        downloadPdfBytes(pdfBytes, `SimplePrint_Passport_${totalCopies}copies_${Date.now()}.pdf`);
      }
    } finally {
      setIsExporting(false);
    }
  };

  const selectedTile =
    selectedTileIds.length === 1
      ? placedItems.find((it) => it.id === selectedTileIds[0]) ?? null
      : null;

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-5 sm:px-6">
      {isRemovingBg && bgProgress && (
        <div
          data-testid="bg-removal-loading-screen"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0D0F14]/50 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md rounded-3xl border border-black/10 bg-white p-6 text-center shadow-2xl">
            <div className="mx-auto mb-3.5 flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
              <Loader2 className="h-7 w-7 animate-spin" />
            </div>
            <h3 className="text-base font-extrabold text-[#0D0F14]">
              Removing Portrait Background
            </h3>
            <p className="mt-1 text-xs font-medium text-slate-600">
              {bgProgress.label} ({bgProgress.pct}%)
            </p>

            <div className="mt-4 h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full bg-blue-600 transition-all duration-200"
                style={{ width: `${bgProgress.pct}%` }}
              />
            </div>

            <p className="mt-3 text-[11px] leading-relaxed text-slate-400">
              Running <span className="font-semibold text-slate-600">@imgly/background-removal</span>{' '}
              locally inside a background worker so your browser stays responsive.
            </p>

            <button
              type="button"
              onClick={() => bgAbortRef.current?.abort()}
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-black/10 bg-slate-50 px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100"
            >
              <Eraser className="h-3.5 w-3.5 text-blue-600" />
              Use Instant Fast Cutout
            </button>
          </div>
        </div>
      )}

      {pasteNotice && (
        <div className="mb-4 flex items-center gap-2 rounded-2xl border border-blue-200 bg-blue-50 px-4 py-2 text-xs font-bold text-blue-900">
          <ClipboardPaste className="h-4 w-4 text-blue-600" />
          {pasteNotice}
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
        {/* LEFT RAIL — Independently scrollable when hovered on desktop */}
        <div
          ref={leftPanelRef}
          data-testid="passport-left-panel"
          className="space-y-4 lg:sticky lg:top-20 lg:col-span-5 lg:max-h-[calc(100vh-5.5rem)] lg:overflow-y-auto lg:overscroll-contain lg:pr-1 xl:col-span-4"
        >
          {/* Multi-Person Selector & Quick Add Bar */}
          <div className="rounded-3xl border border-black/[0.08] bg-white p-4 shadow-2xs transition">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-[#0D0F14]">
                People on This Sheet ({persons.length})
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleLoadSample(persons.length > 0)}
                  className="inline-flex items-center gap-1 rounded-xl border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-[11px] font-bold text-blue-700 hover:bg-blue-100"
                >
                  <Sparkles className="h-3 w-3" />
                  {persons.length === 0 ? 'Try Sample' : '+ Sample Person'}
                </button>
                <button
                  type="button"
                  onClick={() => void handlePasteButtonClick('add')}
                  className="inline-flex items-center gap-1 rounded-xl border border-black/10 bg-slate-50 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
                >
                  <ClipboardPaste className="h-3 w-3 text-blue-600" />
                  Paste
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAddingMode('add');
                    fileInputRef.current?.click();
                  }}
                  className="inline-flex items-center gap-1 rounded-xl bg-[#0D0F14] px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-slate-800"
                >
                  {persons.length === 0 ? (
                    <Upload className="h-3.5 w-3.5" />
                  ) : (
                    <UserPlus className="h-3.5 w-3.5" />
                  )}
                  Add Person
                </button>
              </div>
            </div>

            {persons.length === 0 ? (
              <div
                data-testid="passport-dropzone-large"
                onClick={() => {
                  setAddingMode('add');
                  fileInputRef.current?.click();
                }}
                className="flex min-h-[210px] cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-300 bg-[#FAF9F6] px-6 py-8 text-center transition hover:border-blue-500 hover:bg-blue-50/40"
              >
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
                  <Upload className="h-6 w-6" />
                </div>
                <p className="text-sm font-extrabold text-[#0D0F14]">
                  Drop portrait photo(s) anywhere
                </p>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
                  Press{' '}
                  <kbd className="rounded bg-white px-1.5 py-0.5 font-bold text-[#0D0F14] ring-1 ring-black/10">
                    Ctrl+V
                  </kbd>{' '}
                  to paste or click <span className="font-bold text-[#0D0F14]">Add Person</span>
                </p>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {persons.map((p) => {
                  const isActive = p.id === activePerson?.id;
                  const count = parseCopies(p.copiesInput);
                  return (
                    <div
                      key={p.id}
                      onClick={() => setActivePersonId(p.id)}
                      className={`group flex cursor-pointer items-center gap-2 rounded-2xl border px-2.5 py-1.5 transition ${
                        isActive
                          ? 'border-[#0D0F14] bg-[#0D0F14] text-white'
                          : 'border-black/10 bg-[#FAF9F6] text-slate-800 hover:bg-slate-100'
                      }`}
                    >
                      {p.composedTileUrl ? (
                        <img
                          src={p.composedTileUrl}
                          alt={p.label}
                          className="h-7 w-5 rounded object-cover"
                        />
                      ) : (
                        <div className="h-7 w-5 rounded bg-slate-200" />
                      )}
                      <span className="text-xs font-bold">
                        {p.label} ({count})
                      </span>
                      {persons.length > 1 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRemovePerson(p.id);
                          }}
                          className={`rounded p-0.5 ${
                            isActive
                              ? 'text-slate-300 hover:text-rose-400'
                              : 'text-slate-400 hover:text-rose-600'
                          }`}
                          title="Remove person"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                const files = Array.from(e.target.files || []);
                void (async () => {
                  for (let i = 0; i < files.length; i++) {
                    await handleFilePick(files[i], i === 0 ? addingMode : 'add');
                  }
                })();
                e.target.value = '';
              }}
            />
          </div>

          {!activePerson && (
            <div className="space-y-3 rounded-3xl border border-black/[0.08] bg-white p-4 shadow-2xs">
              <p className="text-[11px] font-bold text-slate-500">Paper Sheet Size</p>
              <div className="grid grid-cols-3 gap-2">
                {(['A4', '4x6', '5x7'] as PassportSheetSize[]).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setSheetSize(s)}
                    className={`rounded-xl border px-2.5 py-2 text-center text-xs font-bold transition ${
                      sheetSize === s
                        ? 'border-[#0D0F14] bg-[#0D0F14] text-white'
                        : 'border-black/[0.08] bg-slate-50 text-slate-700'
                    }`}
                  >
                    {s === 'A4' ? 'A4 Sheet' : s === '4x6' ? '4 × 6 in' : '5 × 7 in'}
                  </button>
                ))}
              </div>
            </div>
          )}

            {activePerson && (
              <>
                {/* Background Removal & Color */}
                <div className="rounded-3xl border border-black/[0.08] bg-white p-4 shadow-2xs">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      {activePerson.composedTileUrl ? (
                        <img
                          src={activePerson.composedTileUrl}
                          alt={activePerson.label}
                          className="h-16 w-12 rounded-lg border border-black/10 object-cover shadow-xs"
                        />
                      ) : (
                        <div className="flex h-16 w-12 items-center justify-center rounded-lg bg-slate-100">
                          <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
                        </div>
                      )}
                      <div>
                        <div className="flex items-center gap-1.5 text-xs font-bold text-[#0D0F14]">
                          <Eraser className="h-3.5 w-3.5 text-blue-600" />
                          <span>{activePerson.label} · Background</span>
                          {activePerson.bgEngine && !isRemovingBg && (
                            <span className="font-mono-tech rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
                              {activePerson.bgEngine === 'ai-wasm' ? 'AI Cutout' : 'Fast Cutout'}
                            </span>
                          )}
                        </div>
                        {isRemovingBg && bgProgress ? (
                          <div className="mt-1 space-y-1">
                            <p className="text-[11px] font-medium text-blue-600">
                              {bgProgress.label} ({bgProgress.pct}%)
                            </p>
                            <div className="h-1.5 w-40 overflow-hidden rounded-full bg-slate-100">
                              <div
                                className="h-full bg-blue-600 transition-all"
                                style={{ width: `${bgProgress.pct}%` }}
                              />
                            </div>
                          </div>
                        ) : (
                          <div className="mt-1.5 flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => updatePerson(activePerson.id, { useCutout: true })}
                              className={`rounded-lg px-2.5 py-1 text-[11px] font-bold ${
                                activePerson.useCutout
                                  ? 'bg-[#0D0F14] text-white'
                                  : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              BG Removed
                            </button>
                            <button
                              type="button"
                              onClick={() => updatePerson(activePerson.id, { useCutout: false })}
                              className={`rounded-lg px-2.5 py-1 text-[11px] font-bold ${
                                !activePerson.useCutout
                                  ? 'bg-[#0D0F14] text-white'
                                  : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              Original BG
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setAddingMode('replace');
                        fileInputRef.current?.click();
                      }}
                      className="rounded-xl border border-black/10 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50"
                    >
                      Replace
                    </button>
                  </div>

                  <div className="mt-4 border-t border-black/[0.06] pt-3">
                    <p className="mb-2 text-[11px] font-bold text-slate-500">
                      Background Color
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      {BG_COLOR_PRESETS.map((c) => (
                        <button
                          key={c.hex}
                          type="button"
                          title={c.name}
                          onClick={() =>
                            updatePerson(activePerson.id, { bgColor: c.hex, useCutout: true })
                          }
                          style={{ backgroundColor: c.hex }}
                          className={`h-8 w-8 rounded-full border-2 transition ${
                            activePerson.bgColor.toLowerCase() === c.hex.toLowerCase()
                              ? 'scale-110 border-blue-600 ring-2 ring-blue-200'
                              : 'border-slate-300 hover:scale-105'
                          }`}
                        />
                      ))}
                      <label className="flex cursor-pointer items-center gap-1.5 rounded-full border border-black/10 bg-slate-50 px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-100">
                        <input
                          type="color"
                          value={activePerson.bgColor}
                          onChange={(e) =>
                            updatePerson(activePerson.id, {
                              bgColor: e.target.value,
                              useCutout: true,
                            })
                          }
                          className="h-4 w-4 cursor-pointer border-0 bg-transparent p-0"
                        />
                        Custom
                      </label>
                    </div>
                  </div>
                </div>

                {/* Clean Copies + Width/Height/Free + Unit Dropdown */}
                <div className="space-y-4 rounded-3xl border border-black/[0.08] bg-white p-4 shadow-2xs">
                  {/* How many copies */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="passport-copy-count"
                      className="text-xs font-extrabold text-[#0D0F14]"
                    >
                      How many copies ({activePerson.label})
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          updatePerson(activePerson.id, {
                            copiesInput: String(Math.max(1, parseCopies(activePerson.copiesInput) - 1)),
                          })
                        }
                        className="flex h-9 w-9 items-center justify-center rounded-xl border border-black/10 bg-slate-50 text-base font-bold text-slate-700 hover:bg-slate-100"
                      >
                        −
                      </button>
                      <input
                        id="passport-copy-count"
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        aria-label="How many copies"
                        value={activePerson.copiesInput}
                        onFocus={(e) => e.currentTarget.select()}
                        onChange={(e) => {
                          const digits = e.target.value.replace(/\D/g, '');
                          if (digits === '') {
                            updatePerson(activePerson.id, { copiesInput: '' });
                            return;
                          }
                          const num = Math.min(120, parseInt(digits, 10));
                          updatePerson(activePerson.id, { copiesInput: String(num) });
                        }}
                        onBlur={() =>
                          updatePerson(activePerson.id, {
                            copiesInput: String(parseCopies(activePerson.copiesInput)),
                          })
                        }
                        className="font-mono-tech h-9 w-20 rounded-xl border border-blue-600/40 bg-blue-50/40 text-center text-sm font-extrabold text-[#0D0F14] outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          updatePerson(activePerson.id, {
                            copiesInput: String(Math.min(120, parseCopies(activePerson.copiesInput) + 1)),
                          })
                        }
                        className="flex h-9 w-9 items-center justify-center rounded-xl border border-black/10 bg-slate-50 text-base font-bold text-slate-700 hover:bg-slate-100"
                      >
                        +
                      </button>
                    </div>
                  </div>

                  {/* Photo Size: Width, Height or Free + Unit Dropdown */}
                  <div className="space-y-2.5 border-t border-black/[0.06] pt-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-extrabold text-[#0D0F14]">Photo Size</span>
                      <div className="flex items-center gap-2">
                        <select
                          aria-label="Size unit"
                          value={unit}
                          onChange={(e) => setUnit(e.target.value as SizeUnit)}
                          className="rounded-xl border border-black/10 bg-slate-50 px-2.5 py-1.5 text-xs font-bold text-[#0D0F14] outline-none focus:border-blue-600"
                        >
                          <option value="mm">mm</option>
                          <option value="cm">cm</option>
                          <option value="inch">inch</option>
                        </select>
                      </div>
                    </div>

                    {/* Fixed Width/Height vs Free Resize */}
                    <div className="grid grid-cols-2 gap-1 rounded-xl bg-[#F4F3EF] p-1">
                      {(
                        [
                          { id: 'fixed', label: 'Width × Height' },
                          { id: 'free', label: 'Free (Drag Resize)' },
                        ] as Array<{ id: PhotoSizeMode; label: string }>
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => updatePerson(activePerson.id, { sizeMode: m.id })}
                          className={`rounded-lg py-1.5 text-xs font-bold transition ${
                            activePerson.sizeMode === m.id
                              ? 'bg-white text-[#0D0F14] shadow-2xs'
                              : 'text-slate-600 hover:text-[#0D0F14]'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>

                    {activePerson.sizeMode === 'fixed' ? (
                      <div className="grid grid-cols-2 gap-2.5">
                        <label className="text-[11px] font-semibold text-slate-600">
                          Width ({unit})
                          <input
                            type="text"
                            inputMode="decimal"
                            aria-label={`Photo width in ${unit}`}
                            value={widthInput}
                            onFocus={(e) => e.currentTarget.select()}
                            onChange={(e) => {
                              const raw = e.target.value.replace(/[^0-9.]/g, '');
                              setWidthInput(raw);
                              const num = parseFloat(raw);
                              if (!Number.isNaN(num) && num > 0) {
                                const mm = Math.max(12, Math.min(180, toMm(num, unit)));
                                updatePerson(activePerson.id, { widthMm: mm });
                              }
                            }}
                            onBlur={() =>
                              setWidthInput(String(fromMm(activePerson.widthMm, unit)))
                            }
                            className="font-mono-tech mt-1 w-full rounded-xl border border-black/10 bg-slate-50 px-3 py-2 text-xs font-bold text-[#0D0F14] outline-none focus:border-blue-600 focus:bg-white"
                          />
                        </label>
                        <label className="text-[11px] font-semibold text-slate-600">
                          Height ({unit})
                          <input
                            type="text"
                            inputMode="decimal"
                            aria-label={`Photo height in ${unit}`}
                            value={heightInput}
                            onFocus={(e) => e.currentTarget.select()}
                            onChange={(e) => {
                              const raw = e.target.value.replace(/[^0-9.]/g, '');
                              setHeightInput(raw);
                              const num = parseFloat(raw);
                              if (!Number.isNaN(num) && num > 0) {
                                const mm = Math.max(12, Math.min(220, toMm(num, unit)));
                                updatePerson(activePerson.id, { heightMm: mm });
                              }
                            }}
                            onBlur={() =>
                              setHeightInput(String(fromMm(activePerson.heightMm, unit)))
                            }
                            className="font-mono-tech mt-1 w-full rounded-xl border border-black/10 bg-slate-50 px-3 py-2 text-xs font-bold text-[#0D0F14] outline-none focus:border-blue-600 focus:bg-white"
                          />
                        </label>
                      </div>
                    ) : (
                      <div className="rounded-xl border border-blue-200 bg-blue-50/70 px-3 py-2.5 text-[11px] text-blue-950">
                        <p className="font-bold">
                          Free Resize Active · Current: {widthInput} × {heightInput} {unit}
                        </p>
                        <p className="mt-0.5 text-blue-800/80">
                          Tap any photo on the sheet and drag its corner handles to adjust height
                          &amp; width automatically.
                        </p>
                        {selectedTile && selectedTile.personId === activePerson.id && (
                          <button
                            type="button"
                            onClick={handleApplySelectedFreeSizeToPerson}
                            className="mt-2 rounded-lg bg-blue-600 px-2.5 py-1 text-[10px] font-bold text-white hover:bg-blue-700"
                          >
                            Apply Selected Size to All {activePerson.label} Copies
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Paper Sheet Size */}
                  <div className="border-t border-black/[0.06] pt-3">
                    <p className="mb-1.5 text-[11px] font-bold text-slate-500">Paper Sheet Size</p>
                    <div className="grid grid-cols-3 gap-2">
                      {(['A4', '4x6', '5x7'] as PassportSheetSize[]).map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => setSheetSize(s)}
                          className={`rounded-xl border px-2.5 py-2 text-center text-xs font-bold transition ${
                            sheetSize === s
                              ? 'border-[#0D0F14] bg-[#0D0F14] text-white'
                              : 'border-black/[0.08] bg-slate-50 text-slate-700'
                          }`}
                        >
                          {s === 'A4' ? 'A4 Sheet' : s === '4x6' ? '4 × 6 in' : '5 × 7 in'}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Auto Color Correction, Brightness, Density, Zoom, Border */}
                  <div className="space-y-3 border-t border-black/[0.06] pt-3 text-[11px] font-semibold text-slate-600">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          updatePerson(activePerson.id, { autoColor: !activePerson.autoColor })
                        }
                        className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
                          activePerson.autoColor
                            ? 'border-blue-600 bg-blue-600 text-white'
                            : 'border-black/10 bg-slate-50 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        <Wand2 className="h-3.5 w-3.5" />
                        Auto Color Correction: {activePerson.autoColor ? 'ON' : 'OFF'}
                      </button>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          aria-label="Rotate portrait left"
                          title="Rotate Portrait 90° Left"
                          onClick={() =>
                            updatePerson(activePerson.id, {
                              rotationDeg:
                                (((activePerson.rotationDeg ?? 0) - 90) % 360 + 360) % 360,
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-xl border border-black/10 bg-slate-50 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          90°
                        </button>
                        <button
                          type="button"
                          aria-label="Rotate portrait right"
                          title="Rotate Portrait 90° Right"
                          onClick={() =>
                            updatePerson(activePerson.id, {
                              rotationDeg: ((activePerson.rotationDeg ?? 0) + 90) % 360,
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-xl border border-black/10 bg-slate-50 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
                        >
                          <RotateCw className="h-3.5 w-3.5" />
                          90°
                        </button>
                        {(activePerson.brightness !== 1 ||
                          activePerson.density !== 1 ||
                          activePerson.autoColor ||
                          (activePerson.rotationDeg ?? 0) !== 0) && (
                          <button
                            type="button"
                            onClick={() =>
                              updatePerson(activePerson.id, {
                                brightness: 1,
                                density: 1,
                                autoColor: false,
                                rotationDeg: 0,
                              })
                            }
                            className="text-[11px] font-bold text-slate-500 hover:text-[#0D0F14]"
                          >
                            Reset
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="block rounded-2xl bg-[#FAF9F6] px-3 py-2.5">
                        <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-slate-600">
                          <span>Zoom</span>
                          <span className="font-mono-tech font-bold text-[#0D0F14]">
                            {activePerson.zoom.toFixed(2)}×
                          </span>
                        </div>
                        <StudioSlider
                          min={0.85}
                          max={1.8}
                          step={0.02}
                          value={activePerson.zoom}
                          onChange={(e) =>
                            updatePerson(activePerson.id, { zoom: parseFloat(e.target.value) })
                          }
                        />
                      </label>
                      <label className="block rounded-2xl bg-[#FAF9F6] px-3 py-2.5">
                        <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-slate-600">
                          <span>Vertical</span>
                          <span className="font-mono-tech font-bold text-[#0D0F14]">
                            {Math.round(activePerson.offsetY * 100)}%
                          </span>
                        </div>
                        <StudioSlider
                          min={-0.25}
                          max={0.25}
                          step={0.01}
                          value={activePerson.offsetY}
                          onChange={(e) =>
                            updatePerson(activePerson.id, { offsetY: parseFloat(e.target.value) })
                          }
                        />
                      </label>
                      <label className="block rounded-2xl bg-[#FAF9F6] px-3 py-2.5">
                        <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-slate-600">
                          <span>Brightness</span>
                          <span className="font-mono-tech font-bold text-[#0D0F14]">
                            {Math.round(activePerson.brightness * 100)}%
                          </span>
                        </div>
                        <StudioSlider
                          aria-label="Portrait brightness"
                          min={0.65}
                          max={1.4}
                          step={0.02}
                          value={activePerson.brightness}
                          onChange={(e) =>
                            updatePerson(activePerson.id, {
                              brightness: parseFloat(e.target.value),
                            })
                          }
                        />
                      </label>
                      <label className="block rounded-2xl bg-[#FAF9F6] px-3 py-2.5">
                        <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-slate-600">
                          <span>Density</span>
                          <span className="font-mono-tech font-bold text-[#0D0F14]">
                            {Math.round(activePerson.density * 100)}%
                          </span>
                        </div>
                        <StudioSlider
                          aria-label="Portrait density"
                          min={0.7}
                          max={1.55}
                          step={0.02}
                          value={activePerson.density}
                          onChange={(e) =>
                            updatePerson(activePerson.id, { density: parseFloat(e.target.value) })
                          }
                        />
                      </label>
                      <label className="block rounded-2xl bg-[#FAF9F6] px-3 py-2.5 sm:col-span-2">
                        <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-slate-600">
                          <span>Border Width</span>
                          <span className="font-mono-tech font-bold text-[#0D0F14]">
                            {borderWidthMm === 0 ? 'Off' : `${borderWidthMm.toFixed(1)} mm`}
                          </span>
                        </div>
                        <StudioSlider
                          aria-label="Border width in mm"
                          min={0}
                          max={2}
                          step={0.1}
                          value={borderWidthMm}
                          onChange={(e) => setBorderWidthMm(parseFloat(e.target.value))}
                        />
                      </label>
                    </div>
                  </div>
                </div>
              </>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={isExporting || placedItems.length === 0}
                onClick={() => void handleExport('print')}
                className="inline-flex items-center justify-center gap-2 rounded-2xl bg-blue-600 px-4 py-3 text-xs font-bold text-white shadow-sm hover:bg-blue-700 disabled:opacity-50"
              >
                {isExporting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Printer className="h-4 w-4" />
                )}
                Print Sheet ({totalSheets})
              </button>
              <button
                type="button"
                disabled={isExporting || placedItems.length === 0}
                onClick={() => void handleExport('download')}
                className="inline-flex items-center justify-center gap-2 rounded-2xl bg-[#0D0F14] px-4 py-3 text-xs font-bold text-white shadow-sm hover:bg-slate-800 disabled:opacity-50"
              >
                <Download className="h-4 w-4" />
                Download 300 DPI PDF
              </button>
            </div>
          </div>

          {/* RIGHT WORKSPACE: Interactive Paper Sheet */}
          <div className="flex flex-col overflow-hidden rounded-3xl border border-black/[0.08] bg-white shadow-2xs lg:col-span-7 xl:col-span-8">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.07] px-4 py-3">
              <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-[#0D0F14]">
                <MousePointer2 className="h-4 w-4 text-blue-600" />
                <span>
                  {activePerson?.sizeMode === 'free'
                    ? 'Drag box to select · Click a photo to move or resize'
                    : 'Drag box on sheet to select touching photos · Click any photo to move it'}
                </span>
                {selectedTileIds.length > 0 && (
                  <>
                    <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-0.5 text-[11px] font-bold text-blue-700 ring-1 ring-blue-200">
                      {selectedTileIds.length} selected
                      <button
                        type="button"
                        aria-label="Clear selection"
                        onClick={() => setSelectedTileIds([])}
                        className="ml-0.5 rounded-full p-0.5 hover:bg-blue-100"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                    <button
                      type="button"
                      aria-label="Rotate selected photo 90°"
                      onClick={() => handleRotateSelectedTiles(90)}
                      className="inline-flex items-center gap-1 rounded-lg border border-black/10 bg-white px-2 py-0.5 text-[11px] font-bold text-slate-700 hover:border-blue-500 hover:text-blue-700"
                    >
                      <RotateCw className="h-3 w-3" />
                      Rotate 90°
                    </button>
                    <span className="hidden text-[11px] font-medium text-slate-400 xl:inline">
                      Arrow keys nudge · Ctrl+Drag copy
                    </span>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => setSnapToGrid((v) => !v)}
                  className={`font-mono-tech rounded-xl border px-2.5 py-1 ${
                    snapToGrid
                      ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                      : 'border-black/10 bg-slate-50 text-slate-600'
                  }`}
                >
                  Snap: {snapToGrid ? '2mm' : 'Free'}
                </button>

                <button
                  type="button"
                  onClick={resetGridLayout}
                  className="inline-flex items-center gap-1 rounded-xl border border-black/10 bg-white px-2.5 py-1 text-slate-700 hover:bg-slate-50"
                >
                  <RefreshCw className="h-3 w-3" />
                  Auto-Arrange
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.06] bg-slate-50/70 px-4 py-2 text-xs">
              <div className="flex items-center gap-1.5">
                {Array.from({ length: totalSheets }, (_, sIdx) => (
                  <button
                    key={sIdx}
                    type="button"
                    onClick={() => {
                      setActiveSheetIdx(sIdx);
                      setSelectedTileIds([]);
                    }}
                    className={`font-mono-tech rounded-lg px-3 py-1 text-[11px] font-bold ${
                      activeSheetIdx === sIdx
                        ? 'bg-[#0D0F14] text-white'
                        : 'bg-white text-slate-600 ring-1 ring-black/10'
                    }`}
                  >
                    Sheet {sIdx + 1}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold text-slate-600">
                <div className="flex items-center gap-1.5">
                  <span>Border:</span>
                  {[0, 0.3, 0.8, 1.5].map((bw) => (
                    <button
                      key={bw}
                      type="button"
                      onClick={() => setBorderWidthMm(bw)}
                      className={`font-mono-tech rounded-md px-1.5 py-0.5 text-[10px] font-bold transition ${
                        Math.abs(borderWidthMm - bw) < 0.05
                          ? 'bg-[#0D0F14] text-white'
                          : 'bg-white text-slate-600 ring-1 ring-black/10 hover:bg-slate-100'
                      }`}
                    >
                      {bw === 0 ? 'Off' : `${bw}mm`}
                    </button>
                  ))}
                </div>
                <label className="flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={showCutGuides}
                    onChange={(e) => setShowCutGuides(e.target.checked)}
                    className="accent-blue-600"
                  />
                  <Scissors className="h-3 w-3" />
                  Crop Marks
                </label>
              </div>
            </div>

            <div
              ref={sheetContainerRef}
              className="studio-dot-grid flex flex-1 items-center justify-center overflow-hidden p-4 sm:p-6"
            >
              <div
                data-selection-cursor="true"
                style={{ cursor: SHEET_SELECTION_CURSOR }}
                className="studio-paper-shadow overflow-hidden rounded-xs bg-white ring-1 ring-black/10"
              >
                <Stage
                  ref={stageRef}
                  width={stageW}
                  height={stageH}
                  onMouseEnter={(e) => {
                    if (e.target === e.target.getStage()) {
                      e.target.getStage()!.container().style.cursor = SHEET_SELECTION_CURSOR;
                    }
                  }}
                  onMouseDown={(e) => {
                    if (e.target !== e.target.getStage()) return;
                    const pos = e.target.getStage()?.getPointerPosition();
                    if (!pos) return;
                    marqueeStartRef.current = { x: pos.x, y: pos.y };
                    setMarqueeRect({ x: pos.x, y: pos.y, width: 0, height: 0 });
                    setSelectedTileIds([]);
                  }}
                  onMouseMove={(e) => {
                    if (!marqueeStartRef.current) return;
                    const pos = e.target.getStage()?.getPointerPosition();
                    if (!pos) return;
                    const start = marqueeStartRef.current;
                    const clampedX = Math.max(0, Math.min(stageW, pos.x));
                    const clampedY = Math.max(0, Math.min(stageH, pos.y));
                    const nextRect = {
                      x: Math.min(start.x, clampedX),
                      y: Math.min(start.y, clampedY),
                      width: Math.abs(clampedX - start.x),
                      height: Math.abs(clampedY - start.y),
                    };
                    setMarqueeRect(nextRect);

                    if (nextRect.width >= 3 || nextRect.height >= 3) {
                      const touchedIds = currentSheetItems
                        .filter((it) =>
                          rectsIntersect(nextRect, {
                            x: it.xMm * pxPerMm,
                            y: it.yMm * pxPerMm,
                            width: it.widthMm * pxPerMm,
                            height: it.heightMm * pxPerMm,
                          })
                        )
                        .map((it) => it.id);
                      setSelectedTileIds(touchedIds);
                    }
                  }}
                  onMouseUp={() => {
                    if (marqueeStartRef.current) {
                      marqueeStartRef.current = null;
                      setMarqueeRect(null);
                    }
                  }}
                  onTouchStart={(e) => {
                    if (e.target !== e.target.getStage()) return;
                    const pos = e.target.getStage()?.getPointerPosition();
                    if (!pos) return;
                    marqueeStartRef.current = { x: pos.x, y: pos.y };
                    setMarqueeRect({ x: pos.x, y: pos.y, width: 0, height: 0 });
                    setSelectedTileIds([]);
                  }}
                  onTouchMove={(e) => {
                    if (!marqueeStartRef.current) return;
                    const pos = e.target.getStage()?.getPointerPosition();
                    if (!pos) return;
                    const start = marqueeStartRef.current;
                    const clampedX = Math.max(0, Math.min(stageW, pos.x));
                    const clampedY = Math.max(0, Math.min(stageH, pos.y));
                    const nextRect = {
                      x: Math.min(start.x, clampedX),
                      y: Math.min(start.y, clampedY),
                      width: Math.abs(clampedX - start.x),
                      height: Math.abs(clampedY - start.y),
                    };
                    setMarqueeRect(nextRect);

                    if (nextRect.width >= 3 || nextRect.height >= 3) {
                      const touchedIds = currentSheetItems
                        .filter((it) =>
                          rectsIntersect(nextRect, {
                            x: it.xMm * pxPerMm,
                            y: it.yMm * pxPerMm,
                            width: it.widthMm * pxPerMm,
                            height: it.heightMm * pxPerMm,
                          })
                        )
                        .map((it) => it.id);
                      setSelectedTileIds(touchedIds);
                    }
                  }}
                  onTouchEnd={() => {
                    if (marqueeStartRef.current) {
                      marqueeStartRef.current = null;
                      setMarqueeRect(null);
                    }
                  }}
                >
                  <Layer>
                    <Rect x={0} y={0} width={stageW} height={stageH} fill="#FFFFFF" listening={false} />

                    {Array.from(
                      { length: Math.floor(sheetSpec.widthMm / 10) },
                      (_, i) => (i + 1) * 10
                    ).map((mmX) => (
                      <Line
                        key={`gx-${mmX}`}
                        points={[mmX * pxPerMm, 0, mmX * pxPerMm, stageH]}
                        stroke="#f1f5f9"
                        strokeWidth={1}
                        listening={false}
                      />
                    ))}
                    {Array.from(
                      { length: Math.floor(sheetSpec.heightMm / 10) },
                      (_, i) => (i + 1) * 10
                    ).map((mmY) => (
                      <Line
                        key={`gy-${mmY}`}
                        points={[0, mmY * pxPerMm, stageW, mmY * pxPerMm]}
                        stroke="#f1f5f9"
                        strokeWidth={1}
                        listening={false}
                      />
                    ))}

                    {copyOriginGhosts.map((ghost) => {
                      const img =
                        konvaImgs[`${ghost.personId}:${ghost.rotationDeg ?? 0}`] ??
                        konvaImgs[ghost.personId];
                      if (!img) return null;
                      return (
                        <KonvaImage
                          key={`ghost-${ghost.id}`}
                          image={img}
                          x={ghost.xMm * pxPerMm}
                          y={ghost.yMm * pxPerMm}
                          width={ghost.widthMm * pxPerMm}
                          height={ghost.heightMm * pxPerMm}
                          stroke={borderWidthMm > 0 ? '#94a3b8' : undefined}
                          strokeWidth={
                            borderWidthMm > 0 ? Math.max(0.75, borderWidthMm * pxPerMm) : 0
                          }
                          dash={showCutGuides && borderWidthMm === 0 ? [4, 3] : undefined}
                          listening={false}
                        />
                      );
                    })}

                    {currentSheetItems.map((item) => {
                      const img =
                        konvaImgs[`${item.personId}:${item.rotationDeg ?? 0}`] ??
                        konvaImgs[item.personId];
                      if (!img) return null;
                      const isSelected = selectedTileIds.includes(item.id);
                      const xPx = item.xMm * pxPerMm;
                      const yPx = item.yMm * pxPerMm;
                      const wPx = item.widthMm * pxPerMm;
                      const hPx = item.heightMm * pxPerMm;

                      return (
                        <KonvaImage
                          key={item.id}
                          id={item.id}
                          ref={(node) => {
                            if (node) tileRefs.current[item.id] = node;
                            else delete tileRefs.current[item.id];
                          }}
                          image={img}
                          x={xPx}
                          y={yPx}
                          width={wPx}
                          height={hPx}
                          stroke={isSelected ? '#2563EB' : borderWidthMm > 0 ? '#94a3b8' : undefined}
                          strokeWidth={
                            isSelected
                              ? 2
                              : borderWidthMm > 0
                                ? Math.max(0.75, borderWidthMm * pxPerMm)
                                : 0
                          }
                          dash={
                            showCutGuides && borderWidthMm === 0 && !isSelected
                              ? [4, 3]
                              : undefined
                          }
                          draggable
                          dragBoundFunc={(pos) => {
                            const session = dragSessionRef.current;
                            if (session && session.leadId === item.id) {
                              const leadOrigin = session.originsPx[item.id];
                              if (leadOrigin) {
                                let minDx = -Infinity;
                                let maxDx = Infinity;
                                let minDy = -Infinity;
                                let maxDy = Infinity;
                                for (const id of session.activeIds) {
                                  const orig = session.originsPx[id];
                                  const it = currentSheetItems.find((x) => x.id === id);
                                  if (!orig || !it) continue;
                                  const tw = it.widthMm * pxPerMm;
                                  const th = it.heightMm * pxPerMm;
                                  minDx = Math.max(minDx, -orig.x);
                                  maxDx = Math.min(maxDx, stageW - tw - orig.x);
                                  minDy = Math.max(minDy, -orig.y);
                                  maxDy = Math.min(maxDy, stageH - th - orig.y);
                                }
                                const dx = Math.max(
                                  minDx,
                                  Math.min(maxDx, pos.x - leadOrigin.x)
                                );
                                const dy = Math.max(
                                  minDy,
                                  Math.min(maxDy, pos.y - leadOrigin.y)
                                );
                                return { x: leadOrigin.x + dx, y: leadOrigin.y + dy };
                              }
                            }
                            return {
                              x: Math.max(0, Math.min(stageW - wPx, pos.x)),
                              y: Math.max(0, Math.min(stageH - hPx, pos.y)),
                            };
                          }}
                          onMouseEnter={(e) => {
                            const c = e.target.getStage()?.container();
                            if (c) c.style.cursor = 'grab';
                          }}
                          onMouseLeave={(e) => {
                            const c = e.target.getStage()?.container();
                            if (c) c.style.cursor = SHEET_SELECTION_CURSOR;
                          }}
                          onMouseDown={(e) => {
                            e.cancelBubble = true;
                            const isCtrl = Boolean(e.evt?.ctrlKey || e.evt?.metaKey);
                            const c = e.target.getStage()?.container();
                            if (c) c.style.cursor = isCtrl ? 'copy' : 'grabbing';
                            dragMovedRef.current[item.id] = false;
                            if (!selectedTileIds.includes(item.id)) {
                              setSelectedTileIds([item.id]);
                              setActivePersonId(item.personId);
                            }
                          }}
                          onClick={(e) => {
                            e.cancelBubble = true;
                            if (dragMovedRef.current[item.id]) return;
                            setSelectedTileIds([item.id]);
                            setActivePersonId(item.personId);
                          }}
                          onTap={(e) => {
                            e.cancelBubble = true;
                            setSelectedTileIds([item.id]);
                            setActivePersonId(item.personId);
                          }}
                          onDragStart={(e) => {
                            e.cancelBubble = true;
                            dragMovedRef.current[item.id] = true;
                            const isCopy = Boolean(e.evt?.ctrlKey || e.evt?.metaKey);
                            const activeIds =
                              selectedTileIds.includes(item.id) && selectedTileIds.length > 1
                                ? selectedTileIds
                                : [item.id];
                            if (!selectedTileIds.includes(item.id)) {
                              setSelectedTileIds([item.id]);
                              setActivePersonId(item.personId);
                            }
                            const originsPx: Record<string, { x: number; y: number }> = {};
                            for (const id of activeIds) {
                              const node = tileRefs.current[id];
                              const it = currentSheetItems.find((x) => x.id === id);
                              if (node) {
                                originsPx[id] = { x: node.x(), y: node.y() };
                              } else if (it) {
                                originsPx[id] = { x: it.xMm * pxPerMm, y: it.yMm * pxPerMm };
                              }
                            }
                            if (isCopy) {
                              const c = e.target.getStage()?.container();
                              if (c) c.style.cursor = 'copy';
                              setCopyOriginGhosts(
                                currentSheetItems.filter((x) => activeIds.includes(x.id))
                              );
                            }
                            dragSessionRef.current = {
                              leadId: item.id,
                              activeIds,
                              originsPx,
                              isCopy,
                            };
                          }}
                          onDragMove={(e) => {
                            const session = dragSessionRef.current;
                            if (!session || session.leadId !== item.id) return;
                            const heldCopy = Boolean(e.evt?.ctrlKey || e.evt?.metaKey);
                            if (heldCopy && !session.isCopy) {
                              session.isCopy = true;
                              const c = e.target.getStage()?.container();
                              if (c) c.style.cursor = 'copy';
                              setCopyOriginGhosts(
                                currentSheetItems.filter((x) => session.activeIds.includes(x.id))
                              );
                            }
                            const leadOrigin = session.originsPx[item.id];
                            if (!leadOrigin) return;
                            const dx = e.target.x() - leadOrigin.x;
                            const dy = e.target.y() - leadOrigin.y;
                            for (const id of session.activeIds) {
                              if (id === item.id) continue;
                              const node = tileRefs.current[id];
                              const orig = session.originsPx[id];
                              if (node && orig) {
                                node.position({ x: orig.x + dx, y: orig.y + dy });
                              }
                            }
                            transformerRef.current?.forceUpdate();
                          }}
                          onDragEnd={(e) => {
                            const c = e.target.getStage()?.container();
                            if (c) c.style.cursor = 'grab';
                            const session = dragSessionRef.current;
                            dragSessionRef.current = null;
                            setCopyOriginGhosts([]);
                            if (!session || session.leadId !== item.id) return;
                            const leadOrigin = session.originsPx[item.id];
                            if (!leadOrigin) return;
                            let dxMm = (e.target.x() - leadOrigin.x) / pxPerMm;
                            let dyMm = (e.target.y() - leadOrigin.y) / pxPerMm;
                            if (snapToGrid) {
                              dxMm = Math.round(dxMm / 2) * 2;
                              dyMm = Math.round(dyMm / 2) * 2;
                            }
                            const isCopy =
                              session.isCopy || Boolean(e.evt?.ctrlKey || e.evt?.metaKey);
                            handleMultiDragEnd(
                              session.activeIds,
                              session.originsPx,
                              dxMm,
                              dyMm,
                              isCopy
                            );
                          }}
                        />
                      );
                    })}

                    {selectedFreeIds.length > 0 && (
                      <Transformer
                        ref={transformerRef}
                        rotateEnabled={false}
                        anchorSize={9}
                        anchorCornerRadius={3}
                        anchorFill="#ffffff"
                        anchorStroke="#2563EB"
                        borderStroke="#2563EB"
                        keepRatio={false}
                        onTransformEnd={handleTransformerEnd}
                        boundBoxFunc={(oldBox, newBox) => {
                          if (newBox.width < 18 || newBox.height < 18) return oldBox;
                          return newBox;
                        }}
                      />
                    )}

                    {marqueeRect && (
                      <Rect
                        x={marqueeRect.x}
                        y={marqueeRect.y}
                        width={marqueeRect.width}
                        height={marqueeRect.height}
                        fill="rgba(37, 99, 235, 0.12)"
                        stroke="#2563EB"
                        strokeWidth={1.5}
                        dash={[5, 3]}
                        listening={false}
                      />
                    )}
                  </Layer>
                </Stage>
              </div>
            </div>

            <div className="font-mono-tech border-t border-black/[0.07] bg-white px-4 py-2 text-center text-[11px] text-slate-500">
              {persons.length === 0 ? (
                <>Sheet {activeSheetIdx + 1} ready ({sheetSpec.label}) · Add or drop photo(s) on the left</>
              ) : (
                <>
                  Showing {currentSheetItems.length} photo(s) across {persons.length}{' '}
                  {persons.length === 1 ? 'person' : 'people'} on Sheet {activeSheetIdx + 1} (
                  {sheetSpec.label})
                  {selectedTile &&
                    ` · Selected X: ${selectedTile.xMm.toFixed(1)}mm, Y: ${selectedTile.yMm.toFixed(1)}mm`}
                </>
              )}
            </div>
          </div>
        </div>
    </div>
  );
}
