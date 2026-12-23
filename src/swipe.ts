import { useLayoutEffect, useRef, type RefObject, type TouchEvent } from 'react';
import { back } from './navigation.ts';

/** So lange gleitet die Ansicht, passend zu `main` in styles.css. */
const SLIDE_MS = 280;
/** Bewegungen darunter gelten noch als Tippen oder Scrollen. */
const SLOP = 10;
/** Pixel je Millisekunde, ab denen ein kurzer Wisch reicht. */
const FLICK = 0.4;

interface Gesture {
  x: number;
  y: number;
  dx: number;
  speed: number;
  time: number;
  active: boolean;
}

/**
 * Nach rechts wischen führt aus dem Chat zurück, die Ansicht folgt dem Finger.
 * Übernimmt iOS die Geste am Bildschirmrand selbst, kommt touchcancel, und hier passiert nichts.
 */
export function useSwipeBack(view: RefObject<HTMLElement | null>, chatId: string | undefined) {
  const gesture = useRef<Gesture | null>(null);
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined);

  const move = (dx: number | null, dragging: boolean) => {
    view.current!.style.transform = dx === null ? '' : `translateX(${dx}px)`;
    view.current!.parentElement!.classList.toggle('dragging', dragging);
  };

  // Erst wenn die Liste wirklich dran ist, darf der Chat seine Lage verlieren
  useLayoutEffect(() => {
    clearTimeout(leaving.current);
    leaving.current = undefined;
    gesture.current = null;
    move(null, false);
    view.current!.parentElement!.classList.remove('leaving');
  }, [chatId]);

  const leave = () => {
    if (leaving.current) return;
    if (!matchMedia('(max-width: 759px)').matches) return back();
    (document.activeElement as HTMLElement | null)?.blur();
    view.current!.parentElement!.classList.add('leaving');
    move(view.current!.clientWidth, false);
    leaving.current = setTimeout(back, SLIDE_MS);
  };

  const onTouchStart = (e: TouchEvent) => {
    const target = e.target as Element;
    // Im Textfeld verschiebt der Finger den Cursor, in Blättern wird gescrollt
    if (gesture.current || leaving.current || e.touches.length > 1 || target.closest('dialog, textarea, input')) {
      if (gesture.current?.active) move(null, false);
      gesture.current = null;
      return;
    }
    if (!matchMedia('(max-width: 759px)').matches) return;
    const { clientX: x, clientY: y } = e.touches[0];
    gesture.current = { x, y, dx: 0, speed: 0, time: e.timeStamp, active: false };
  };

  const onTouchMove = (e: TouchEvent) => {
    const g = gesture.current;
    if (!g) return;
    const { clientX, clientY } = e.touches[0];
    const dx = clientX - g.x;
    if (!g.active) {
      const dy = Math.abs(clientY - g.y);
      if (Math.abs(dx) < SLOP && dy < SLOP) return;
      if (dx < SLOP || dx < dy * 1.2) return void (gesture.current = null);
      g.active = true;
    }
    const shown = Math.max(0, dx - SLOP);
    g.speed = (shown - g.dx) / Math.max(1, e.timeStamp - g.time);
    g.time = e.timeStamp;
    g.dx = shown;
    move(shown, true);
  };

  const end = (commit: boolean) => (e: TouchEvent) => {
    const g = gesture.current;
    gesture.current = null;
    if (!g?.active) return;
    // Nach einem Halt zählt der letzte Schwung nicht mehr
    const speed = e.timeStamp - g.time > 80 ? 0 : g.speed;
    const far = g.dx > view.current!.clientWidth / 3;
    if (commit && (speed > FLICK || (far && speed > -FLICK))) leave();
    else move(null, false);
  };

  return { leave, handlers: { onTouchStart, onTouchMove, onTouchEnd: end(true), onTouchCancel: end(false) } };
}
