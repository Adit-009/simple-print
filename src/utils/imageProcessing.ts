import type { Point2D, ScanFilter } from '../types/print';
import { loadHtmlImage } from './pdfEngine';
import {
  isTauriDesktop,
  nativeReadClipboardFiles,
  nativeRemovePortraitBg,
} from './platformBridge';

let bgWorkerInstance: Worker | null = null;
let bgReqCounter = 0;

function getBgWorker(): Worker {
  if (!bgWorkerInstance) {
    bgWorkerInstance = new Worker(new URL('../workers/bgRemoval.worker.ts', import.meta.url), {
      type: 'module',
    });
  }
  return bgWorkerInstance;
}

export function resetBgWorker(): void {
  if (bgWorkerInstance) {
    bgWorkerInstance.terminate();
    bgWorkerInstance = null;
  }
}

let bgModelPreloaded = false;
export function preloadBackgroundRemovalModel(): void {
  if (bgModelPreloaded) return;
  bgModelPreloaded = true;
  if (isTauriDesktop()) return;
  try {
    getBgWorker().postMessage({ type: 'preload' });
  } catch {
    bgModelPreloaded = false;
  }
}

let workerInstance: Worker | null = null;
let reqCounter = 0;

function getEdgeWorker(): Worker {
  if (!workerInstance) {
    workerInstance = new Worker(new URL('../workers/edgeDetector.worker.ts', import.meta.url), {
      type: 'module',
    });
  }
  return workerInstance;
}

export async function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

async function dataUrlToImageData(dataUrl: string, maxDim = 1600): Promise<ImageData> {
  const img = await loadHtmlImage(dataUrl);
  let w = img.naturalWidth || img.width;
  let h = img.naturalHeight || img.height;
  if (Math.max(w, h) > maxDim) {
    const scale = maxDim / Math.max(w, h);
    w = Math.round(w * scale);
    h = Math.round(h * scale);
  }
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
}

function imageDataToDataUrl(rgbaBuffer: ArrayBuffer, width: number, height: number): string {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const imgData = new ImageData(new Uint8ClampedArray(rgbaBuffer), width, height);
  ctx.putImageData(imgData, 0, 0);
  return canvas.toDataURL('image/png');
}

/**
 * Lightning-fast edge detection inside Web Worker (<35ms).
 */
export async function detectDocumentEdges(dataUrl: string): Promise<{
  corners: [Point2D, Point2D, Point2D, Point2D];
  processingMs: number;
}> {
  const imgData = await dataUrlToImageData(dataUrl, 900);
  const worker = getEdgeWorker();
  const id = `detect-${++reqCounter}`;
  const buffer = imgData.data.buffer.slice(0);

  return new Promise((resolve, reject) => {
    const handler = (e: MessageEvent) => {
      if (e.data?.id !== id) return;
      worker.removeEventListener('message', handler);
      resolve({
        corners: e.data.corners,
        processingMs: e.data.processingMs,
      });
    };
    worker.addEventListener('message', handler);
    worker.addEventListener('error', (err) => reject(err), { once: true });
    worker.postMessage(
      {
        type: 'detect',
        id,
        width: imgData.width,
        height: imgData.height,
        buffer,
      },
      [buffer]
    );
  });
}

/**
 * Perspective deskew + scan filter inside Web Worker.
 */
export async function warpDocumentPerspective(
  dataUrl: string,
  corners: [Point2D, Point2D, Point2D, Point2D],
  filter: ScanFilter
): Promise<{
  dataUrl: string;
  width: number;
  height: number;
  processingMs: number;
}> {
  const imgData = await dataUrlToImageData(dataUrl, 1800);
  const worker = getEdgeWorker();
  const id = `warp-${++reqCounter}`;
  const buffer = imgData.data.buffer.slice(0);

  return new Promise((resolve, reject) => {
    const handler = (e: MessageEvent) => {
      if (e.data?.id !== id) return;
      worker.removeEventListener('message', handler);
      const outUrl = imageDataToDataUrl(e.data.buffer, e.data.width, e.data.height);
      resolve({
        dataUrl: outUrl,
        width: e.data.width,
        height: e.data.height,
        processingMs: e.data.processingMs,
      });
    };
    worker.addEventListener('message', handler);
    worker.addEventListener('error', (err) => reject(err), { once: true });
    worker.postMessage(
      {
        type: 'warp',
        id,
        width: imgData.width,
        height: imgData.height,
        buffer,
        corners,
        filter,
      },
      [buffer]
    );
  });
}

/**
 * Post-processes the raw @imgly alpha mask onto the crisp hi-res original image:
 * eliminates wisps/smudges around hair/ears/neck using continuous outer-backdrop tracing,
 * preserves clothes/shoulders below the neck, fills interior pinholes, and composites at 1080px.
 */
