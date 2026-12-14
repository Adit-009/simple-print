import { FileText, UploadCloud, UserSquare2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { CollageStudioView } from './components/CollageStudioView';
import { DocumentStudioView } from './components/DocumentStudioView';
import { Header } from './components/Header';
import { IdCardStudioView } from './components/IdCardStudioView';
import { PassportStudioView } from './components/PassportStudioView';
import { PrintDialogModal } from './components/PrintDialogModal';
import { UpdateNotification } from './components/UpdateNotification';
import { usePrintStore } from './store/usePrintStore';
import { refreshOnlineUpdateState } from './utils/appUpdater';
import { extractFilesFromClipboard } from './utils/imageProcessing';
import {
  isTauriDesktop,
  nativeReadClipboardFiles,
  subscribeNativeFileDrop,
} from './utils/platformBridge';

export function App() {
  const {
    studioMode,
    enqueueGlobalFiles,
    globalRouteNotice,
    setGlobalRouteNotice,
  } = usePrintStore();

  const [isGlobalDragOver, setIsGlobalDragOver] = useState(false);
  const dragCounterRef = useRef(0);

  // Monitor internet connectivity cleanly so Update button + notification show ONLY while online
  useEffect(() => {
    void refreshOnlineUpdateState();
    const onOnlineChange = () => {
      void refreshOnlineUpdateState();
    };
    window.addEventListener('online', onOnlineChange);
    window.addEventListener('offline', onOnlineChange);
    const poll = window.setInterval(onOnlineChange, 30000);
    return () => {
      window.removeEventListener('online', onOnlineChange);
      window.removeEventListener('offline', onOnlineChange);
      window.clearInterval(poll);
    };
  }, []);

  useEffect(() => {
    if (!globalRouteNotice) return;
    const t = setTimeout(() => setGlobalRouteNotice(null), 3000);
    return () => clearTimeout(t);
  }, [globalRouteNotice, setGlobalRouteNotice]);

  // Global Ctrl+V / Cmd+V routing: documents -> Document Printing, photos -> Passport Photo Studio
  useEffect(() => {
    const onPaste = async (e: ClipboardEvent) => {
      let pastedFiles = extractFilesFromClipboard(e.clipboardData);
      if (pastedFiles.length === 0 && isTauriDesktop()) {
        const native = await nativeReadClipboardFiles();
        if (native && native.length > 0) pastedFiles = native;
      }
      if (pastedFiles.length === 0) return;

      const hasDocs = pastedFiles.some(
        (f) => f.type === 'application/pdf' || /\.(pdf|docx?|txt|rtf)$/i.test(f.name)
      );
      if ((studioMode === 'id-card' || studioMode === 'collage') && !hasDocs) {
        return;
      }

      e.preventDefault();
      enqueueGlobalFiles(pastedFiles);
    };

    const listener = (e: ClipboardEvent) => {
      void onPaste(e);
    };
    window.addEventListener('paste', listener);
    return () => window.removeEventListener('paste', listener);
  }, [enqueueGlobalFiles, studioMode]);

  // Native desktop Windows Explorer Drag & Drop integration via Tauri v2
  useEffect(() => {
    let cleanup = () => {};
    void subscribeNativeFileDrop(enqueueGlobalFiles, setIsGlobalDragOver).then((unlisten) => {
      cleanup = unlisten;
    });
    return () => cleanup();
  }, [enqueueGlobalFiles]);

  return (
    <div
      onDragEnter={(e) => {
        if (!e.dataTransfer?.types?.includes('Files')) return;
        e.preventDefault();
        dragCounterRef.current += 1;
        setIsGlobalDragOver(true);
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer?.types?.includes('Files')) return;
        e.preventDefault();
        if (!isGlobalDragOver) setIsGlobalDragOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.dataTransfer?.types?.includes('Files')) return;
        dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
        if (dragCounterRef.current === 0) setIsGlobalDragOver(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer?.files?.length) return;
        e.preventDefault();
        dragCounterRef.current = 0;
        setIsGlobalDragOver(false);
        const dropped = Array.from(e.dataTransfer.files);
        if (dropped.length > 0) {
          enqueueGlobalFiles(dropped);
        }
      }}
      className="relative min-h-screen bg-[#F4F3EF] text-[#0D0F14]"
    >
      <Header />

      {globalRouteNotice && (
        <div className="pointer-events-none fixed bottom-5 left-1/2 z-50 -translate-x-1/2">
          <div className="rounded-full bg-[#0D0F14] px-4 py-2 text-xs font-bold text-white shadow-lg">
            {globalRouteNotice}
          </div>
        </div>
      )}

      {isGlobalDragOver && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-[#0D0F14]/35 p-6 backdrop-blur-[2px]">
          <div className="max-w-md rounded-3xl border-2 border-dashed border-blue-500 bg-white px-7 py-6 text-center shadow-2xl">
            <UploadCloud className="mx-auto mb-2.5 h-10 w-10 text-blue-600" />
            <p className="text-sm font-extrabold text-[#0D0F14]">
              Drop Anywhere to Open in the Right Studio
            </p>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-[11px] font-bold">
              <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-3 py-1 text-blue-800">
                <UserSquare2 className="h-3.5 w-3.5" />
                Photo → Passport Studio
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-3 py-1 text-emerald-800">
                <FileText className="h-3.5 w-3.5" />
                PDF / Doc → Document Print
              </span>
            </div>
          </div>
        </div>
      )}

      <main>
        <div className={studioMode === 'documents' ? 'block' : 'hidden'}>
          <DocumentStudioView />
        </div>
        <div className={studioMode === 'passport' ? 'block' : 'hidden'}>
          <PassportStudioView />
        </div>
        {studioMode === 'id-card' && <IdCardStudioView />}
        {studioMode === 'collage' && <CollageStudioView />}
      </main>

      <PrintDialogModal />
      <UpdateNotification />
    </div>
  );
}

export default App;
