/// <reference lib="webworker" />

export interface Point {
  x: number;
  y: number;
}

export type FilterMode = 'original' | 'magic' | 'bw' | 'grayscale';

interface DetectRequest {
  type: 'detect';
  id: string;
  width: number;
  height: number;
  buffer: ArrayBuffer;
}

interface WarpRequest {
  type: 'warp';
  id: string;
  width: number;
  height: number;
  buffer: ArrayBuffer;
  corners: [Point, Point, Point, Point]; // normalized 0..1 [TL, TR, BR, BL]
  filter: FilterMode;
}

type WorkerRequest = DetectRequest | WarpRequest;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function quadArea(pts: [Point, Point, Point, Point]): number {
  return (
    0.5 *
    Math.abs(
      pts[0].x * pts[1].y -
        pts[1].x * pts[0].y +
        (pts[1].x * pts[2].y - pts[2].x * pts[1].y) +
        (pts[2].x * pts[3].y - pts[3].x * pts[2].y) +
        (pts[3].x * pts[0].y - pts[0].x * pts[3].y)
    )
  );
}

/** Check that all 4 interior angles are reasonable for a perspective-projected rectangle (35°..145°) */
function hasReasonableQuadAngles(pts: [Point, Point, Point, Point]): boolean {
  for (let i = 0; i < 4; i++) {
    const prev = pts[(i + 3) % 4];
    const curr = pts[i];
    const next = pts[(i + 1) % 4];
    const v1x = prev.x - curr.x;
    const v1y = prev.y - curr.y;
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const l1 = Math.hypot(v1x, v1y);
    const l2 = Math.hypot(v2x, v2y);
    if (l1 < 8 || l2 < 8) return false;
    const cosA = clamp((v1x * v2x + v1y * v2y) / (l1 * l2), -1, 1);
    const deg = (Math.acos(cosA) * 180) / Math.PI;
    if (deg < 35 || deg > 145) return false;
  }
  return true;
}

function orderQuadCorners(pts: Point[]): [Point, Point, Point, Point] {
  const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;

  const sorted = [...pts].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx)
  );

  let tlIdx = 0;
  let minSum = Infinity;
  for (let i = 0; i < sorted.length; i++) {
    const s = sorted[i].x + sorted[i].y;
    if (s < minSum) {
      minSum = s;
      tlIdx = i;
    }
  }

  return [
    sorted[tlIdx],
    sorted[(tlIdx + 1) % 4],
    sorted[(tlIdx + 2) % 4],
    sorted[(tlIdx + 3) % 4],
  ];
}

