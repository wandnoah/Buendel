import { useSyncExternalStore } from 'react';

/** Ein Spieler für alle Sprachnachrichten: Startet eine, hört die vorige auf. */
export interface Playback {
  id: string | null;
  playing: boolean;
  loading: boolean;
  /** Anteil von 0 bis 1. */
  progress: number;
  rate: number;
  failed: boolean;
}

const RATES = [1, 1.5, 2];
let audio: HTMLAudioElement | null = null;
let state: Playback = { id: null, playing: false, loading: false, progress: 0, rate: 1, failed: false };
let duration = 1;
const listeners = new Set<() => void>();
const set = (patch: Partial<Playback>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};

export const usePlayback = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => state,
  );

function element() {
  if (audio) return audio;
  audio = new Audio();
  audio.addEventListener('timeupdate', () => state.id && !state.loading && set({ progress: Math.min(1, audio!.currentTime / duration) }));
  audio.addEventListener('ended', () => !state.loading && set({ playing: false, progress: 0 }));
  audio.addEventListener('pause', () => !state.loading && !audio!.ended && set({ playing: false }));
  return audio;
}

/** Eine Zehntelsekunde Stille. */
const SILENCE = 'data:audio/wav;base64,UklGRiwAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQgAAACAgICAgICAgA==';

export async function toggle(id: string, seconds: number, load: () => Promise<Blob>) {
  const a = element();
  if (state.id === id && !state.failed) {
    if (state.loading) return;
    if (state.playing) return a.pause();
    set({ playing: true });
    return void a.play().catch(() => set({ playing: false }));
  }
  set({ id, playing: true, loading: true, progress: 0, failed: false });
  duration = Math.max(1, seconds);
  // iOS erlaubt den Ton nur, wenn das Abspielen direkt beim Tippen beginnt, nicht erst nach dem Laden
  a.src = SILENCE;
  a.play().catch(() => {});
  try {
    const blob = await load();
    if (state.id !== id) return;
    if (a.src.startsWith('blob:')) URL.revokeObjectURL(a.src);
    a.src = URL.createObjectURL(blob);
    a.playbackRate = state.rate;
    set({ loading: false });
    await a.play();
  } catch {
    if (state.id === id) set({ playing: false, loading: false, failed: true });
  }
}

export function seek(progress: number) {
  if (!audio || state.loading) return;
  audio.currentTime = progress * duration;
  set({ progress });
}

export function nextRate() {
  const rate = RATES[(RATES.indexOf(state.rate) + 1) % RATES.length];
  if (audio) audio.playbackRate = rate;
  set({ rate });
}

export function stopPlayback() {
  audio?.pause();
  set({ id: null, playing: false, progress: 0, failed: false });
}
