import type { Chat, Tone } from '../types.ts';
import { findDemoNotes } from '../vault-demo.ts';
import { buildPrompt, buildRequest, checkSources, noteQuery, readDraft, readNotes, readSuggestions, readSummary, usesNotes, type AiRequest, type Known } from './prompts.ts';

type Sample = { json(input: string, opts?: { signal?: AbortSignal; cache?: boolean }): Promise<unknown> };
declare global {
  interface Window {
    claude?: { use(name: string): Promise<unknown> };
  }
}

export class AiError extends Error {
  /** Fehlt die KI ganz (statt nur gerade zu scheitern), zeigt die App Beispiele. */
  readonly unavailable: boolean;
  /** Zu viele Anfragen: eine Weile nichts mehr von selbst anfragen. */
  readonly limited: boolean;
  constructor(message: string, unavailable = false, limited = false) {
    super(message);
    this.unavailable = unavailable;
    this.limited = limited;
  }
}

const CODE_KEY = 'buendel.code';
export const getAccessCode = () => {
  try {
    return localStorage.getItem(CODE_KEY) ?? '';
  } catch {
    return '';
  }
};
export const setAccessCode = (code: string) => {
  try {
    localStorage.setItem(CODE_KEY, code);
  } catch {
    /* ohne Speicher gilt der Code nur nicht dauerhaft */
  }
};

export const IN_PREVIEW = import.meta.env.MODE === 'preview';

async function viaPreview(req: AiRequest, signal: AbortSignal): Promise<unknown> {
  const sample = (await Promise.race([
    window.claude?.use('sample') ?? null,
    new Promise((resolve) => setTimeout(resolve, 12000, null)),
  ])) as Sample | null;
  if (!sample) throw new AiError('KI ist hier nicht verfügbar.', true);
  try {
    const notes = usesNotes(req.task) ? findDemoNotes(noteQuery(req)) : [];
    return checkSources(await sample.json(buildPrompt(req, notes), { signal, cache: false }), notes);
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === 'not_granted') throw new AiError('Du hast die KI für diese Seite nicht freigegeben.', true);
    if (code === 'sampling_disabled' || code === 'not_declared' || code?.startsWith('capability_'))
      throw new AiError('KI ist hier nicht verfügbar.', true);
    if (code === 'rate_limited') throw new AiError('Gerade zu viele Anfragen. Versuch es in ein paar Minuten noch einmal.', false, true);
    throw e;
  }
}

async function viaServer(req: AiRequest, signal: AbortSignal): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch('/api/ai', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${encodeURIComponent(getAccessCode())}` },
      body: JSON.stringify(req),
      signal,
    });
  } catch (e) {
    if (signal.aborted) throw e;
    throw new AiError('Keine Verbindung zum Server.');
  }
  if (res.ok) return res.json();
  if (res.status === 401) throw new AiError('Der Zugangscode stimmt nicht mehr. Lade die App neu und gib ihn ein.');
  if (res.status === 403) throw new AiError('Der Server hat die KI für diesen Chat noch nicht freigegeben. Versuch es gleich noch einmal.');
  if (res.status === 429) throw new AiError('Gerade zu viele Anfragen. Versuch es gleich noch einmal.', false, true);
  throw new AiError('Die KI ist auf dem Server nicht erreichbar.', [404, 502, 503].includes(res.status));
}

const ask = (task: AiRequest['task'], chat: Chat, known: Known, signal: AbortSignal) =>
  (IN_PREVIEW ? viaPreview : viaServer)(buildRequest(task, chat, known), signal);

export const suggest = async (chat: Chat, known: Known, signal: AbortSignal) =>
  readSuggestions(await ask('suggest', chat, known, signal));

export const summarize = async (chat: Chat, known: Known, signal: AbortSignal) =>
  readSummary(await ask('summary', chat, known, signal));

export const draftReply = async (chat: Chat, known: Known, signal: AbortSignal) =>
  readDraft(await ask('draft', chat, known, signal));

export const collectNotes = async (chat: Chat, known: Known, signal: AbortSignal) =>
  readNotes(await ask('notes', chat, known, signal));

/** Feste Beispiele für den Fall, dass keine KI angebunden ist. Die Oberfläche weist sie als solche aus. */
export const exampleReplies = (tone: Tone): string[] =>
  tone === 'förmlich'
    ? ['Vielen Dank für Ihre Nachricht. Das passt für mich.', 'Können Sie mir dazu noch etwas mehr sagen?', 'Ich prüfe das und melde mich bei Ihnen.']
    : ['Klingt gut, bin dabei!', 'Kannst du mir dazu noch etwas mehr sagen?', 'Ich schau kurz nach und melde mich.'];