function convexHull(points: Point[]): Point[] {
  if (points.length <= 3) return points;
  const pts = [...points].sort((a, b) => (a.x !== b.x ? a.x - b.x : a.y - b.y));
  const cross = (o: Point, a: Point, b: Point) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

  const lower: Point[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: Point[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function pointLineDistance(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  return Math.abs(dy * p.x - dx * p.y + b.x * a.y - b.y * a.x) / Math.sqrt(lenSq);
}

function douglasPeuckerClosed(hull: Point[], epsilon: number): Point[] {
  if (hull.length <= 4) return hull;
  let idxA = 0;
  let idxB = Math.floor(hull.length / 2);
  let maxD = -1;
  for (let i = 0; i < hull.length; i++) {
    for (let j = i + 1; j < hull.length; j++) {
      const d = (hull[i].x - hull[j].x) ** 2 + (hull[i].y - hull[j].y) ** 2;
      if (d > maxD) {
        maxD = d;
        idxA = i;
        idxB = j;
      }
    }
  }

  const dpChain = (chain: Point[]): Point[] => {
    if (chain.length <= 2) return chain;
    let maxDist = 0;
    let split = 0;
    for (let i = 1; i < chain.length - 1; i++) {
      const d = pointLineDistance(chain[i], chain[0], chain[chain.length - 1]);
      if (d > maxDist) {
        maxDist = d;
        split = i;
      }
    }
    if (maxDist > epsilon) {
      const left = dpChain(chain.slice(0, split + 1));
      const right = dpChain(chain.slice(split));
      return left.slice(0, -1).concat(right);
    }
    return [chain[0], chain[chain.length - 1]];
  };

  const c1: Point[] = [];
  for (let i = idxA; ; i = (i + 1) % hull.length) {
    c1.push(hull[i]);
    if (i === idxB) break;
  }
  const c2: Point[] = [];
  for (let i = idxB; ; i = (i + 1) % hull.length) {
    c2.push(hull[i]);
    if (i === idxA) break;
  }

  const r1 = dpChain(c1);
  const r2 = dpChain(c2);
  return r1.slice(0, -1).concat(r2.slice(0, -1));
}

function bestQuadFromHull(hull: Point[]): [Point, Point, Point, Point] | null {
  if (hull.length < 4) return null;
  if (hull.length === 4) return orderQuadCorners(hull);

  let perimeter = 0;
  for (let i = 0; i < hull.length; i++) {
    const n = hull[(i + 1) % hull.length];
    perimeter += Math.hypot(n.x - hull[i].x, n.y - hull[i].y);
  }

  for (let factor = 0.01; factor <= 0.14; factor += 0.008) {
    const simplified = douglasPeuckerClosed(hull, perimeter * factor);
    if (simplified.length === 4) {
      return orderQuadCorners(simplified);
    }
    if (simplified.length > 4 && simplified.length <= 10) {
      let best: [Point, Point, Point, Point] | null = null;
      let maxA = -1;
      const m = simplified.length;
      for (let a = 0; a < m - 3; a++) {
        for (let b = a + 1; b < m - 2; b++) {
          for (let c = b + 1; c < m - 1; c++) {
            for (let d = c + 1; d < m; d++) {
              const q: [Point, Point, Point, Point] = [
                simplified[a],
                simplified[b],
                simplified[c],
                simplified[d],
              ];
              const area = quadArea(q);
              if (area > maxA) {
                maxA = area;
                best = q;
              }
            }
          }
        }
      }
      if (best) return orderQuadCorners(best);
    }
  }

  let tl = hull[0],
    tr = hull[0],
    br = hull[0],
    bl = hull[0];
  let minSum = Infinity,
    maxDiff = -Infinity,
    maxSum = -Infinity,
    minDiff = Infinity;
  for (const p of hull) {
    const s = p.x + p.y;
    const d = p.x - p.y;
    if (s < minSum) {
      minSum = s;
      tl = p;
    }
    if (d > maxDiff) {
      maxDiff = d;
      tr = p;
    }
    if (s > maxSum) {
      maxSum = s;
      br = p;
    }
    if (d < minDiff) {
      minDiff = d;
      bl = p;
    }
  }
  return orderQuadCorners([tl, tr, br, bl]);
}

function otsuThreshold(hist: Uint32Array, total: number): number {
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let maxVar = 0;
  let threshold = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const varBetween = wB * wF * (mB - mF) * (mB - mF);
    if (varBetween > maxVar) {
      maxVar = varBetween;
      threshold = t;
    }
  }
  return threshold;
}

/**
 * Extract largest bright-paper / high-contrast foreground region quad via Otsu + BFS.
 * Excels on white/cream documents & ID cards placed on darker desks/surfaces,
 * without getting fooled by internal text lines or QR codes.
 */
function detectOtsuPaperQuad(
  blurL: Float32Array,
  w: number,
  h: number
): [Point, Point, Point, Point] | null {
  const n = w * h;
  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) {
    hist[clamp(Math.round(blurL[i]), 0, 255)]++;
  }
  const thresh = otsuThreshold(hist, n);

  // Determine whether document is lighter or darker than background by checking outer 4px border
  let borderSum = 0;
  let borderCount = 0;
  for (let x = 0; x < w; x++) {
    borderSum += blurL[x] + blurL[(h - 1) * w + x];
    borderCount += 2;
  }
  for (let y = 0; y < h; y++) {
    borderSum += blurL[y * w] + blurL[y * w + (w - 1)];
    borderCount += 2;
  }
  const borderMean = borderSum / Math.max(1, borderCount);
  const brightForeground = borderMean < thresh;

  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    mask[i] = brightForeground ? (blurL[i] >= thresh ? 1 : 0) : blurL[i] <= thresh ? 1 : 0;
  }

  // Find largest connected foreground component
  const visited = new Uint8Array(n);
  const stack = new Int32Array(n);
  let bestBoundary: Point[] = [];
  let bestCount = 0;

  for (let y = 0; y < h; y++) {
    const r = y * w;
    for (let x = 0; x < w; x++) {
      const start = r + x;
      if (!mask[start] || visited[start]) continue;

      let sp = 0;
      stack[sp++] = start;
      visited[start] = 1;
      let count = 0;
      const boundary: Point[] = [];

      while (sp > 0) {
        const idx = stack[--sp];
        count++;
        const px = idx % w;
        const py = (idx - px) / w;

        const isBoundary =
          px === 0 ||
          px === w - 1 ||
          py === 0 ||
          py === h - 1 ||
          !mask[idx - 1] ||
          !mask[idx + 1] ||
          !mask[idx - w] ||
          !mask[idx + w];
        if (isBoundary) boundary.push({ x: px, y: py });

        if (px > 0 && mask[idx - 1] && !visited[idx - 1]) {
          visited[idx - 1] = 1;
          stack[sp++] = idx - 1;
        }
        if (px < w - 1 && mask[idx + 1] && !visited[idx + 1]) {
          visited[idx + 1] = 1;
          stack[sp++] = idx + 1;
        }
        if (py > 0 && mask[idx - w] && !visited[idx - w]) {
          visited[idx - w] = 1;
          stack[sp++] = idx - w;
        }
        if (py < h - 1 && mask[idx + w] && !visited[idx + w]) {
          visited[idx + w] = 1;
          stack[sp++] = idx + w;
        }
      }

      if (count > bestCount && count >= n * 0.08 && count <= n * 0.94) {
        bestCount = count;
        bestBoundary = boundary;
      }
    }
  }

  if (bestBoundary.length < 30) return null;
  const hull = convexHull(bestBoundary);
  const quad = bestQuadFromHull(hull);
  if (!quad || !hasReasonableQuadAngles(quad)) return null;
  return quad;
}

