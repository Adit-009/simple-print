import { ArrowUpCircle, Bell, Loader2, X } from 'lucide-react';
import { usePrintStore } from '../store/usePrintStore';
import { runOneClickAppUpdate } from '../utils/appUpdater';

/**
 * Rendered ONLY while connected to the internet so offline usage stays clean.
 * Displays a compact update notification and triggers 1-click app update directly.
 */
export function UpdateNotification() {
  const {
    isOnline,
    appVersion,
    availableUpdate,
    updateBannerDismissed,
    isUpdatingApp,
    updateNotice,
    dismissUpdateBanner,
  } = usePrintStore();

  // Never show update popup offline, or on startup when no update is available
  if (!isOnline) return null;
  const shouldShow =
    (availableUpdate !== null && !updateBannerDismissed) ||
    isUpdatingApp ||
    updateNotice !== null;
  if (!shouldShow) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 right-4 z-50 w-[min(360px,calc(100vw-2rem))] rounded-2xl border border-blue-200 bg-white/95 p-3.5 shadow-xl backdrop-blur-md"
    >
      <div className="flex items-start gap-2.5">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white">
          {isUpdatingApp ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Bell className="h-4 w-4" />
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-extrabold text-[#0D0F14]">
              {availableUpdate
                ? `Update Available (v${availableUpdate.version})`
                : `Simple Print v${appVersion}`}
            </p>
            {!isUpdatingApp && (
              <button
                type="button"
                onClick={dismissUpdateBanner}
                aria-label="Dismiss update notification"
                className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-100 hover:text-[#0D0F14]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <p className="mt-0.5 text-[11px] leading-snug text-slate-600">
            {updateNotice
              ? updateNotice
              : availableUpdate?.notes ||
                'Connected to internet. Click Update to get the latest version.'}
          </p>

          {(availableUpdate !== null || isUpdatingApp) && (
            <div className="mt-2.5 flex items-center gap-2">
              <button
                type="button"
                disabled={isUpdatingApp}
                onClick={() => void runOneClickAppUpdate()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-1.5 text-[11px] font-extrabold text-white transition hover:bg-blue-700 disabled:opacity-50"
              >
                {isUpdatingApp ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ArrowUpCircle className="h-3.5 w-3.5" />
                )}
                {isUpdatingApp ? 'Updating...' : 'Update Now'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
