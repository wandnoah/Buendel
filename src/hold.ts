import { useEffect, useRef, type MouseEvent, type TouchEvent } from 'react';

const HOLD_MS = 420;

/** Gedrückt halten auf dem iPhone, Rechtsklick am Rechner. */
export function useHold(onHold: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const held = useRef(false);
  const cancel = () => clearTimeout(timer.current);
  useEffect(() => cancel, []);
  return {
    onTouchStart: (e: TouchEvent) => {
      held.current = false;
      cancel();
      if (e.touches.length > 1 || (e.target as Element).closest('dialog')) return;
      timer.current = setTimeout(() => {
        held.current = true;
        onHold();
      }, HOLD_MS);
    },
    onTouchMove: cancel,
    onTouchEnd: (e: TouchEvent) => {
      cancel();
      // Sonst träfe der nachgereichte Klick das Blatt, das gerade aufgegangen ist
      if (held.current) e.preventDefault();
      held.current = false;
    },
    onTouchCancel: cancel,
    onContextMenu: (e: MouseEvent) => {
      if ((e.target as Element).closest('dialog')) return;
      e.preventDefault();
      if (!held.current) onHold();
    },
  };
}
