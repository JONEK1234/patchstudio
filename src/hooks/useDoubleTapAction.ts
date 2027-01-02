import { type PointerEvent, useCallback, useEffect, useRef } from 'react';

interface UseDoubleTapActionOptions {
  onSingleTap: () => void;
  onDoubleTap: () => void;
  singleTapEnabled?: boolean;
  doubleTapDelayMs?: number;
  moveThresholdPx?: number;
}

interface DoubleTapHandlers {
  onPointerDown: (e: PointerEvent<HTMLElement>) => void;
  onPointerUp: (e: PointerEvent<HTMLElement>) => void;
  onPointerCancel: () => void;
  onPointerLeave: (e: PointerEvent<HTMLElement>) => void;
}

interface ActivePointer {
  id: number;
  startX: number;
  startY: number;
  moved: boolean;
}

export function useDoubleTapAction({
  onSingleTap,
  onDoubleTap,
  singleTapEnabled = true,
  doubleTapDelayMs = 320,
  moveThresholdPx = 10,
}: UseDoubleTapActionOptions): DoubleTapHandlers {
  const onSingleTapRef = useRef(onSingleTap);
  const onDoubleTapRef = useRef(onDoubleTap);
  const singleTapEnabledRef = useRef(singleTapEnabled);
  const lastTapAtRef = useRef(0);
  const singleTapTimerRef = useRef<number | null>(null);
  const activePointerRef = useRef<ActivePointer | null>(null);

  onSingleTapRef.current = onSingleTap;
  onDoubleTapRef.current = onDoubleTap;
  singleTapEnabledRef.current = singleTapEnabled;

  const clearPendingSingleTap = useCallback(() => {
    if (singleTapTimerRef.current !== null) {
      window.clearTimeout(singleTapTimerRef.current);
      singleTapTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearPendingSingleTap();
    };
  }, [clearPendingSingleTap]);

  const onPointerDown = useCallback((e: PointerEvent<HTMLElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    activePointerRef.current = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
    };
  }, []);

  const onPointerUp = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      const pointer = activePointerRef.current;
      activePointerRef.current = null;
      if (!pointer || pointer.id !== e.pointerId || pointer.moved) return;

      const delta = Math.hypot(e.clientX - pointer.startX, e.clientY - pointer.startY);
      if (delta > moveThresholdPx) return;

      const now = Date.now();
      const elapsed = now - lastTapAtRef.current;

      if (elapsed > 0 && elapsed <= doubleTapDelayMs) {
        clearPendingSingleTap();
        lastTapAtRef.current = 0;
        onDoubleTapRef.current();
        return;
      }

      lastTapAtRef.current = now;
      clearPendingSingleTap();

      if (singleTapEnabledRef.current) {
        singleTapTimerRef.current = window.setTimeout(() => {
          singleTapTimerRef.current = null;
          lastTapAtRef.current = 0;
          if (singleTapEnabledRef.current) {
            onSingleTapRef.current();
          }
        }, doubleTapDelayMs);
      }
    },
    [clearPendingSingleTap, doubleTapDelayMs, moveThresholdPx]
  );

  const onPointerCancel = useCallback(() => {
    activePointerRef.current = null;
  }, []);

  const onPointerLeave = useCallback((e: PointerEvent<HTMLElement>) => {
    if (e.pointerType === 'mouse') {
      activePointerRef.current = null;
    }
  }, []);

  return {
    onPointerDown,
    onPointerUp,
    onPointerCancel,
    onPointerLeave,
  };
}