/**
 * Dual-signal Document Corner Detector:
 * Combines Otsu Foreground Paper Segmentation + Multi-Channel Canny Contour Quads,
 * scoring candidates by gradient edge alignment and geometric rectangularity.
 */
function detectDocumentCorners(
  rgba: Uint8ClampedArray,
  srcW: number,
  srcH: number
): [Point, Point, Point, Point] {
  const targetMax = 380;
  const scale = Math.min(1, targetMax / Math.max(srcW, srcH));
  const w = Math.max(48, Math.round(srcW * scale));
  const h = Math.max(48, Math.round(srcH * scale));
  const n = w * h;

  const rCh = new Float32Array(n);
  const gCh = new Float32Array(n);
  const bCh = new Float32Array(n);
  const lum = new Float32Array(n);

  for (let y = 0; y < h; y++) {
    const sy = Math.min(srcH - 1, Math.floor(y / scale));
    const srcRow = sy * srcW;
    const dstRow = y * w;
    for (let x = 0; x < w; x++) {
      const sx = Math.min(srcW - 1, Math.floor(x / scale));
      const idx = (srcRow + sx) * 4;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];
      const o = dstRow + x;
      rCh[o] = r;
      gCh[o] = g;
      bCh[o] = b;
      lum[o] = 0.299 * r + 0.587 * g + 0.114 * b;
    }
  }

  // Separable 5x5 Gaussian blur on luminance
  const tmp = new Float32Array(n);
  const blur = new Float32Array(n);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const xm2 = Math.max(0, x - 2);
      const xm1 = Math.max(0, x - 1);
      const xp1 = Math.min(w - 1, x + 1);
      const xp2 = Math.min(w - 1, x + 2);
      tmp[row + x] =
        (lum[row + xm2] +
          4 * lum[row + xm1] +
          6 * lum[row + x] +
          4 * lum[row + xp1] +
          lum[row + xp2]) *
        0.0625;
    }
  }
  for (let y = 0; y < h; y++) {
    const ym2 = Math.max(0, y - 2) * w;
    const ym1 = Math.max(0, y - 1) * w;
    const y0 = y * w;
    const yp1 = Math.min(h - 1, y + 1) * w;
    const yp2 = Math.min(h - 1, y + 2) * w;
    for (let x = 0; x < w; x++) {
      blur[y0 + x] =
        (tmp[ym2 + x] + 4 * tmp[ym1 + x] + 6 * tmp[y0 + x] + 4 * tmp[yp1 + x] + tmp[yp2 + x]) *
        0.0625;
    }
  }

  // Color-aware Sobel gradient magnitude + direction
  const mag = new Float32Array(n);
  const dir = new Uint8Array(n);
  for (let y = 1; y < h - 1; y++) {
    const r = y * w;
    for (let x = 1; x < w - 1; x++) {
      const i = r + x;
      const gxL =
        -blur[i - w - 1] +
        blur[i - w + 1] -
        2 * blur[i - 1] +
        2 * blur[i + 1] -
        blur[i + w - 1] +
        blur[i + w + 1];
      const gyL =
        -blur[i - w - 1] -
        2 * blur[i - w] -
        blur[i - w + 1] +
        blur[i + w - 1] +
        2 * blur[i + w] +
        blur[i + w + 1];

      const gxR = -rCh[i - 1] + rCh[i + 1];
      const gyR = -rCh[i - w] + rCh[i + w];
      const gxG = -gCh[i - 1] + gCh[i + 1];
      const gyG = -gCh[i - w] + gCh[i + w];
      const gxB = -bCh[i - 1] + bCh[i + 1];
      const gyB = -bCh[i - w] + bCh[i + w];

      const mL = Math.hypot(gxL, gyL);
      const mC = Math.max(Math.hypot(gxR, gyR), Math.hypot(gxG, gyG), Math.hypot(gxB, gyB)) * 1.6;
      mag[i] = Math.max(mL, mC);

      let angle = (Math.atan2(gyL, gxL) * 180) / Math.PI;
      if (angle < 0) angle += 180;
      if (angle < 22.5 || angle >= 157.5) dir[i] = 0;
      else if (angle < 67.5) dir[i] = 1;
      else if (angle < 112.5) dir[i] = 2;
      else dir[i] = 3;
    }
  }

  // Non-Maximum Suppression
  const nms = new Float32Array(n);
  let maxNms = 0;
  for (let y = 2; y < h - 2; y++) {
    const r = y * w;
    for (let x = 2; x < w - 2; x++) {
      const i = r + x;
      const m = mag[i];
      if (m < 14) continue;
      let m1 = 0,
        m2 = 0;
      const d = dir[i];
      if (d === 0) {
        m1 = mag[i - 1];
        m2 = mag[i + 1];
      } else if (d === 1) {
        m1 = mag[i - w + 1];
        m2 = mag[i + w - 1];
      } else if (d === 2) {
        m1 = mag[i - w];
        m2 = mag[i + w];
      } else {
        m1 = mag[i - w - 1];
        m2 = mag[i + w + 1];
      }
      if (m >= m1 && m >= m2) {
        nms[i] = m;
        if (m > maxNms) maxNms = m;
      }
    }
  }

  // Adaptive Hysteresis
  const hist = new Uint32Array(256);
  let nonZeroCount = 0;
  for (let i = 0; i < n; i++) {
    if (nms[i] > 0 && maxNms > 0) {
      hist[Math.min(255, Math.floor((nms[i] / maxNms) * 255))]++;
      nonZeroCount++;
    }
  }
  const strongTarget = Math.max(40, Math.floor(nonZeroCount * 0.2));
  let acc = 0;
  let highBin = 72;
  for (let b = 255; b >= 12; b--) {
    acc += hist[b];
    if (acc >= strongTarget) {
      highBin = b;
      break;
    }
  }
  const highThresh = Math.max(26, (highBin / 255) * (maxNms || 1));
  const lowThresh = highThresh * 0.42;

  const edges = new Uint8Array(n);
  const stack = new Int32Array(n);
  let sp = 0;
  for (let i = 0; i < n; i++) {
    if (nms[i] >= highThresh) {
      edges[i] = 2;
      stack[sp++] = i;
    } else if (nms[i] >= lowThresh) {
      edges[i] = 1;
    }
  }
  while (sp > 0) {
    const idx = stack[--sp];
    const x = idx % w;
    const y = (idx - x) / w;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = y + dy;
      if (ny < 1 || ny >= h - 1) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        if (nx < 1 || nx >= w - 1) continue;
        const ni = ny * w + nx;
        if (edges[ni] === 1) {
          edges[ni] = 2;
          stack[sp++] = ni;
        }
      }
    }
  }

  const dilated = new Uint8Array(n);
  for (let y = 1; y < h - 1; y++) {
    const r = y * w;
    for (let x = 1; x < w - 1; x++) {
      const i = r + x;
      if (edges[i] === 2) {
        dilated[i] = 1;
        dilated[i - 1] = 1;
        dilated[i + 1] = 1;
        dilated[i - w] = 1;
        dilated[i + w] = 1;
      }
    }
  }

  const scoreCandidate = (quad: [Point, Point, Point, Point], bonus = 1): number => {
    if (!hasReasonableQuadAngles(quad)) return -1;
    const area = quadArea(quad);
    if (area < n * 0.08 || area > n * 0.96) return -1;

    let edgeSupport = 0;
    let samples = 0;
    for (let eIdx = 0; eIdx < 4; eIdx++) {
      const a = quad[eIdx];
      const b = quad[(eIdx + 1) % 4];
      for (let t = 0.06; t <= 0.94; t += 0.05) {
        const sx = Math.round(a.x + (b.x - a.x) * t);
        const sy = Math.round(a.y + (b.y - a.y) * t);
        samples++;
        let hit = false;
        for (let oy = -2; oy <= 2 && !hit; oy++) {
          for (let ox = -2; ox <= 2; ox++) {
            const cx = clamp(sx + ox, 0, w - 1);
            const cy = clamp(sy + oy, 0, h - 1);
            if (dilated[cy * w + cx]) {
              hit = true;
              break;
            }
          }
        }
        if (hit) edgeSupport++;
      }
    }

    const supportRatio = samples > 0 ? edgeSupport / samples : 0;
    if (supportRatio < 0.22) return -1;
    return area * (0.4 + supportRatio * 1.6) * bonus;
  };

  let bestQuad: [Point, Point, Point, Point] | null = null;
  let bestScore = -1;

  // Candidate 1: Otsu Foreground Paper Segmentation (very strong on dark-desk documents)
  const otsuQuad = detectOtsuPaperQuad(blur, w, h);
  if (otsuQuad) {
    const s = scoreCandidate(otsuQuad, 1.35);
    if (s > bestScore) {
      bestScore = s;
      bestQuad = otsuQuad;
    }
  }

  // Candidate 2: Canny Connected Component Contours
  const visited = new Uint8Array(n);
  const compStack = new Int32Array(n);
  for (let y = 1; y < h - 1; y++) {
    const r = y * w;
    for (let x = 1; x < w - 1; x++) {
      const start = r + x;
      if (!dilated[start] || visited[start]) continue;

      let csp = 0;
      compStack[csp++] = start;
      visited[start] = 1;
      const pts: Point[] = [];

      while (csp > 0) {
        const idx = compStack[--csp];
        const px = idx % w;
        const py = (idx - px) / w;
        if (pts.length < 1800 || (px + py) % 2 === 0) {
          pts.push({ x: px, y: py });
        }
        for (let dy = -1; dy <= 1; dy++) {
          const ny = py + dy;
          if (ny < 1 || ny >= h - 1) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = px + dx;
            if (nx < 1 || nx >= w - 1) continue;
            const ni = ny * w + nx;
            if (dilated[ni] && !visited[ni]) {
              visited[ni] = 1;
              compStack[csp++] = ni;
            }
          }
        }
      }

      if (pts.length < 40) continue;
      const hull = convexHull(pts);
      const quad = bestQuadFromHull(hull);
      if (!quad) continue;
      const s = scoreCandidate(quad, 1.0);
      if (s > bestScore) {
        bestScore = s;
        bestQuad = quad;
      }
    }
  }

  if (!bestQuad) {
    return [
      { x: 0.05, y: 0.05 },
      { x: 0.95, y: 0.05 },
      { x: 0.95, y: 0.95 },
      { x: 0.05, y: 0.95 },
    ];
  }

  return [
    { x: clamp(bestQuad[0].x / w, 0.01, 0.99), y: clamp(bestQuad[0].y / h, 0.01, 0.99) },
    { x: clamp(bestQuad[1].x / w, 0.01, 0.99), y: clamp(bestQuad[1].y / h, 0.01, 0.99) },
    { x: clamp(bestQuad[2].x / w, 0.01, 0.99), y: clamp(bestQuad[2].y / h, 0.01, 0.99) },
    { x: clamp(bestQuad[3].x / w, 0.01, 0.99), y: clamp(bestQuad[3].y / h, 0.01, 0.99) },
  ];
}

