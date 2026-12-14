import { RELEASE_MANIFEST_URL } from '../constants/updateConfig';
import { usePrintStore } from '../store/usePrintStore';
import {
  isTauriDesktop,
  nativeCheckInternetConnected,
  nativeDownloadAndInstallUpdate,
  nativeFetchRemoteManifest,
  nativeGetAppUpdateInfo,
} from './platformBridge';

export interface RemoteReleaseManifest {
  version: string;
  notes?: string;
  downloadUrl: string;
  sha256?: string;
}

export function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => Number(n) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => Number(n) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

async function fetchManifest(): Promise<RemoteReleaseManifest | null> {
  if (!RELEASE_MANIFEST_URL) return null;
  const raw = isTauriDesktop()
    ? await nativeFetchRemoteManifest(RELEASE_MANIFEST_URL)
    : await (await fetch(RELEASE_MANIFEST_URL)).text();
  const parsed = JSON.parse(raw) as Partial<RemoteReleaseManifest>;
  if (!parsed.version || !parsed.downloadUrl) return null;
  return {
    version: String(parsed.version),
    downloadUrl: String(parsed.downloadUrl),
    notes: parsed.notes ? String(parsed.notes) : undefined,
    sha256: parsed.sha256 ? String(parsed.sha256) : undefined,
  };
}

export async function refreshOnlineUpdateState(): Promise<void> {
  const store = usePrintStore.getState();
  const info = await nativeGetAppUpdateInfo();
  store.setAppVersion(info.currentVersion);

  const online = await nativeCheckInternetConnected();
  store.setOnlineState(online);
  if (!online) return;

  if (!RELEASE_MANIFEST_URL) return;

  try {
    const manifest = await fetchManifest();
    if (manifest && compareSemver(manifest.version, info.currentVersion) > 0) {
      store.setAvailableUpdate(manifest);
    } else {
      store.setAvailableUpdate(null);
    }
  } catch {
    // Release check failed quietly; keep app responsive
  }
}

export async function runOneClickAppUpdate(): Promise<void> {
  const store = usePrintStore.getState();
  if (store.isUpdatingApp) return;

  const online = await nativeCheckInternetConnected();
  store.setOnlineState(online);
  if (!online) return;

  store.setIsUpdatingApp(true);
  store.setUpdateNotice('Checking for latest update...');

  try {
    let target = store.availableUpdate;
    if (!target && RELEASE_MANIFEST_URL) {
      const fresh = await fetchManifest();
      if (fresh && compareSemver(fresh.version, store.appVersion) > 0) {
        target = fresh;
        store.setAvailableUpdate(fresh);
      }
    }

    if (!target) {
      const msg = RELEASE_MANIFEST_URL
        ? `Simple Print v${store.appVersion} is already up to date.`
        : `No new release published yet (v${store.appVersion}).`;
      store.setUpdateNotice(msg);
      store.setIsUpdatingApp(false);
      setTimeout(() => {
        if (usePrintStore.getState().updateNotice === msg) {
          usePrintStore.getState().setUpdateNotice(null);
        }
      }, 3500);
      return;
    }

    store.setUpdateNotice(`Downloading v${target.version} & installing update...`);
    if (isTauriDesktop()) {
      await nativeDownloadAndInstallUpdate(
        target.downloadUrl,
        target.sha256 ?? null,
        true
      );
      store.setUpdateNotice(`Installing v${target.version} and restarting Simple Print...`);
    } else {
      window.open(target.downloadUrl, '_blank', 'noopener,noreferrer');
      store.setIsUpdatingApp(false);
    }
  } catch (err) {
    store.setUpdateNotice(
      err instanceof Error ? err.message : 'Unable to complete update right now.'
    );
    store.setIsUpdatingApp(false);
  }
}
