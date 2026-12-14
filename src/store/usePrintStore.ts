import { create } from 'zustand';
import { PAPER_SPECS } from '../constants/printSpecs';
import type {
  AppStudioMode,
  ColorMode,
  DocumentLayoutPreset,
  OrderMode,
  PaperSize,
  PlacedDocumentItem,
  PrintLineConfig,
  PrintSides,
  UploadedPrintFile,
} from '../types/print';

function placementKey(item: Pick<PlacedDocumentItem, 'fileId' | 'lineId' | 'pageNumber' | 'copyIndex'>) {
  return `${item.fileId}::${item.lineId}::${item.pageNumber}::${item.copyIndex}`;
}

function generatePlacedDocuments(params: {
  files: UploadedPrintFile[];
  paperSize: PaperSize;
  orderMode: OrderMode;
  uniformColor: ColorMode;
  uniformCopies: number;
  layoutPreset: DocumentLayoutPreset;
  marginMm: number;
  existingItems?: PlacedDocumentItem[];
  preserveCustomPositions?: boolean;
}): PlacedDocumentItem[] {
  const {
    files,
    paperSize,
    orderMode,
    uniformColor,
    uniformCopies,
    layoutPreset,
    marginMm,
    existingItems = [],
    preserveCustomPositions = false,
  } = params;
  const spec = PAPER_SPECS[paperSize];

  const existingMap = new Map<string, PlacedDocumentItem>();
  if (preserveCustomPositions) {
    for (const it of existingItems) {
      existingMap.set(placementKey(it), it);
    }
  }

  const effectivePreset = layoutPreset === 'custom' ? '1up' : layoutPreset;
  const cols = effectivePreset === '4up' ? 2 : effectivePreset === '2up' ? 2 : 1;
  const rows = effectivePreset === '4up' ? 2 : 1;
  const gapMm = 6;

  const cellW = (spec.widthMm - marginMm * 2 - gapMm * (cols - 1)) / cols;
  const cellH = (spec.heightMm - marginMm * 2 - gapMm * (rows - 1)) / rows;
  const perSheet = cols * rows;

  const flatPages: Array<{
    file: UploadedPrintFile;
    lineId: string;
    pageNumber: number;
    copyIndex: number;
    colorMode: ColorMode;
  }> = [];

  for (const file of files) {
    if (orderMode === 'uniform') {
      for (let c = 1; c <= uniformCopies; c++) {
        for (let p = 1; p <= file.totalPages; p++) {
          flatPages.push({
            file,
            lineId: 'uniform',
            pageNumber: p,
            copyIndex: c,
            colorMode: uniformColor,
          });
        }
      }
    } else {
      for (const line of file.lines) {
        const pages =
          line.pageSelectionMode === 'all'
            ? Array.from({ length: file.totalPages }, (_, i) => i + 1)
            : line.selectedPages;
        for (let c = 1; c <= line.copies; c++) {
          for (const p of pages) {
            flatPages.push({
              file,
              lineId: line.id,
              pageNumber: p,
              copyIndex: c,
              colorMode: line.colorMode,
            });
          }
        }
      }
    }
  }

  return flatPages.map((entry, idx) => {
    const key = placementKey({
      fileId: entry.file.id,
      lineId: entry.lineId,
      pageNumber: entry.pageNumber,
      copyIndex: entry.copyIndex,
    });
    const prev = existingMap.get(key);
    const previewUrl =
      entry.file.pagePreviews[entry.pageNumber] || entry.file.thumbnailUrl || '';

    if (prev) {
      return {
        ...prev,
        colorMode: entry.colorMode,
        previewUrl,
      };
    }

    const sheetIndex = Math.floor(idx / perSheet);
    const localIdx = idx % perSheet;
    const col = localIdx % cols;
    const row = Math.floor(localIdx / cols);

    const cellX = marginMm + col * (cellW + gapMm);
    const cellY = marginMm + row * (cellH + gapMm);

    const ar = entry.file.aspectRatio || 0.707;
    let drawW = cellW;
    let drawH = drawW / ar;
    if (drawH > cellH) {
      drawH = cellH;
      drawW = drawH * ar;
    }

    const xMm = Number((cellX + (cellW - drawW) / 2).toFixed(2));
    const yMm = Number((cellY + (cellH - drawH) / 2).toFixed(2));

    return {
      id: `pl-${entry.file.id}-${entry.lineId}-p${entry.pageNumber}-c${entry.copyIndex}-${idx}`,
      fileId: entry.file.id,
      lineId: entry.lineId,
      fileName: entry.file.name,
      pageNumber: entry.pageNumber,
      copyIndex: entry.copyIndex,
      sheetIndex,
      xMm,
      yMm,
      widthMm: Number(drawW.toFixed(2)),
      heightMm: Number(drawH.toFixed(2)),
      colorMode: entry.colorMode,
      brightness: 1,
      density: 1,
      autoColor: false,
      rotationDeg: 0,
      previewUrl,
    };
  });
}