function computeHomography(
  dstPts: [Point, Point, Point, Point],
  srcPts: [Point, Point, Point, Point]
): Float64Array {
  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const u = dstPts[i].x;
    const v = dstPts[i].y;
    const x = srcPts[i].x;
    const y = srcPts[i].y;
    A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]);
    b.push(x);
    A.push([0, 0, 0, u, v, 1, -u * y, -v * y]);
    b.push(y);
  }

  const n = 8;
  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(A[col][col]);
    for (let row = col + 1; row < n; row++) {
      const val = Math.abs(A[row][col]);
      if (val > maxVal) {
        maxVal = val;
        pivotRow = row;
      }
    }
    if (pivotRow !== col) {
      [A[col], A[pivotRow]] = [A[pivotRow], A[col]];
      [b[col], b[pivotRow]] = [b[pivotRow], b[col]];
    }
    const diag = A[col][col] || 1e-12;
    for (let row = col + 1; row < n; row++) {
      const factor = A[row][col] / diag;
      if (factor === 0) continue;
      for (let k = col; k < n; k++) {
        A[row][k] -= factor * A[col][k];
      }
      b[row] -= factor * b[col];
    }
  }

  const h = new Float64Array(9);
  h[8] = 1;
  for (let row = n - 1; row >= 0; row--) {
    let sum = b[row];
    for (let k = row + 1; k < n; k++) {
      sum -= A[row][k] * h[k];
    }
    h[row] = sum / (A[row][row] || 1e-12);
  }
  return h;
}

