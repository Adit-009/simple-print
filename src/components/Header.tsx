import {
  ArrowUpCircle,
  CreditCard,
  FileText,
  Grid2x2,
  Loader2,
  Printer,
  UserSquare2,
} from 'lucide-react';
import { usePrintStore } from '../store/usePrintStore';
import type { AppStudioMode } from '../types/print';
import { runOneClickAppUpdate } from '../utils/appUpdater';

const STUDIO_TABS: Array<{
  id: AppStudioMode;
  label: string;
  icon: typeof FileText;
}> = [
  { id: 'documents', label: 'Documents', icon: FileText },
  { id: 'passport', label: 'Passport Photo', icon: UserSquare2 },
  { id: 'id-card', label: 'ID Card', icon: CreditCard },
  { id: 'collage', label: 'Collage', icon: Grid2x2 },
];

export function Header() {
  const {
    studioMode,
    setStudioMode,
    isOnline,
    availableUpdate,
    isUpdatingApp,
  } = usePrintStore();

  return (
    <header className="sticky top-0 z-30 border-b border-black/[0.08] bg-white/95 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2.5 px-3 py-2.5 sm:px-6">
        {/* Brand */}
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0D0F14] text-white shadow-xs">
            <Printer className="h-4 w-4" />
          </div>
          <div>
            <span className="text-base font-extrabold tracking-tight text-[#0D0F14]">
              Simple Print
            </span>
            <p className="hidden text-[11px] text-slate-500 sm:block">
              Fast Document, Passport &amp; ID Printing
            </p>
          </div>
        </div>

        {/* Update Button (only shown when online and an update is available or installing) */}
        {isOnline && (availableUpdate !== null || isUpdatingApp) && (
          <div className="flex items-center gap-2 sm:order-3">
            <button
              type="button"
              disabled={isUpdatingApp}
              onClick={() => void runOneClickAppUpdate()}
              title="Click to update Simple Print"
              className="relative inline-flex items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50/85 px-3 py-2 text-xs font-bold text-blue-800 transition hover:bg-blue-100 disabled:opacity-50"
            >
              {availableUpdate && (
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-blue-500 opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-blue-600" />
                </span>
              )}
              {isUpdatingApp ? (
                <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
              ) : (
                <ArrowUpCircle className="h-4 w-4 text-blue-600" />
              )}
              <span>
                {isUpdatingApp
                  ? 'Updating...'
                  : `Update v${availableUpdate!.version}`}
              </span>
            </button>
          </div>
        )}

        {/* Studio Switcher Tabs (scrollable cleanly on small phones) */}
        <nav
          aria-label="Studio Modes"
          className="order-3 flex w-full items-center gap-1 overflow-x-auto rounded-2xl bg-[#F4F3EF] p-1 sm:order-2 sm:w-auto"
        >
          {STUDIO_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = studioMode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStudioMode(tab.id)}
                className={`inline-flex flex-1 shrink-0 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition-all sm:flex-none ${
                  active
                    ? 'bg-white text-[#0D0F14] shadow-xs'
                    : 'text-slate-600 hover:text-[#0D0F14]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span className="whitespace-nowrap">{tab.label}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