interface PrintStoreState {
  studioMode: AppStudioMode;
  paperSize: PaperSize;
  orderMode: OrderMode;
  uniformColor: ColorMode;
  uniformSides: PrintSides;
  uniformCopies: number;

  layoutPreset: DocumentLayoutPreset;
  marginMm: number;

  files: UploadedPrintFile[];
  placedDocs: PlacedDocumentItem[];
  selectedPlacedDocId: string | null;
  activePreviewSheet: number;

  selectedAddons: Array<'staple' | 'spiral' | 'lamination'>;
  customerName: string;
  customerMobile: string;

  pendingDocumentFiles: File[];
  pendingPassportFiles: File[];
  globalRouteNotice: string | null;

  printDialogJob: { pdfBytes: Uint8Array; title: string; paperSize?: PaperSize } | null;

  appVersion: string;
  isOnline: boolean;
  availableUpdate: {
    version: string;
    notes?: string;
    downloadUrl: string;
    sha256?: string;
  } | null;
  updateBannerDismissed: boolean;
  isUpdatingApp: boolean;
  updateNotice: string | null;

  setStudioMode: (mode: AppStudioMode) => void;
  enqueueGlobalFiles: (files: File[]) => void;
  consumePendingDocumentFiles: () => File[];
  consumePendingPassportFiles: () => File[];
  setGlobalRouteNotice: (msg: string | null) => void;
  setPaperSize: (size: PaperSize) => void;
  setOrderMode: (mode: OrderMode) => void;
  setUniformColor: (color: ColorMode) => void;
  setUniformSides: (sides: PrintSides) => void;
  setUniformCopies: (copies: number) => void;
  setLayoutPreset: (preset: DocumentLayoutPreset) => void;
  setMarginMm: (margin: number) => void;
  setActivePreviewSheet: (sheetIdx: number) => void;
  setSelectedPlacedDocId: (id: string | null) => void;

  addFiles: (newFiles: UploadedPrintFile[]) => void;
  updateImageFileContent: (
    fileId: string,
    dataUrl: string,
    bytes: Uint8Array,
    aspectRatio: number
  ) => void;
  removeFile: (fileId: string) => void;
  reorderFiles: (fromIdx: number, toIdx: number) => void;
  clearFiles: () => void;
  setPagePreview: (fileId: string, pageNum: number, dataUrl: string) => void;

  updatePrintLine: (fileId: string, lineId: string, patch: Partial<PrintLineConfig>) => void;
  addPrintLine: (fileId: string) => void;
  removePrintLine: (fileId: string, lineId: string) => void;

  updatePlacedDoc: (id: string, patch: Partial<PlacedDocumentItem>) => void;
  rotatePlacedDoc: (id: string, deltaDeg: 90 | -90) => void;
  duplicatePlacedDoc: (id: string, xMm: number, yMm: number) => void;
  applyAdjustmentsToAllDocs: (
    patch: Partial<Pick<PlacedDocumentItem, 'brightness' | 'density' | 'autoColor'>>
  ) => void;
  resetPreviewLayout: () => void;