async function refineTransparentMatte(
  alphaBuffer: ArrayBuffer,
  rawMaskW: number,
  rawMaskH: number,
  hiResOrigDataUrl: string,
  origImgData: ImageData
): Promise<string> {
  const maskW = origImgData.width;
  const maskH = origImgData.height;
  const total = maskW * maskH;
  const orig = origImgData.data;

  // Put raw 1024x1024 alpha buffer onto a canvas and resize cleanly via GPU drawImage
  const rawCanvas = document.createElement('canvas');
  rawCanvas.width = rawMaskW;
  rawCanvas.height = rawMaskH;
  const rawCtx = rawCanvas.getContext('2d')!;
  const rawImgData = rawCtx.createImageData(rawMaskW, rawMaskH);
  const rawAlpha = new Uint8ClampedArray(alphaBuffer);
  for (let i = 0; i < rawMaskW * rawMaskH; i++) {
    rawImgData.data[i * 4 + 3] = rawAlpha[i];
  }
  rawCtx.putImageData(rawImgData, 0, 0);

  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = maskW;
  maskCanvas.height = maskH;
  const maskCtx = maskCanvas.getContext('2d')!;
  maskCtx.imageSmoothingEnabled = true;
  maskCtx.imageSmoothingQuality = 'high';
  maskCtx.drawImage(rawCanvas, 0, 0, maskW, maskH);
  const matteData = maskCtx.getImageData(0, 0, maskW, maskH);
  const d = matteData.data;

  // Collect verified background color palette from margins where @imgly sees background
  const bgSeeds: Array<[number, number, number]> = [];
  for (let x = 0; x < maskW; x += Math.max(4, Math.floor(maskW / 16))) {
    const p = x * 4;
    if (d[p + 3] <= 75) bgSeeds.push([orig[p], orig[p + 1], orig[p + 2]]);
  }
  for (let y = 0; y < maskH; y += Math.max(4, Math.floor(maskH / 16))) {
    const pl = (y * maskW + 2) * 4;
    const pr = (y * maskW + Math.max(0, maskW - 3)) * 4;
    if (d[pl + 3] <= 75) bgSeeds.push([orig[pl], orig[pl + 1], orig[pl + 2]]);
    if (d[pr + 3] <= 75) bgSeeds.push([orig[pr], orig[pr + 1], orig[pr + 2]]);
  }

  const minSeedDist = (r: number, g: number, b: number) => {
    let best = Infinity;
    for (const [sr, sg, sb] of bgSeeds) {
      const dist = Math.hypot(r - sr, g - sg, b - sb);
      if (dist < best) best = dist;
    }
    return best;
  };

  // 1. Alpha smoothstep curve: snap low haze (<0.30 -> 0) and solid (>0.70 -> 255)
  for (let i = 0; i < total; i++) {
    const p = i * 4;
    const a = d[p + 3] / 255;
    if (a <= 0.3) {
      d[p + 3] = 0;
    } else if (a >= 0.7) {
      d[p + 3] = 255;
    } else {
      const t = (a - 0.3) / (0.7 - 0.3);
      d[p + 3] = Math.round(t * t * (3 - 2 * t) * 255);
    }
  }

  // 2. Continuous outer-backdrop sweep: wipes wispy gray smudges right up to hair/ears/shoulders
  if (bgSeeds.length >= 4) {
    const wallReach = new Uint8Array(total);
    const q = new Int32Array(total);
    let qh = 0;
    let qt = 0;
    const pushWall = (idx: number) => {
      if (wallReach[idx]) return;
      const p = idx * 4;
      if (d[p + 3] <= 180 && minSeedDist(orig[p], orig[p + 1], orig[p + 2]) < 40) {
        wallReach[idx] = 1;
        q[qt++] = idx;
      }
    };
    for (let y = 0; y < maskH; y++) {
      pushWall(y * maskW);
      pushWall(y * maskW + (maskW - 1));
    }
    for (let x = 0; x < maskW; x++) {
      pushWall(x);
    }
    while (qh < qt) {
      const cur = q[qh++];
      const x = cur % maskW;
      const y = (cur - x) / maskW;
      const tryStep = (ni: number) => {
        if (wallReach[ni]) return;
        const pp = cur * 4;
        const np = ni * 4;
        const step = Math.hypot(
          orig[np] - orig[pp],
          orig[np + 1] - orig[pp + 1],
          orig[np + 2] - orig[pp + 2]
        );
        const seedDist = minSeedDist(orig[np], orig[np + 1], orig[np + 2]);
        // Walk across smooth background wisps even if AI alpha dipped up to 225, stop sharply at hair/skin/suit
        if (step < 16 && seedDist < 42 && !(d[np + 3] >= 242 && seedDist >= 26)) {
          wallReach[ni] = 1;
          q[qt++] = ni;
        }
      };
      if (x > 0) tryStep(cur - 1);
      if (x < maskW - 1) tryStep(cur + 1);
      if (y > 0) tryStep(cur - maskW);
      if (y < maskH - 1) tryStep(cur + maskW);
    }

    for (let i = 0; i < total; i++) {
      if (wallReach[i]) {
        d[i * 4 + 3] = 0;
      }
    }

    // Protect torso/clothes below the chin against AI under-segmentation
    let headMinX = maskW;
    let headMaxX = 0;
    let headMaxY = 0;
    let headCount = 0;
    for (let y = 0; y < Math.floor(maskH * 0.6); y++) {
      for (let x = 0; x < maskW; x++) {
        const p = (y * maskW + x) * 4;
        if (d[p + 3] >= 180) {
          if (x < headMinX) headMinX = x;
          if (x > headMaxX) headMaxX = x;
          if (y > headMaxY) headMaxY = y;
          headCount++;
        }
      }
    }

    if (headCount > 50) {
      const headCx = (headMinX + headMaxX) / 2;
      const headHalfW = Math.max(maskW * 0.14, (headMaxX - headMinX) / 2);
      const torsoMinX = Math.max(0, Math.floor(headCx - headHalfW * 2.25));
      const torsoMaxX = Math.min(maskW - 1, Math.ceil(headCx + headHalfW * 2.25));
      const torsoStartY = Math.max(0, Math.floor(headMaxY * 0.86));

      for (let y = torsoStartY; y < maskH; y++) {
        for (let x = torsoMinX; x <= torsoMaxX; x++) {
          const idx = y * maskW + x;
          if (wallReach[idx]) continue;
          const p = idx * 4;
          if (minSeedDist(orig[p], orig[p + 1], orig[p + 2]) >= 34) {
            d[p + 3] = 255;
          }
        }
      }
    }
  }

  // 3. Drop ONLY tiny floating noise islands (<0.4% area) while preserving full head + clothes
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  const minKeepSize = Math.max(24, Math.round(total * 0.004));

  for (let i = 0; i < total; i++) {
    if (visited[i] || d[i * 4 + 3] === 0) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = i;
    visited[i] = 1;
    while (head < tail) {
      const cur = queue[head++];
      const x = cur % maskW;
      const y = (cur - x) / maskW;
      if (x > 0 && !visited[cur - 1] && d[(cur - 1) * 4 + 3] > 0) {
        visited[cur - 1] = 1;
        queue[tail++] = cur - 1;
      }
      if (x < maskW - 1 && !visited[cur + 1] && d[(cur + 1) * 4 + 3] > 0) {
        visited[cur + 1] = 1;
        queue[tail++] = cur + 1;
      }
      if (y > 0 && !visited[cur - maskW] && d[(cur - maskW) * 4 + 3] > 0) {
        visited[cur - maskW] = 1;
        queue[tail++] = cur - maskW;
      }
      if (y < maskH - 1 && !visited[cur + maskW] && d[(cur + maskW) * 4 + 3] > 0) {
        visited[cur + maskW] = 1;
        queue[tail++] = cur + maskW;
      }
    }
    if (tail < minKeepSize) {
      for (let k = 0; k < tail; k++) {
        d[queue[k] * 4 + 3] = 0;
      }
    }
  }

  // 4. Exterior transparent flood-fill -> fill trapped interior pinholes inside shirt/clothes/face
  const outerBg = new Uint8Array(total);
  let qh = 0;
  let qt = 0;
  const pushBg = (idx: number) => {
    if (!outerBg[idx] && d[idx * 4 + 3] === 0) {
      outerBg[idx] = 1;
      queue[qt++] = idx;
    }
  };
  for (let x = 0; x < maskW; x++) {
    pushBg(x);
    pushBg((maskH - 1) * maskW + x);
  }
  for (let y = 0; y < maskH; y++) {
    pushBg(y * maskW);
    pushBg(y * maskW + (maskW - 1));
  }
  while (qh < qt) {
    const cur = queue[qh++];
    const x = cur % maskW;
    const y = (cur - x) / maskW;
    if (x > 0) pushBg(cur - 1);
    if (x < maskW - 1) pushBg(cur + 1);
    if (y > 0) pushBg(cur - maskW);
    if (y < maskH - 1) pushBg(cur + maskW);
  }
  for (let i = 0; i < total; i++) {
    if (d[i * 4 + 3] === 0 && !outerBg[i]) {
      d[i * 4 + 3] = 255;
    }
  }
  maskCtx.putImageData(matteData, 0, 0);

  // 5. Composite sharp hi-res original photo (max 1080px) cleanly through smooth upscaled alpha mask
  const hiImg = await loadHtmlImage(hiResOrigDataUrl);
  let hiW = hiImg.naturalWidth || hiImg.width;
  let hiH = hiImg.naturalHeight || hiImg.height;
  if (Math.max(hiW, hiH) > 1080) {
    const sc = 1080 / Math.max(hiW, hiH);
    hiW = Math.round(hiW * sc);
    hiH = Math.round(hiH * sc);
  }
  const finalCanvas = document.createElement('canvas');
  finalCanvas.width = hiW;
  finalCanvas.height = hiH;
  const finalCtx = finalCanvas.getContext('2d')!;
  finalCtx.drawImage(hiImg, 0, 0, hiW, hiH);
  finalCtx.globalCompositeOperation = 'destination-in';
  finalCtx.imageSmoothingEnabled = true;
  finalCtx.imageSmoothingQuality = 'high';
  finalCtx.drawImage(maskCanvas, 0, 0, hiW, hiH);
  finalCtx.globalCompositeOperation = 'source-over';

  return finalCanvas.toDataURL('image/png');
}

