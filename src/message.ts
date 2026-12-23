import type { Media, Message } from './types.ts';

const LABELS: Record<Media['kind'], string> = {
  photo: 'Foto', video: 'Video', gif: 'GIF', voice: 'Sprachnachricht', audio: 'Audio', file: 'Datei', sticker: 'Sticker',
};

export const mediaLabel = (m: Media) =>
  m.round ? 'Videonachricht' : m.name && (m.kind === 'file' || m.kind === 'audio') ? `${LABELS[m.kind]} „${m.name}“` : LABELS[m.kind];

/** Hat die Nachricht gesprochenen Inhalt, der sich mitschreiben lässt? */
export const isSpoken = (m: Pick<Message, 'media' | 'once'>) => !m.once && (m.media?.kind === 'voice' || !!m.media?.round);

/** Alles Lesbare einer Nachricht in einer Zeile, für Liste, Suche und Mitteilungen. */
export const summaryOf = (m: Message): string =>
  m.once ? 'Zum einmaligen Ansehen' : [m.media && mediaLabel(m.media), m.transcript?.text, m.text].filter(Boolean).join(': ');

/** Fassung für die KI. In eckigen Klammern steht, was sie nicht sehen kann. */
export const textForAi = (m: Message): string =>
  m.once ? '[Inhalt zum einmaligen Ansehen]' : [m.media && `[${mediaLabel(m.media)}]`, m.transcript?.text, m.text].filter(Boolean).join(' ');

/** Eigener oder mitgeschriebener Text, ohne Bezeichnung des Anhangs. */
export const wordsOf = (m: Message): string => [m.transcript?.text, m.text].filter(Boolean).join('\n');
