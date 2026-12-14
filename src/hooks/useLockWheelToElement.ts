import { useCallback, useEffect, useState } from 'react';

/**
 * Prevents wheel scroll events inside a scrollable desktop sidebar from chaining
 * to the outer document once the panel hits its top or bottom scroll boundary.
 */
export function useLockWheelToElement(minViewportWidth = 1024) {
  const [node, setNode] = useState<HTMLDivElement | null>(null);

  const panelRef = useCallback((el: HTMLDivElement | null) => {
    setNode(el);
  }, []);

  useEffect(() => {
    if (!node) return;
    const onWheel = (e: WheelEvent) => {
      if (window.innerWidth < minViewportWidth) return;
      const maxScroll = Math.max(0, node.scrollHeight - node.clientHeight);
      const atTop = node.scrollTop <= 0 && e.deltaY < 0;
      const atBottom = node.scrollTop >= maxScroll - 1 && e.deltaY > 0;
      if (maxScroll === 0 || atTop || atBottom) {
        e.preventDefault();
      }
      e.stopPropagation();
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return () => node.removeEventListener('wheel', onWheel);
  }, [node, minViewportWidth]);

  return panelRef;
}