/**
 * Gradient-aware BFS flood fill background removal fallback when offline or if user chooses Fast Cutout.
 */
async function fallbackEdgeSeededBgRemoval(dataUrl: string): Promise<string> {
  const imgData = await dataUrlToImageData(dataUrl, 900);
  const { width, height, data } = imgData;
  const total = width * height;

  // Collect edge palette seeds around top, left, and right margins
  const seeds: Array<[number, number, number]> = [];
  for (let x = 0; x < width; x += Math.max(4, Math.floor(width / 16))) {
    const p = x * 4;
    seeds.push([data[p], data[p + 1], data[p + 2]]);
  }
  for (let y = 0; y < Math.floor(height * 0.75); y += Math.max(4, Math.floor(height / 16))) {
    const pl = y * width * 4;
    const pr = (y * width + (width - 1)) * 4;
    seeds.push([data[pl], data[pl + 1], data[pl + 2]]);
    seeds.push([data[pr], data[pr + 1], data[pr + 2]]);
  }

  const minSeedDist = (r: number, g: number, b: number) => {
    let best = Infinity;
    for (const [sr, sg, sb] of seeds) {
      const dist = Math.hypot(r - sr, g - sg, b - sb);
      if (dist < best) best = dist;
    }
    return best;
  };

  // Smooth gradient-aware BFS starting from all 4 outer edges
  const visited = new Uint8Array(total);
  const bgMask = new Uint8Array(total);
  const queue = new Int32Array(total);
  let qHead = 0;
  let qTail = 0;

  const trySeed = (idx: number) => {
    if (visited[idx]) return;
    const p = idx * 4;
    if (minSeedDist(data[p], data[p + 1], data[p + 2]) < 36) {
      visited[idx] = 1;
      bgMask[idx] = 1;
      queue[qTail++] = idx;
    }
  };

  for (let x = 0; x < width; x++) {
    trySeed(x);
    trySeed((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    trySeed(y * width);
    trySeed(y * width + (width - 1));
  }

  const tryNeighbor = (parentIdx: number, idx: number) => {
    if (visited[idx]) return;
    const pp = parentIdx * 4;
    const p = idx * 4;
    const stepDiff = Math.hypot(data[p] - data[pp], data[p + 1] - data[pp + 1], data[p + 2] - data[pp + 2]);
    const seedDist = minSeedDist(data[p], data[p + 1], data[p + 2]);
    // Follow smooth backdrops tightly without bleeding into clothes or skin
    if (stepDiff < 12 && seedDist < 42) {
      visited[idx] = 1;
      bgMask[idx] = 1;
      queue[qTail++] = idx;
    }
  };

  while (qHead < qTail) {
    const idx = queue[qHead++];
    const x = idx % width;
    const y = (idx - x) / width;
    if (x > 0) tryNeighbor(idx, idx - 1);
    if (x < width - 1) tryNeighbor(idx, idx + 1);
    if (y > 0) tryNeighbor(idx, idx - width);
    if (y < height - 1) tryNeighbor(idx, idx + width);
  }

  // Soften 1px transition right along foreground boundary
  for (let i = 0; i < total; i++) {
    if (bgMask[i]) {
      data[i * 4 + 3] = 0;
    }
  }
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = y * width + x;
      if (bgMask[idx]) continue;
      let bgAdj = 0;
      if (bgMask[idx - 1]) bgAdj++;
      if (bgMask[idx + 1]) bgAdj++;
      if (bgMask[idx - width]) bgAdj++;
      if (bgMask[idx + width]) bgAdj++;
      if (bgAdj >= 2) {
        data[idx * 4 + 3] = 115;
      } else if (bgAdj === 1) {
        data[idx * 4 + 3] = 205;
      }
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.putImageData(imgData, 0, 0);
  return canvas.toDataURL('image/png');
}

export async function computeFastLocalBgRemoval(dataUrl: string): Promise<string> {
  return fallbackEdgeSeededBgRemoval(dataUrl);
}

/**
 * Remove portrait background inside a dedicated Web Worker using @imgly/background-removal (GPU/quint8),
 * sending a compact 448px JPEG for maximum inference speed and applying the cloth-protected refined
 * alpha mask cleanly onto the crisp 1080px hi-res portrait.
 */
export async function removePortraitBackground(
  dataUrl: string,
  onProgress?: (label: string, pct: number) => void,
  signal?: AbortSignal
): Promise<{ transparentPngUrl: string; engine: 'ai-wasm' | 'fast-edge' }> {
  const imgData = await dataUrlToImageData(dataUrl, 448);
  const scaledCanvas = document.createElement('canvas');
  scaledCanvas.width = imgData.width;
  scaledCanvas.height = imgData.height;
  scaledCanvas.getContext('2d')!.putImageData(imgData, 0, 0);
  const scaledBlob = await new Promise<Blob>((resolve) =>
    scaledCanvas.toBlob((b) => resolve(b!), 'image/jpeg', 0.9)
  );

  try {
    if (signal?.aborted) throw new Error('Cancelled');

    if (isTauriDesktop()) {
      try {
        onProgress?.('Running native Rust AI background removal...', 35);
        const pngBytes = new Uint8Array(await scaledBlob.arrayBuffer());
        const nativeUrl = await nativeRemovePortraitBg(pngBytes);
        onProgress?.('Protecting clothing & cleaning edges...', 92);
        const nativeRes = await fetch(nativeUrl);
        const nativeBlob = await nativeRes.blob();
        const nativeImg = await loadHtmlImage(nativeUrl);
        const c = document.createElement('canvas');
        c.width = imgData.width;
        c.height = imgData.height;
        const cctx = c.getContext('2d')!;
        cctx.drawImage(nativeImg, 0, 0, imgData.width, imgData.height);
        const raw = cctx.getImageData(0, 0, imgData.width, imgData.height).data;
        const alpha = new Uint8Array(imgData.width * imgData.height);
        for (let i = 0; i < alpha.length; i++) alpha[i] = raw[i * 4 + 3];
        void nativeBlob;
        const refinedUrl = await refineTransparentMatte(
          alpha.buffer,
          imgData.width,
          imgData.height,
          dataUrl,
          imgData
        );
        onProgress?.('Done!', 100);
        return { transparentPngUrl: refinedUrl, engine: 'ai-wasm' };
      } catch {
        // Fall through to bundled local/fast fallback cleanly if native ORT model unavailable
      }
    }

    onProgress?.('Starting fast AI background worker...', 8);

    const result = await new Promise<{ width: number; height: number; alphaBuffer: ArrayBuffer }>(
      (resolve, reject) => {
        const worker = getBgWorker();
        const id = `bg-${++bgReqCounter}`;
        let workerAlive = false;

        const startupTimer = window.setTimeout(() => {
          if (!workerAlive) {
            cleanup();
            resetBgWorker();
            reject(new Error('Background worker startup timeout'));
          }
        }, 6000);

        const cleanup = () => {
          window.clearTimeout(startupTimer);
          worker.removeEventListener('message', onMsg);
          worker.removeEventListener('error', onErr);
          signal?.removeEventListener('abort', onAbort);
        };

        const onAbort = () => {
          cleanup();
          resetBgWorker();
          reject(new Error('Switched to fast cutout'));
        };

        const onErr = (err: ErrorEvent) => {
          cleanup();
          resetBgWorker();
          reject(err.error || new Error(err.message || 'Worker error'));
        };

        const onMsg = (
          e: MessageEvent<{
            type: 'progress' | 'done' | 'error';
            id: string;
            label?: string;
            pct?: number;
            width?: number;
            height?: number;
            alphaBuffer?: ArrayBuffer;
            message?: string;
          }>
        ) => {
          if (e.data?.id !== id) return;
          workerAlive = true;
          if (e.data.type === 'progress') {
            onProgress?.(e.data.label || 'Removing background...', e.data.pct ?? 50);
            return;
          }
          cleanup();
          if (e.data.type === 'done' && e.data.alphaBuffer && e.data.width && e.data.height) {
            resolve({
              width: e.data.width,
              height: e.data.height,
              alphaBuffer: e.data.alphaBuffer,
            });
          } else {
            reject(new Error(e.data.message || 'Worker inference error'));
          }
        };

        worker.addEventListener('message', onMsg);
        worker.addEventListener('error', onErr);
        signal?.addEventListener('abort', onAbort, { once: true });
        worker.postMessage({ type: 'remove', id, blob: scaledBlob });
      }
    );

    onProgress?.('Protecting clothing & cleaning wisps...', 96);
    const outUrl = await refineTransparentMatte(
      result.alphaBuffer,
      result.width,
      result.height,
      dataUrl,
      imgData
    );
    onProgress?.('Done!', 100);
    return { transparentPngUrl: outUrl, engine: 'ai-wasm' };
  } catch {
    onProgress?.('Applying gradient-aware fast cutout...', 85);
    const fallbackUrl = await fallbackEdgeSeededBgRemoval(dataUrl);
    onProgress?.('Done!', 100);
    return { transparentPngUrl: fallbackUrl, engine: 'fast-edge' };
  }
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

export interface ImageAdjustmentOptions {
  brightness?: number; // 0.5..1.5, default 1
  density?: number; // 0.6..1.8 (contrast / ink density), default 1
  autoColor?: boolean; // automatic levels + white-balance color correction
  grayscale?: boolean;
  rotationDeg?: number; // 0 | 90 | 180 | 270
}

/**
 * Applies fast client-side Brightness, Density (contrast/ink weight), Auto Color Correction
 * (percentile stretch + safe gray-world white balance), and optional Grayscale conversion.
 */
export function applyAdjustmentsToImageData(
  imgData: ImageData,
  opts: ImageAdjustmentOptions
): void {
  const { brightness = 1, density = 1, autoColor = false, grayscale = false } = opts;
  const data = imgData.data;
  const total = imgData.width * imgData.height;

  // 1. Compute Auto Color Correction gains (per-channel 1%-99% stretch + damped white balance)
  let rLow = 0,
    gLow = 0,
    bLow = 0;
  let rScale = 1,
    gScale = 1,
    bScale = 1;
  let wbR = 1,
    wbG = 1,
    wbB = 1;

  if (autoColor) {
    const hR = new Uint32Array(256);
    const hG = new Uint32Array(256);
    const hB = new Uint32Array(256);
    let sumR = 0,
      sumG = 0,
      sumB = 0;
    let opaqueCount = 0;

    for (let i = 0; i < total; i++) {
      const p = i * 4;
      if (data[p + 3] < 20) continue;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      hR[r]++;
      hG[g]++;
      hB[b]++;
      sumR += r;
      sumG += g;
      sumB += b;
      opaqueCount++;
    }

    if (opaqueCount > 0) {
      const findPct = (hist: Uint32Array, pct: number) => {
        const target = opaqueCount * pct;
        let acc = 0;
        for (let i = 0; i < 256; i++) {
          acc += hist[i];
          if (acc >= target) return i;
        }
        return 255;
      };

      rLow = findPct(hR, 0.01);
      gLow = findPct(hG, 0.01);
      bLow = findPct(hB, 0.01);
      const rHigh = findPct(hR, 0.99);
      const gHigh = findPct(hG, 0.99);
      const bHigh = findPct(hB, 0.99);

      // Gentle 70% blend toward full dynamic range stretch
      rScale = 1 + (255 / Math.max(40, rHigh - rLow) - 1) * 0.7;
      gScale = 1 + (255 / Math.max(40, gHigh - gLow) - 1) * 0.7;
      bScale = 1 + (255 / Math.max(40, bHigh - bLow) - 1) * 0.7;
      rLow *= 0.7;
      gLow *= 0.7;
      bLow *= 0.7;

      const avgR = sumR / opaqueCount;
      const avgG = sumG / opaqueCount;
      const avgB = sumB / opaqueCount;
      const gray = (avgR + avgG + avgB) / 3;
      const clampGain = (g: number) => Math.max(0.84, Math.min(1.22, 1 + (g - 1) * 0.65));
      wbR = clampGain(gray / Math.max(20, avgR));
      wbG = clampGain(gray / Math.max(20, avgG));
      wbB = clampGain(gray / Math.max(20, avgB));
    }
  }

  // Density also adds mild midtone darkening when > 1 for rich print ink density
  const densityGamma = density === 1 ? 1 : 1 / Math.max(0.6, Math.min(1.5, 1 + (density - 1) * 0.35));

  for (let i = 0; i < total; i++) {
    const p = i * 4;
    if (data[p + 3] === 0) continue;

    let r = data[p];
    let g = data[p + 1];
    let b = data[p + 2];

    if (autoColor) {
      r = (r - rLow) * rScale * wbR;
      g = (g - gLow) * gScale * wbG;
      b = (b - bLow) * bScale * wbB;
    }

    if (brightness !== 1) {
      r *= brightness;
      g *= brightness;
      b *= brightness;
    }

    if (density !== 1) {
      r = (r - 128) * density + 128;
      g = (g - 128) * density + 128;
      b = (b - 128) * density + 128;
      if (densityGamma !== 1) {
        r = 255 * Math.pow(Math.max(0, Math.min(255, r)) / 255, densityGamma);
        g = 255 * Math.pow(Math.max(0, Math.min(255, g)) / 255, densityGamma);
        b = 255 * Math.pow(Math.max(0, Math.min(255, b)) / 255, densityGamma);
      }
    }

    if (grayscale) {
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const byte = clampByte(lum);
      data[p] = byte;
      data[p + 1] = byte;
      data[p + 2] = byte;
    } else {
      data[p] = clampByte(r);
      data[p + 1] = clampByte(g);
      data[p + 2] = clampByte(b);
    }
  }
}

export async function rotateImageDataUrl(dataUrl: string, rotationDeg: number): Promise<string> {
  const norm = ((Math.round(rotationDeg / 90) * 90) % 360 + 360) % 360;
  if (norm === 0) return dataUrl;
  const img = await loadHtmlImage(dataUrl);
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const swap = norm === 90 || norm === 270;
  const canvas = document.createElement('canvas');
  canvas.width = swap ? h : w;
  canvas.height = swap ? w : h;
  const ctx = canvas.getContext('2d')!;
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((norm * Math.PI) / 180);
  ctx.drawImage(img, -w / 2, -h / 2, w, h);
  return canvas.toDataURL('image/png');
}

export async function applyImageAdjustments(
  dataUrl: string,
  opts: ImageAdjustmentOptions,
  maxDim = 1600
): Promise<string> {
  const {
    brightness = 1,
    density = 1,
    autoColor = false,
    grayscale = false,
    rotationDeg = 0,
  } = opts;
  const normRot = ((Math.round(rotationDeg / 90) * 90) % 360 + 360) % 360;
  if (brightness === 1 && density === 1 && !autoColor && !grayscale && normRot === 0) {
    return dataUrl;
  }
  const sourceUrl = normRot !== 0 ? await rotateImageDataUrl(dataUrl, normRot) : dataUrl;
  if (brightness === 1 && density === 1 && !autoColor && !grayscale) {
    return sourceUrl;
  }
  const imgData = await dataUrlToImageData(sourceUrl, maxDim);
  applyAdjustmentsToImageData(imgData, opts);
  const canvas = document.createElement('canvas');
  canvas.width = imgData.width;
  canvas.height = imgData.height;
  canvas.getContext('2d')!.putImageData(imgData, 0, 0);
  return canvas.toDataURL('image/png');
}

function isSupportedClipboardFile(f: File): boolean {
  if (f.type.startsWith('image/') || f.type === 'application/pdf') return true;
  return /\.(pdf|png|jpe?g|webp|gif|bmp|tiff?|svg|heic|heif)$/i.test(f.name);
}

function dataUrlToFile(dataUrl: string, namePrefix = 'pasted-image'): File | null {
  try {
    const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+|application\/pdf);base64,(.+)$/s);
    if (!match) return null;
    const mime = match[1];
    const bin = atob(match[2].replace(/\s+/g, ''));
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const ext = mime === 'application/pdf' ? 'pdf' : mime.split('/')[1]?.replace('+xml', '') || 'png';
    return new File([arr], `${namePrefix}-${Date.now()}.${ext}`, { type: mime });
  } catch {
    return null;
  }
}

function extractImageDataUrlFromHtml(html: string): string | null {
  const m = html.match(/<img[^>]+src=["'](data:image\/[^"']+)["']/i);
  return m?.[1] ?? null;
}

export function extractFilesFromClipboard(clipboardData: DataTransfer | null): File[] {
  if (!clipboardData) return [];
  const out: File[] = [];
  const seen = new Set<string>();
  const pushUnique = (f: File) => {
    const key = `${f.name}:${f.size}:${f.type}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(f);
  };

  if (clipboardData.files && clipboardData.files.length > 0) {
    for (const f of Array.from(clipboardData.files)) {
      if (isSupportedClipboardFile(f)) pushUnique(f);
    }
  }
  if (clipboardData.items) {
    for (const item of Array.from(clipboardData.items)) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f && isSupportedClipboardFile(f)) pushUnique(f);
      }
    }
  }

  // Fallback for rich-copied HTML images or base64 data URIs
  if (out.length === 0) {
    const html = clipboardData.getData?.('text/html') || '';
    const htmlDataUrl = extractImageDataUrlFromHtml(html);
    if (htmlDataUrl) {
      const f = dataUrlToFile(htmlDataUrl);
      if (f) pushUnique(f);
    }
  }
  if (out.length === 0) {
    const plain = (clipboardData.getData?.('text/plain') || '').trim();
    if (plain.startsWith('data:image/') || plain.startsWith('data:application/pdf')) {
      const f = dataUrlToFile(plain);
      if (f) pushUnique(f);
    }
  }

  return out;
}

function extractImageUrlFromHtml(html: string): string | null {
  const m = html.match(/<img[^>]+src=["']([^"']+)["']/i);
  return m?.[1] ?? null;
}

export async function readFilesFromNavigatorClipboard(): Promise<{
  files: File[];
  reason?: 'unsupported' | 'denied' | 'empty';
}> {
  if (isTauriDesktop()) {
    const nativeFiles = await nativeReadClipboardFiles();
    if (nativeFiles && nativeFiles.length > 0) {
      return { files: nativeFiles };
    }
  }
  if (!navigator.clipboard?.read) {
    return { files: [], reason: 'unsupported' };
  }
  try {
    const items = await navigator.clipboard.read();
    const files: File[] = [];

    for (const item of items) {
      const fileType = item.types.find((t) => t.startsWith('image/') || t === 'application/pdf');
      if (fileType) {
        const blob = await item.getType(fileType);
        const ext = fileType === 'application/pdf' ? 'pdf' : fileType.split('/')[1] || 'png';
        files.push(new File([blob], `pasted-${Date.now()}.${ext}`, { type: fileType }));
        continue;
      }

      if (item.types.includes('text/html')) {
        const htmlBlob = await item.getType('text/html');
        const htmlText = await htmlBlob.text();
        const imgUrl = extractImageUrlFromHtml(htmlText);
        if (imgUrl?.startsWith('data:')) {
          const parsed = dataUrlToFile(imgUrl);
          if (parsed) {
            files.push(parsed);
            continue;
          }
        } else if (imgUrl && /^https?:\/\//i.test(imgUrl)) {
          try {
            const resp = await fetch(imgUrl);
            if (resp.ok) {
              const blob = await resp.blob();
              if (blob.type.startsWith('image/')) {
                const ext = blob.type.split('/')[1] || 'png';
                files.push(new File([blob], `pasted-${Date.now()}.${ext}`, { type: blob.type }));
                continue;
              }
            }
          } catch {
            // Remote host may disallow CORS fetch
          }
        }
      }

      if (item.types.includes('text/plain')) {
        const txtBlob = await item.getType('text/plain');
        const txt = (await txtBlob.text()).trim();
        if (txt.startsWith('data:image/') || txt.startsWith('data:application/pdf')) {
          const parsed = dataUrlToFile(txt);
          if (parsed) files.push(parsed);
        }
      }
    }

    if (files.length === 0) {
      return { files: [], reason: 'empty' };
    }
    return { files };
  } catch {
    return { files: [], reason: 'denied' };
  }
}

export async function readImageFilesFromNavigatorClipboard(): Promise<File[]> {
  const res = await readFilesFromNavigatorClipboard();
  return res.files.filter((f) => f.type.startsWith('image/'));
}

/**
 * Composite transparent (or original) portrait onto solid background color at exact aspect ratio (300 DPI),
 * applying Brightness, Density, and optional Auto Color Correction to the portrait foreground only.
 */
export async function composePassportPhoto(params: {
  foregroundUrl: string;
  bgColor: string;
  widthMm: number;
  heightMm: number;
  zoom: number;
  offsetX: number; // -0.5 .. 0.5
  offsetY: number; // -0.5 .. 0.5
  brightness: number; // 0.6 .. 1.4
  density?: number; // 0.7 .. 1.5
  autoColor?: boolean;
  rotationDeg?: number; // 0 | 90 | 180 | 270
}): Promise<string> {
  const {
    foregroundUrl,
    bgColor,
    widthMm,
    heightMm,
    zoom,
    offsetX,
    offsetY,
    brightness,
    density = 1,
    autoColor = false,
    rotationDeg = 0,
  } = params;

  const adjustedFgUrl = await applyImageAdjustments(
    foregroundUrl,
    { brightness, density, autoColor, grayscale: false, rotationDeg },
    1080
  );
  const img = await loadHtmlImage(adjustedFgUrl);

  const pxW = Math.max(320, Math.round((widthMm / 25.4) * 300));
  const pxH = Math.max(320, Math.round((heightMm / 25.4) * 300));

  const canvas = document.createElement('canvas');
  canvas.width = pxW;
  canvas.height = pxH;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, pxW, pxH);

  const imgW = img.naturalWidth || img.width;
  const imgH = img.naturalHeight || img.height;
  const baseScale = Math.max(pxW / imgW, pxH / imgH) * zoom;
  const drawW = imgW * baseScale;
  const drawH = imgH * baseScale;
  const dx = (pxW - drawW) / 2 + offsetX * pxW;
  const dy = (pxH - drawH) / 2 + offsetY * pxH;

  ctx.drawImage(img, dx, dy, drawW, drawH);

  return canvas.toDataURL('image/png');
}

/**
 * Generates a built-in clean portrait sample so users can test Passport Studio in 1 click.
 */
export async function generateDemoPortraitDataUrl(variant = 0): Promise<string> {
  const canvas = document.createElement('canvas');
  canvas.width = 600;
  canvas.height = 750;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 600, 750);
  grad.addColorStop(0, variant % 2 === 0 ? '#94a3b8' : '#a1a1aa');
  grad.addColorStop(1, variant % 2 === 0 ? '#64748b' : '#52525b');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 600, 750);

  // Suit shoulders
  ctx.fillStyle = variant % 2 === 0 ? '#1e293b' : '#312e81';
  ctx.beginPath();
  ctx.ellipse(300, 740, 230, 210, 0, Math.PI, 0);
  ctx.fill();

  // Shirt & tie
  ctx.fillStyle = '#f8fafc';
  ctx.beginPath();
  ctx.moveTo(235, 540);
  ctx.lineTo(365, 540);
  ctx.lineTo(300, 690);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = variant % 2 === 0 ? '#4f46e5' : '#0d9488';
  ctx.beginPath();
  ctx.moveTo(286, 560);
  ctx.lineTo(314, 560);
  ctx.lineTo(322, 665);
  ctx.lineTo(300, 690);
  ctx.lineTo(278, 665);
  ctx.closePath();
  ctx.fill();

  // Neck
  ctx.fillStyle = variant % 2 === 0 ? '#e2a679' : '#d6976c';
  ctx.fillRect(258, 445, 84, 105);

  // Head
  ctx.fillStyle = variant % 2 === 0 ? '#ebb68d' : '#dfa378';
  ctx.beginPath();
  ctx.ellipse(300, 325, 112, 145, 0, 0, Math.PI * 2);
  ctx.fill();

  // Hair
  ctx.fillStyle = variant % 2 === 0 ? '#1e1b18' : '#291d18';
  ctx.beginPath();
  ctx.ellipse(300, 225, 118, 78, 0, Math.PI * 0.92, Math.PI * 2.08);
  ctx.fill();

  // Eyes & smile
  ctx.fillStyle = '#1e293b';
  ctx.beginPath();
  ctx.arc(258, 315, 9, 0, Math.PI * 2);
  ctx.arc(342, 315, 9, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#9a5b3c';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(300, 382, 30, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.stroke();

  return canvas.toDataURL('image/png');
}
