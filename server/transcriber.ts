import { buffer } from 'node:stream/consumers';
import { isSpoken } from '../src/message.ts';
import type { ServerEvent } from '../src/protocol.ts';
import type { Message, Transcript } from '../src/types.ts';
import { HttpError } from './errors.ts';
import { JsonFile } from './files.ts';
import type { TelegramBridge } from './telegram.ts';

/** Grenze der Schnittstelle für eine Datei. */
const MAX_BYTES = 25_000_000;
/** Länger wird nur auf Wunsch mitgeschrieben. */
const AUTO_SECONDS = 15 * 60;
const PER_DAY_SECONDS = 5 * 3600;
const PARAGRAPH = 300;

export interface Recording {
  file: Uint8Array;
  mime: string;
  /** Namen, die in der Aufnahme vorkommen können. */
  keywords: string[];
}
export type Recognize = (r: Recording, signal: AbortSignal) => Promise<string>;

/** https://developers.openai.com/api/docs/guides/speech-to-text */
export const openAi = (apiKey: string, model = 'gpt-transcribe'): Recognize => async function recognize(recording, signal) {
  const { file, mime, keywords } = recording;
  const form = new FormData();
  form.set('file', new Blob([file as Uint8Array<ArrayBuffer>], { type: mime }), mime.startsWith('video/') ? 'nachricht.mp4' : 'nachricht.ogg');
  form.set('model', model);
  for (const k of keywords) form.append('keywords[]', k);
  const res = await fetch('https://api.openai.com/v1/audio/transcriptions', { method: 'POST', headers: { authorization: `Bearer ${apiKey}` }, body: form, signal });
  // Ein Name, den die Schnittstelle nicht mag, soll nicht die ganze Mitschrift verhindern
  if (res.status === 400 && keywords.length) return recognize({ ...recording, keywords: [] }, signal);
  if (!res.ok) throw new Error(`OpenAI antwortet mit ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return ((await res.json()) as { text: string }).text;
};

/** Gliedert lange Mitschriften an Satzenden. Am Wortlaut ändert sich nichts. */
export function paragraphs(text: string): string {
  const clean = text.trim();
  if (clean.length < PARAGRAPH * 1.5 || clean.includes('\n')) return clean;
  const out: string[] = [''];
  for (const { segment } of new Intl.Segmenter('de', { granularity: 'sentence' }).segment(clean)) {
    if (out.at(-1)!.length >= PARAGRAPH) out.push('');
    out[out.length - 1] += segment;
  }
  // Ein einzelner kurzer Schlusssatz bekommt keinen eigenen Absatz
  if (out.length > 1 && out.at(-1)!.length < 60) out.splice(-2, 2, out.slice(-2).join(''));
  return out.map((p) => p.trim()).join('\n\n');
}

interface Saved {
  texts: Record<string, Record<string, string>>;
  day: string;
  seconds: number;
}

/**
 * Schreibt Sprachnachrichten mit. Nur für Chats mit Zustimmung, und nie für Inhalte
 * zum einmaligen Ansehen; das prüfen die Aufrufer und die Brücke zu Telegram.
 */
export class Transcriber {
  readonly #telegram: TelegramBridge;
  readonly #recognize: Recognize | null;
  readonly #store: JsonFile<Saved>;
  readonly #listeners = new Set<(e: ServerEvent) => void>();
  readonly #running = new Map<string, { chatId: string; controller: AbortController; done: Promise<string | undefined> }>();
  readonly #failed = new Set<string>();

  constructor({ telegram, recognize, file }: { telegram: TelegramBridge; recognize: Recognize | null; file: string }) {
    this.#telegram = telegram;
    this.#recognize = recognize;
    this.#store = new JsonFile<Saved>(file, { texts: {}, day: '', seconds: 0 });
    telegram.transcriptOf = (chatId, id) => this.#of(chatId, id);
    telegram.observe((e) => {
      if (e.type === 'status' && e.status === 'signedOut') this.#forgetAll();
      if (e.type === 'delete' && e.chatId) for (const id of e.ids) this.#forget(e.chatId, id);
    });
  }

  get available() {
    return !!this.#recognize;
  }

  subscribe(listener: (e: ServerEvent) => void) {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  /** Ergänzt fehlende Mitschriften. Was scheitert, bleibt einfach weg. */
  async complete(chatId: string, messages: Message[]): Promise<Message[]> {
    if (!this.#recognize) return messages;
    return Promise.all(
      messages.map(async (m) => {
        if (!isSpoken(m)) return m;
        const known = this.#store.value.texts[chatId]?.[m.id];
        const tooMuch = (m.media!.duration ?? 0) > AUTO_SECONDS || this.#failed.has(`${chatId}/${m.id}`);
        const text = known ?? (tooMuch ? undefined : await this.run(chatId, m).catch(() => undefined));
        return text === undefined ? m : { ...m, transcript: { status: 'done' as const, text } };
      }),
    );
  }

  /** Schreibt eine Nachricht mit; gleichzeitige Anfragen teilen sich einen Aufruf. */
  run(chatId: string, message: Message): Promise<string | undefined> {
    const recognize = this.#recognize;
    if (!recognize) throw new HttpError(409, 'Die Spracherkennung ist auf dem Server nicht eingerichtet.');
    if (!isSpoken(message)) throw new HttpError(422, 'Diese Nachricht enthält keine Sprache.');
    const key = `${chatId}/${message.id}`;
    const old = this.#running.get(key);
    if (old) return old.done;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(180_000)]);
    const work = async () => {
      this.#countUp(message.media!.duration ?? 60);
      const { stream, mime, size } = await this.#telegram.media(chatId, Number(message.id));
      if ((size ?? 0) > MAX_BYTES) throw new Error('Datei ist zu groß');
      const file = await buffer(stream);
      const text = paragraphs(await recognize({ file, mime, keywords: this.#keywords(chatId, message) }, signal));
      if (controller.signal.aborted) return undefined;
      (this.#store.value.texts[chatId] ??= {})[message.id] = text;
      this.#store.save();
      return text;
    };
    this.#failed.delete(key);
    const done = work()
      .catch((e: unknown) => {
        if (controller.signal.aborted) return undefined;
        console.error('Sprachnachricht nicht mitgeschrieben:', e instanceof Error ? e.message : e);
        this.#failed.add(key);
        throw e;
      })
      .finally(() => {
        this.#running.delete(key);
        this.#publish(chatId, message.id);
      });
    this.#running.set(key, { chatId, controller, done });
    this.#publish(chatId, message.id);
    return done;
  }

  /** Bricht laufende Mitschriften ab. Fertige bleiben. */
  stop() {
    for (const r of this.#running.values()) r.controller.abort();
  }

  /** Vergisst alles aus einem Chat, etwa wenn die Zustimmung endet. */
  forget(chatId: string) {
    for (const r of this.#running.values()) if (r.chatId === chatId) r.controller.abort();
    const ids = Object.keys(this.#store.value.texts[chatId] ?? {});
    delete this.#store.value.texts[chatId];
    this.#store.save();
    for (const id of ids) this.#publish(chatId, id);
  }

  flush = () => this.#store.flush();

  #of(chatId: string, id: string): Transcript | undefined {
    const text = this.#store.value.texts[chatId]?.[id];
    if (text !== undefined) return { status: 'done', text };
    const key = `${chatId}/${id}`;
    return this.#running.has(key) ? { status: 'running' } : this.#failed.has(key) ? { status: 'failed' } : undefined;
  }

  #publish(chatId: string, id: string) {
    for (const l of this.#listeners) l({ type: 'transcript', chatId, id, transcript: this.#of(chatId, id) });
  }

  #forget(chatId: string, id: string) {
    this.#running.get(`${chatId}/${id}`)?.controller.abort();
    if (this.#store.value.texts[chatId]?.[id] === undefined) return;
    delete this.#store.value.texts[chatId][id];
    this.#store.save();
  }

  #forgetAll() {
    for (const r of this.#running.values()) r.controller.abort();
    this.#failed.clear();
    this.#store.value.texts = {};
    this.#store.save();
  }

  #keywords(chatId: string, message: Message) {
    const names = [this.#telegram.chat(chatId)?.name, message.author].filter((n) => n !== undefined);
    // Zeilenumbrüche und spitze Klammern lehnt die Schnittstelle ab
    return [...new Set(names.map((n) => n.replace(/[<>\r\n]/g, ' ').trim()).filter(Boolean))];
  }

  #countUp(seconds: number) {
    const saved = this.#store.value;
    const day = new Date().toISOString().slice(0, 10);
    if (saved.day !== day) Object.assign(saved, { day, seconds: 0 });
    if (saved.seconds + seconds > PER_DAY_SECONDS) throw new Error('Tagesgrenze für Sprachnachrichten erreicht');
    saved.seconds += seconds;
    this.#store.save();
  }
}
