import type { Message } from '../types.ts';

const TICKETS = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="#2a1b33"/><g transform="rotate(-8 600 400)"><rect x="230" y="190" width="740" height="250" rx="22" fill="#ffe28a"/><path d="M790 190v250" stroke="#2a1b33" stroke-width="5" stroke-dasharray="14 12"/><text x="280" y="290" font-family="sans-serif" font-size="64" font-weight="800" fill="#2a1b33">KONZERT</text></g><g transform="rotate(5 600 500)"><rect x="260" y="420" width="740" height="250" rx="22" fill="#f7b9cf"/><path d="M820 420v250" stroke="#2a1b33" stroke-width="5" stroke-dasharray="14 12"/><text x="310" y="520" font-family="sans-serif" font-size="64" font-weight="800" fill="#2a1b33">KONZERT</text><text x="310" y="600" font-family="sans-serif" font-size="38" fill="#2a1b33">Stehplatz · Einlass 19 Uhr</text></g></svg>`;

/** Stille in der richtigen Länge, damit sich der Spieler in der Vorschau bedienen lässt. */
function silence(seconds: number): Blob {
  const rate = 8000;
  const samples = Math.round(seconds * rate);
  const view = new DataView(new ArrayBuffer(44 + samples));
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  text(36, 'data');
  view.setUint32(40, samples, true);
  new Uint8Array(view.buffer).fill(128, 44);
  return new Blob([view.buffer], { type: 'audio/wav' });
}

/** Erfundene Anhänge der Testchats. */
export async function demoMedia(m: Message): Promise<Blob | null> {
  if (m.media?.name === 'karten.svg') return new Blob([TICKETS], { type: 'image/svg+xml' });
  if (m.media?.name === 'demo.wav') return silence(m.media.duration ?? 5);
  return null;
}
