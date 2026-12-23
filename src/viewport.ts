import { useEffect } from 'react';

/**
 * iOS verkleinert das Layout nicht, wenn die Tastatur aufgeht. Deshalb folgt
 * die App dem sichtbaren Bereich, damit das Eingabefeld über der Tastatur bleibt.
 */
export function useVisibleViewport() {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const root = document.documentElement;
    const apply = () => {
      if (vv.scale > 1.01) return;
      root.style.setProperty('--app-height', `${vv.height}px`);
      root.style.setProperty('--app-top', `${vv.offsetTop}px`);
      root.classList.toggle('keyboard', window.innerHeight - vv.height > 120);
    };
    apply();
    vv.addEventListener('resize', apply);
    vv.addEventListener('scroll', apply);
    return () => {
      vv.removeEventListener('resize', apply);
      vv.removeEventListener('scroll', apply);
    };
  }, []);
}

export const isTouch = () => matchMedia('(pointer: coarse)').matches;
