/// <reference lib="webworker" />
/** Background-thread worker running @imgly/background-removal without blocking UI. */
import { preload, removeBackground, type Config } from '@imgly/background-removal';

let modelPreloaded = false;

const FAST_BG_CONFIG: Config = {
  model: 'isnet_quint8',
  device: 'cpu',
  proxyToWorker: false,
  rescale: false,
  output: { format: 'image/x-rgba8', quality: 0.9 },
};

type BgWorkerRequest =
  | { type: 'preload' }
  | { type: 'remove'; id: string; blob: Blob };

self.onmessage = async (event: MessageEvent<BgWorkerRequest>) => {
  const msg = event.data;

  if (msg.type === 'preload') {
    if (modelPreloaded) return;
    modelPreloaded = true;
    try {
      await preload(FAST_BG_CONFIG);
    } catch {
      modelPreloaded = false;
    }
    return;
  }

  if (msg.type === 'remove') {
    const { id, blob } = msg;
    try {
      self.postMessage({
        type: 'progress',
        id,
        label: 'Initializing fast AI cutout (@imgly)...',
        pct: 12,
      });

      const outBlob = await removeBackground(blob, {
        ...FAST_BG_CONFIG,
        progress: (key: string, current: number, total: number) => {
          if (!total) return;
          const pct = Math.min(92, Math.max(15, Math.round((current / total) * 100)));
          const niceLabel = key.includes('fetch')
            ? 'Loading AI cutout model (cached locally)...'
            : 'Removing portrait background...';
          self.postMessage({ type: 'progress', id, label: niceLabel, pct });
        },
      });

      // Extract alpha channel directly from raw RGBA8 buffer (avoids slow worker PNG encode/decode)
      const mimeParts = outBlob.type.split(';');
      const wParam = mimeParts.find((p) => p.trim().startsWith('width='));
      const hParam = mimeParts.find((p) => p.trim().startsWith('height='));
      const maskW = wParam ? parseInt(wParam.split('=')[1], 10) : 1024;
      const maskH = hParam ? parseInt(hParam.split('=')[1], 10) : 1024;

      const rgba = new Uint8Array(await outBlob.arrayBuffer());
      const pixelCount = maskW * maskH;
      const alpha = new Uint8Array(pixelCount);
      for (let i = 0; i < pixelCount; i++) {
        alpha[i] = rgba[i * 4 + 3];
      }

      self.postMessage(
        { type: 'done', id, width: maskW, height: maskH, alphaBuffer: alpha.buffer },
        [alpha.buffer]
      );
    } catch (err) {
      self.postMessage({
        type: 'error',
        id,
        message: err instanceof Error ? err.message : 'Background removal failed',
      });
    }
  }
};