  toggleAddon: (addonId: 'staple' | 'spiral' | 'lamination') => void;
  setCustomerName: (name: string) => void;
  setCustomerMobile: (mobile: string) => void;

  openPrintDialog: (job: { pdfBytes: Uint8Array; title: string; paperSize?: PaperSize }) => void;
  closePrintDialog: () => void;
  setAppVersion: (v: string) => void;
  setOnlineState: (online: boolean) => void;
  setAvailableUpdate: (
    upd: { version: string; notes?: string; downloadUrl: string; sha256?: string } | null
  ) => void;
  dismissUpdateBanner: () => void;
  setIsUpdatingApp: (busy: boolean) => void;
  setUpdateNotice: (msg: string | null) => void;
}

export const usePrintStore = create<PrintStoreState>((set, get) => {
  const rebuild = (
    state: PrintStoreState,
    override?: Partial<PrintStoreState>,
    preserveCustomPositions = false
  ) => {
    const next = { ...state, ...override };
    const placedDocs = generatePlacedDocuments({
      files: next.files,
      paperSize: next.paperSize,
      orderMode: next.orderMode,
      uniformColor: next.uniformColor,
      uniformCopies: next.uniformCopies,
      layoutPreset: next.layoutPreset,
      marginMm: next.marginMm,
      existingItems: state.placedDocs,
      preserveCustomPositions,
    });
    const maxSheet = Math.max(0, ...placedDocs.map((p) => p.sheetIndex));
    const stillValidSelection = placedDocs.some((p) => p.id === next.selectedPlacedDocId);
    return {
      ...override,
      placedDocs,
      activePreviewSheet: Math.min(next.activePreviewSheet, maxSheet),
      selectedPlacedDocId: stillValidSelection
        ? next.selectedPlacedDocId
        : (placedDocs[0]?.id ?? null),
    };
  };

  return {
    studioMode: 'documents',
    paperSize: 'A4',
    orderMode: 'uniform',
    uniformColor: 'bw',
    uniformSides: 'single',
    uniformCopies: 1,
    layoutPreset: '1up',
    marginMm: 8,

    files: [],
    placedDocs: [],
    selectedPlacedDocId: null,
    activePreviewSheet: 0,

    selectedAddons: [],
    customerName: '',
    customerMobile: '',

    pendingDocumentFiles: [],
    pendingPassportFiles: [],
    globalRouteNotice: null,

    printDialogJob: null,
    appVersion: '1.0.0',
    isOnline: false,
    availableUpdate: null,
    updateBannerDismissed: false,
    isUpdatingApp: false,
    updateNotice: null,

    setStudioMode: (studioMode) => set({ studioMode }),
    setGlobalRouteNotice: (globalRouteNotice) => set({ globalRouteNotice }),

    enqueueGlobalFiles: (incomingFiles) => {
      const isDoc = (file: File) =>
        file.type === 'application/pdf' ||
        file.type.startsWith('text/') ||
        /\.(pdf|docx?|txt|rtf)$/i.test(file.name);
      const isPhoto = (file: File) =>
        file.type.startsWith('image/') ||
        /\.(png|jpe?g|webp|gif|bmp|heic|heif)$/i.test(file.name);

      const docFiles = incomingFiles.filter(isDoc);
      const photoFiles = incomingFiles.filter((f) => !isDoc(f) && isPhoto(f));
      if (docFiles.length === 0 && photoFiles.length === 0) return;

      set((state) => {
        let nextMode = state.studioMode;
        let notice: string | null = null;
        if (docFiles.length > 0 && photoFiles.length === 0) {
          nextMode = 'documents';
          notice = `Routed ${docFiles.length} document(s) to Document Printing`;
        } else if (photoFiles.length > 0 && docFiles.length === 0) {
          nextMode = 'passport';
          notice = `Routed ${photoFiles.length} photo(s) to Passport Photo Studio`;
        } else {
          nextMode = state.studioMode === 'passport' ? 'passport' : 'documents';
          notice = `Routed ${docFiles.length} document(s) & ${photoFiles.length} photo(s) to their studios`;
        }
        return {
          studioMode: nextMode,
          pendingDocumentFiles: [...state.pendingDocumentFiles, ...docFiles],
          pendingPassportFiles: [...state.pendingPassportFiles, ...photoFiles],
          globalRouteNotice: notice,
        };
      });
    },

    consumePendingDocumentFiles: () => {
      const queued = get().pendingDocumentFiles;
      if (queued.length === 0) return [];
      set({ pendingDocumentFiles: [] });
      return queued;
    },

    consumePendingPassportFiles: () => {
      const queued = get().pendingPassportFiles;
      if (queued.length === 0) return [];
      set({ pendingPassportFiles: [] });
      return queued;
    },

    setPaperSize: (paperSize) => set((state) => rebuild(state, { paperSize }, false)),

    setOrderMode: (orderMode) =>
      set((state) => {
        if (orderMode === 'uniform') {
          // Preserve custom placements when switching back to uniform if layoutPreset is custom
          return rebuild(state, { orderMode }, state.layoutPreset === 'custom');
        }
        return rebuild(state, { orderMode }, state.layoutPreset === 'custom');
      }),

    /**
     * CRITICAL: Updating B&W <-> Color NEVER wipes custom sizes, positions, or layout!
     */
    setUniformColor: (uniformColor) =>
      set((state) => ({
        uniformColor,
        placedDocs:
          state.orderMode === 'uniform'
            ? state.placedDocs.map((p) => ({ ...p, colorMode: uniformColor }))
            : state.placedDocs,
      })),

    setUniformSides: (uniformSides) => set({ uniformSides }),

    setUniformCopies: (copies) =>
      set((state) => {
        const uniformCopies = Math.max(1, Math.min(99, copies));
        return rebuild(state, { uniformCopies }, state.layoutPreset === 'custom');
      }),

    setLayoutPreset: (layoutPreset) =>
      set((state) =>
        layoutPreset === 'custom'
          ? { layoutPreset }
          : rebuild(state, { layoutPreset }, false)
      ),

    setMarginMm: (marginMm) => set((state) => rebuild(state, { marginMm }, false)),

    setActivePreviewSheet: (activePreviewSheet) => set({ activePreviewSheet }),

    setSelectedPlacedDocId: (selectedPlacedDocId) => set({ selectedPlacedDocId }),

    addFiles: (newFiles) =>
      set((state) =>
        rebuild(state, { files: [...state.files, ...newFiles] }, state.layoutPreset === 'custom')
      ),

    /**
     * Updating an image after Edge Detect / Crop preserves its custom placement, width, and color mode!
     */
    updateImageFileContent: (fileId, dataUrl, bytes, aspectRatio) =>
      set((state) => {
        const files = state.files.map((f) =>
          f.id === fileId
            ? {
                ...f,
                bytes,
                sizeBytes: bytes.byteLength,
                aspectRatio,
                thumbnailUrl: dataUrl,
                pagePreviews: { 1: dataUrl },
              }
            : f
        );
        const spec = PAPER_SPECS[state.paperSize];
        const placedDocs = state.placedDocs.map((p) => {
          if (p.fileId !== fileId) return p;
          const nextH = Math.min(spec.heightMm - 4, Number((p.widthMm / aspectRatio).toFixed(2)));
          return {
            ...p,
            previewUrl: dataUrl,
            heightMm: nextH,
          };
        });
        return { files, placedDocs };
      }),

    removeFile: (fileId) =>
      set((state) =>
        rebuild(
          state,
          { files: state.files.filter((f) => f.id !== fileId) },
          state.layoutPreset === 'custom'
        )
      ),

    reorderFiles: (fromIdx, toIdx) =>
      set((state) => {
        const next = [...state.files];
        const [moved] = next.splice(fromIdx, 1);
        if (!moved) return {};
        next.splice(toIdx, 0, moved);
        return rebuild(state, { files: next }, false);
      }),

    clearFiles: () =>
      set({
        files: [],
        placedDocs: [],
        selectedPlacedDocId: null,
        activePreviewSheet: 0,
      }),

    setPagePreview: (fileId, pageNum, dataUrl) =>
      set((state) => ({
        files: state.files.map((f) =>
          f.id === fileId
            ? { ...f, pagePreviews: { ...f.pagePreviews, [pageNum]: dataUrl } }
            : f
        ),
        placedDocs: state.placedDocs.map((p) =>
          p.fileId === fileId && p.pageNumber === pageNum
            ? { ...p, previewUrl: dataUrl }
            : p
        ),
      })),

    /**
     * Updating color or sides on a print line preserves all custom sizes & positions in-place!
     */
    updatePrintLine: (fileId, lineId, patch) =>
      set((state) => {
        const files = state.files.map((f) =>
          f.id === fileId
            ? {
                ...f,
                lines: f.lines.map((l) => (l.id === lineId ? { ...l, ...patch } : l)),
              }
            : f
        );

        const onlyVisualOrSides =
          patch.selectedPages === undefined &&
          patch.pageSelectionMode === undefined &&
          patch.copies === undefined;

        if (onlyVisualOrSides) {
          return {
            files,
            placedDocs: patch.colorMode
              ? state.placedDocs.map((p) =>
                  p.fileId === fileId && p.lineId === lineId
                    ? { ...p, colorMode: patch.colorMode! }
                    : p
                )
              : state.placedDocs,
          };
        }

        return rebuild(state, { files }, state.layoutPreset === 'custom');
      }),

    addPrintLine: (fileId) =>
      set((state) => {
        const files = state.files.map((f) => {
          if (f.id !== fileId) return f;
          const nextIndex = f.lines.length + 1;
          const allPages = Array.from({ length: f.totalPages }, (_, i) => i + 1);
          const newLine: PrintLineConfig = {
            id: `${fileId}-line-${Date.now()}-${nextIndex}`,
            label: `Section ${nextIndex}`,
            pageSelectionMode: 'all',
            selectedPages: allPages,
            colorMode: state.uniformColor,
            sides: state.uniformSides,
            copies: 1,
          };
          return { ...f, lines: [...f.lines, newLine] };
        });
        return rebuild(state, { files }, state.layoutPreset === 'custom');
      }),

    removePrintLine: (fileId, lineId) =>
      set((state) => {
        const files = state.files.map((f) =>
          f.id === fileId
            ? {
                ...f,
                lines: f.lines.length > 1 ? f.lines.filter((l) => l.id !== lineId) : f.lines,
              }
            : f
        );
        return rebuild(state, { files }, state.layoutPreset === 'custom');
      }),

    updatePlacedDoc: (id, patch) =>
      set((state) => ({
        layoutPreset:
          patch.xMm !== undefined ||
          patch.yMm !== undefined ||
          patch.widthMm !== undefined ||
          patch.heightMm !== undefined ||
          patch.rotationDeg !== undefined
            ? 'custom'
            : state.layoutPreset,
        placedDocs: state.placedDocs.map((p) => (p.id === id ? { ...p, ...patch } : p)),
      })),

    rotatePlacedDoc: (id, deltaDeg) =>
      set((state) => {
        const spec = PAPER_SPECS[state.paperSize];
        return {
          layoutPreset: 'custom',
          placedDocs: state.placedDocs.map((p) => {
            if (p.id !== id) return p;
            const prevRot = p.rotationDeg ?? 0;
            const nextRot = ((prevRot + deltaDeg) % 360 + 360) % 360;
            const cx = p.xMm + p.widthMm / 2;
            const cy = p.yMm + p.heightMm / 2;
            const swappedW = p.heightMm;
            const swappedH = p.widthMm;
            const scale = Math.min(
              1,
              (spec.widthMm - 8) / Math.max(1, swappedW),
              (spec.heightMm - 8) / Math.max(1, swappedH)
            );
            const nextW = Number((swappedW * scale).toFixed(1));
            const nextH = Number((swappedH * scale).toFixed(1));
            const nextX = Number(
              Math.max(0, Math.min(spec.widthMm - nextW, cx - nextW / 2)).toFixed(1)
            );
            const nextY = Number(
              Math.max(0, Math.min(spec.heightMm - nextH, cy - nextH / 2)).toFixed(1)
            );
            return {
              ...p,
              rotationDeg: nextRot,
              xMm: nextX,
              yMm: nextY,
              widthMm: nextW,
              heightMm: nextH,
            };
          }),
        };
      }),

    duplicatePlacedDoc: (id, xMm, yMm) =>
      set((state) => {
        const src = state.placedDocs.find((p) => p.id === id);
        if (!src) return state;
        const newId = `pl-copy-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const nextCopyIdx = state.placedDocs.filter((p) => p.fileId === src.fileId).length + 1;
        const clone: PlacedDocumentItem = {
          ...src,
          id: newId,
          copyIndex: nextCopyIdx,
          xMm: Number(xMm.toFixed(1)),
          yMm: Number(yMm.toFixed(1)),
        };
        return {
          layoutPreset: 'custom',
          placedDocs: [...state.placedDocs, clone],
          selectedPlacedDocId: newId,
        };
      }),

    applyAdjustmentsToAllDocs: (patch) =>
      set((state) => ({
        placedDocs: state.placedDocs.map((p) => ({ ...p, ...patch })),
      })),

    resetPreviewLayout: () =>
      set((state) =>
        rebuild(
          state,
          { layoutPreset: state.layoutPreset === 'custom' ? '1up' : state.layoutPreset },
          false
        )
      ),

    toggleAddon: (addonId) =>
      set((state) => ({
        selectedAddons: state.selectedAddons.includes(addonId)
          ? state.selectedAddons.filter((a) => a !== addonId)
          : [...state.selectedAddons, addonId],
      })),

    setCustomerName: (customerName) => set({ customerName }),
    setCustomerMobile: (customerMobile) => set({ customerMobile }),
    openPrintDialog: (printDialogJob) => set({ printDialogJob }),
    closePrintDialog: () => set({ printDialogJob: null }),
    setAppVersion: (appVersion) => set({ appVersion }),
    setOnlineState: (isOnline) =>
      set((state) => ({
        isOnline,
        availableUpdate: isOnline ? state.availableUpdate : null,
        updateBannerDismissed: isOnline ? state.updateBannerDismissed : false,
        updateNotice: isOnline ? state.updateNotice : null,
      })),
    setAvailableUpdate: (availableUpdate) =>
      set({ availableUpdate, updateBannerDismissed: false }),
    dismissUpdateBanner: () => set({ updateBannerDismissed: true, updateNotice: null }),
    setIsUpdatingApp: (isUpdatingApp) => set({ isUpdatingApp }),
    setUpdateNotice: (updateNotice) => set({ updateNotice }),
  };
});

export function computeFileTotalImpressions(
  files: UploadedPrintFile[],
  orderMode: OrderMode,
  uniformCopies = 1
): { totalImpressions: number; totalSheets: number } {
  let totalImpressions = 0;
  let totalSheets = 0;

  for (const file of files) {
    if (orderMode === 'uniform') {
      totalImpressions += file.totalPages * uniformCopies;
      totalSheets += file.totalPages * uniformCopies;
    } else {
      for (const line of file.lines) {
        const pagesInLine =
          line.pageSelectionMode === 'all' ? file.totalPages : line.selectedPages.length;
        const lineImpressions = pagesInLine * line.copies;
        const lineSheets =
          line.sides === 'double'
            ? Math.ceil(pagesInLine / 2) * line.copies
            : lineImpressions;
        totalImpressions += lineImpressions;
        totalSheets += lineSheets;
      }
    }
  }

  return { totalImpressions, totalSheets };
}