function applyScanFilter(rgba: Uint8ClampedArray, w: number, h: number, filter: FilterMode): void {
  if (filter === 'original') return;
  const total = w * h;

  if (filter === 'grayscale') {
    for (let i = 0; i < total; i++) {
      const p = i * 4;
      const lum = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
      const adj = clamp((lum - 128) * 1.28 + 135, 0, 255);
      rgba[p] = adj;
      rgba[p + 1] = adj;
      rgba[p + 2] = adj;
    }
    return;
  }

  if (filter === 'magic') {
    let pLow = 20;
    let pHigh = 240;
    const hist = new Uint32Array(256);
    for (let i = 0; i < total; i++) {
      const p = i * 4;
      const lum = Math.round(0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2]);
      hist[clamp(lum, 0, 255)]++;
    }
    let count = 0;
    for (let b = 0; b < 256; b++) {
      count += hist[b];
      if (count >= total * 0.02) {
        pLow = b;
        break;
      }
    }
    count = 0;
    for (let b = 255; b >= 0; b--) {
      count += hist[b];
      if (count >= total * 0.08) {
        pHigh = b;
        break;
      }
    }
    const span = Math.max(30, pHigh - pLow);
    const scale = 255 / span;

    for (let i = 0; i < total; i++) {
      const p = i * 4;
      const r = clamp((rgba[p] - pLow) * scale, 0, 255);
      const g = clamp((rgba[p + 1] - pLow) * scale, 0, 255);
      const b = clamp((rgba[p + 2] - pLow) * scale, 0, 255);
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const satBoost = lum > 205 ? 1.0 : 1.18;
      rgba[p] = clamp(lum + (r - lum) * satBoost, 0, 255);
      rgba[p + 1] = clamp(lum + (g - lum) * satBoost, 0, 255);
      rgba[p + 2] = clamp(lum + (b - lum) * satBoost, 0, 255);
    }
    return;
  }

  const stride = w + 1;
  const integral = new Float64Array(stride * (h + 1));

  for (let y = 1; y <= h; y++) {
    let rowSum = 0;
    const srcRow = (y - 1) * w;
    const intRow = y * stride;
    const prevIntRow = (y - 1) * stride;
    for (let x = 1; x <= w; x++) {
      const p = (srcRow + (x - 1)) * 4;
      const lum = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
      rowSum += lum;
      integral[intRow + x] = integral[prevIntRow + x] + rowSum;
    }
  }

  const radius = Math.max(10, Math.round(Math.min(w, h) * 0.035));
  const bias = 0.88;

  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h - 1, y + radius);
    const r0 = y0 * stride;
    const r1 = (y1 + 1) * stride;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum =
        integral[r1 + x1 + 1] - integral[r0 + x1 + 1] - integral[r1 + x0] + integral[r0 + x0];
      const localMean = sum / area;

      const p = (row + x) * 4;
      const lum = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
      const val = lum < localMean * bias ? 18 : 255;
      rgba[p] = val;
      rgba[p + 1] = val;
      rgba[p + 2] = val;
    }
  }
}

