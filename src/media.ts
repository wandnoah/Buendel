import type { Chat, Message } from './types.ts';
import { demoMedia } from './networks/demo-media.ts';
import { demoPhoto } from './networks/demo-photos.ts';
import { DEMO } from './seed.ts';
import { download } from './server.ts';

/** Gerade gesendete Dateien, nach Nachricht. So sind sie sofort zu sehen und lassen sich erneut senden. */
const files = new Map<string, Blob>();
export const keepFile = (messageId: string, file: Blob) => void files.set(messageId, file);
export const fileOf = (messageId: string) => files.get(messageId);
export function moveFile(from: string, to: string) {
  const file = files.get(from);
  if (file) files.set(to, file);
}

const MAX_CACHED = 120;
const loaded = new Map<string, Promise<Blob>>();

/** Lädt einen Anhang einmal und merkt ihn sich, solange die App läuft. */
export function loadMedia(chat: Chat, m: Message, preview = false): Promise<Blob> {
  const own = files.get(m.id);
  if (own) return Promise.resolve(own);
  const key = `${chat.id}/${m.id}/${preview}`;
  const old = loaded.get(key);
  if (old) return old;
  const blob = chat.live
    ? download({ chatId: chat.id, messageId: m.id, preview: preview ? 1 : undefined })
    : (DEMO ? demoMedia(m) : Promise.resolve(null)).then((b) => b ?? Promise.reject(new Error('Den Anhang gibt es nur bis zum Neuladen.')));
  loaded.set(key, blob);
  blob.catch(() => loaded.delete(key));
  if (loaded.size > MAX_CACHED) loaded.delete(loaded.keys().next().value!);
  return blob;
}

/** Kennung der gezeichneten Bilder in den Testchats. */
const DEMO_PHOTO = 'demo';
const photos = new Map<string, Promise<string>>();

/** Adresse des Profilbilds. Jedes wird einmal geladen und an allen Stellen gezeigt. */
export function loadPhoto(chatId: string, photo: string): Promise<string> {
  const key = `${chatId}/${photo}`;
  const old = photos.get(key);
  if (old) return old;
  const blob = DEMO && photo === DEMO_PHOTO ? Promise.resolve(demoPhoto(chatId)) : download({ chatId, photo }, 'photo');
  const url = blob.then((b) => URL.createObjectURL(b));
  photos.set(key, url);
  url.catch(() => photos.delete(key));
  return url;
}

const MAX_EDGE = 2560;

/** Verkleinert ein Foto wie Telegram selbst. Kann der Browser das Format nicht lesen, geht es als Datei hinaus. */
export async function shrinkPhoto(file: File): Promise<{ blob: Blob; width: number; height: number } | null> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext('2d')!;
    // JPEG kennt keine Transparenz und würde sie schwarz füllen
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.87));
    return blob && { blob, width: canvas.width, height: canvas.height };
  } catch {
    return null;
  }
}

/** Öffnet das Teilen-Blatt des iPhones, von dort aus lässt sich alles sichern. Sonst wird heruntergeladen. */
export async function saveFile(blob: Blob, name: string) {
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file] }).catch(() => {});
    return;
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}
