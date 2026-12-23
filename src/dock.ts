import { useLayoutEffect, useRef } from 'react';

/**
 * Die Bedienelemente unten schweben über dem Inhalt. Dessen Ende hält mit `.dock-space`
 * so viel Platz frei, wie sie gerade einnehmen.
 */
export function useDock() {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    const apply = () => el.parentElement!.style.setProperty('--dock', `${el.offsetHeight}px`);
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return ref;
}