function warpDocument(
  srcRgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  normCorners: [Point, Point, Point, Point],
  filter: FilterMode
): { width: number; height: number; buffer: ArrayBuffer } {
  const srcPts: [Point, Point, Point, Point] = [
    { x: normCorners[0].x * srcW, y: normCorners[0].y * srcH },
    { x: normCorners[1].x * srcW, y: normCorners[1].y * srcH },
    { x: normCorners[2].x * srcW, y: normCorners[2].y * srcH },
    { x: normCorners[3].x * srcW, y: normCorners[3].y * srcH },
  ];

  const topW = Math.hypot(srcPts[1].x - srcPts[0].x, srcPts[1].y - srcPts[0].y);
  const botW = Math.hypot(srcPts[2].x - srcPts[3].x, srcPts[2].y - srcPts[3].y);
  const leftH = Math.hypot(srcPts[3].x - srcPts[0].x, srcPts[3].y - srcPts[0].y);
  const rightH = Math.hypot(srcPts[2].x - srcPts[1].x, srcPts[2].y - srcPts[1].y);

  let dstW = Math.max(64, Math.round((topW + botW) * 0.5));
  let dstH = Math.max(64, Math.round((leftH + rightH) * 0.5));

  const maxDim = 1800;
  if (Math.max(dstW, dstH) > maxDim) {
    const ratio = maxDim / Math.max(dstW, dstH);
    dstW = Math.round(dstW * ratio);
    dstH = Math.round(dstH * ratio);
  }

  const dstPts: [Point, Point, Point, Point] = [
    { x: 0, y: 0 },
    { x: dstW - 1, y: 0 },
    { x: dstW - 1, y: dstH - 1 },
    { x: 0, y: dstH - 1 },
  ];

  const H = computeHomography(dstPts, srcPts);
  const out = new Uint8ClampedArray(dstW * dstH * 4);

  const h0 = H[0],
    h1 = H[1],
    h2 = H[2],
    h3 = H[3],
    h4 = H[4],
    h5 = H[5],
    h6 = H[6],
    h7 = H[7],
    h8 = H[8];

  for (let y = 0; y < dstH; y++) {
    const rowOut = y * dstW;
    const h1y2 = h1 * y + h2;
    const h4y5 = h4 * y + h5;
    const h7y8 = h7 * y + h8;

    for (let x = 0; x < dstW; x++) {
      const denom = h6 * x + h7y8;
      const sx = (h0 * x + h1y2) / denom;
      const sy = (h3 * x + h4y5) / denom;

      const x0 = clamp(Math.floor(sx), 0, srcW - 1);
      const y0 = clamp(Math.floor(sy), 0, srcH - 1);
      const x1 = Math.min(srcW - 1, x0 + 1);
      const y1 = Math.min(srcH - 1, y0 + 1);

      const fx = sx - x0;
      const fy = sy - y0;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const i00 = (y0 * srcW + x0) * 4;
      const i10 = (y0 * srcW + x1) * 4;
      const i01 = (y1 * srcW + x0) * 4;
      const i11 = (y1 * srcW + x1) * 4;

      const o = (rowOut + x) * 4;
      out[o] = srcRgba[i00] * w00 + srcRgba[i10] * w10 + srcRgba[i01] * w01 + srcRgba[i11] * w11;
      out[o + 1] =
        srcRgba[i00 + 1] * w00 +
        srcRgba[i10 + 1] * w10 +
        srcRgba[i01 + 1] * w01 +
        srcRgba[i11 + 1] * w11;
      out[o + 2] =
        srcRgba[i00 + 2] * w00 +
        srcRgba[i10 + 2] * w10 +
        srcRgba[i01 + 2] * w01 +
        srcRgba[i11 + 2] * w11;
      out[o + 3] = 255;
    }
  }

  applyScanFilter(out, dstW, dstH, filter);
  return { width: dstW, height: dstH, buffer: out.buffer };
}

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const t0 = performance.now();
  const msg = e.data;

  if (msg.type === 'detect') {
    const rgba = new Uint8ClampedArray(msg.buffer);
    const corners = detectDocumentCorners(rgba, msg.width, msg.height);
    self.postMessage({
      type: 'detect_result',
      id: msg.id,
      corners,
      processingMs: Math.round(performance.now() - t0),
    });
    return;
  }

  if (msg.type === 'warp') {
    const rgba = new Uint8ClampedArray(msg.buffer);
    const res = warpDocument(rgba, msg.width, msg.height, msg.corners, msg.filter);
    self.postMessage(
      {
        type: 'warp_result',
        id: msg.id,
        width: res.width,
        height: res.height,
        buffer: res.buffer,
        processingMs: Math.round(performance.now() - t0),
      },
      [res.buffer]
    );
  }
};
