import { getAccessCode } from './ai/client.ts';
import type { ServerEvent } from './protocol.ts';

export class ServerError extends Error {
  readonly status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.name = 'ServerError';
    this.status = status;
  }
}

const auth = () => ({ authorization: `Bearer ${encodeURIComponent(getAccessCode())}` });

export async function post<T = unknown>(path: string, body: unknown = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...auth() },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new ServerError('Keine Verbindung zum Server.');
  }
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) throw new ServerError((data as { error?: string } | null)?.error ?? 'Der Server antwortet nicht richtig.', res.status);
  return data as T;
}

/** Prüft einen Zugangscode, bevor die App ihn übernimmt. */
export async function checkCode(code: string) {
  const res = await fetch('/api/session', { headers: { authorization: `Bearer ${encodeURIComponent(code)}` } }).catch(() => null);
  if (!res) throw new ServerError('Keine Verbindung zum Server.');
  if (res.status === 401) throw new ServerError('Der Code stimmt nicht.', 401);
  if (res.status === 429) throw new ServerError('Zu viele Versuche. Warte eine Minute.', 429);
  if (!res.ok) throw new ServerError('Der Server antwortet nicht richtig.', res.status);
}

const pathOf = (path: string, params: Record<string, string | number | undefined>) =>
  `${path}?${new URLSearchParams(Object.entries(params).flatMap(([k, v]) => (v === undefined ? [] : [[k, String(v)]])))}`;

export async function download(params: Record<string, string | number | undefined>, kind: 'media' | 'photo' = 'media'): Promise<Blob> {
  const res = await fetch(pathOf(`/api/telegram/${kind}`, params), { headers: auth() }).catch(() => null);
  if (!res) throw new ServerError('Keine Verbindung zum Server.');
  if (!res.ok) throw new ServerError('Der Anhang ließ sich nicht laden.', res.status);
  return res.blob();
}

export async function upload<T>(params: Record<string, string | number | undefined>, file: Blob): Promise<T> {
  const res = await fetch(pathOf('/api/telegram/upload', params), {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream', ...auth() },
    body: file,
  }).catch(() => null);
  if (!res) throw new ServerError('Keine Verbindung zum Server.');
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) throw new ServerError((data as { error?: string } | null)?.error ?? 'Nicht gesendet.', res.status);
  return data as T;
}

export type Link = 'connecting' | 'online' | 'offline' | 'unauthorized' | 'none';

const SILENCE_MS = 45_000;

/**
 * Liest den Ereignisstrom und verbindet sich nach Abbrüchen neu. iOS kappt die
 * Verbindung im Hintergrund, deshalb startet die Rückkehr in die App sofort einen Versuch.
 */
export function connect(onEvent: (e: ServerEvent) => void, onLink: (l: Link) => void) {
  let controller: AbortController | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  let lastByte = 0;

  async function run() {
    clearTimeout(retry);
    controller?.abort();
    const own = (controller = new AbortController());
    let link: Link = 'offline';
    let watchdog: ReturnType<typeof setInterval> | undefined;
    try {
      const res = await fetch('/api/events', { headers: auth(), signal: own.signal });
      if (res.status === 401) link = 'unauthorized';
      else if (!res.headers.get('content-type')?.includes('ndjson')) link = res.status >= 500 || res.status === 429 ? 'offline' : 'none';
      else {
        const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
        lastByte = Date.now();
        watchdog = setInterval(() => Date.now() - lastByte > SILENCE_MS && own.abort(), 5000);
        onLink('online');
        let buffer = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done || own !== controller) break;
          failures = 0;
          lastByte = Date.now();
          const lines = (buffer + value).split('\n');
          buffer = lines.pop()!;
          for (const line of lines) if (line) onEvent(JSON.parse(line) as ServerEvent);
        }
      }
    } catch {
      /* Abbruch: unten neu verbinden */
    } finally {
      clearInterval(watchdog);
    }
    if (own !== controller) return;
    onLink(link);
    // Mit falschem Code oder ohne Server bringt Wiederholen nichts
    if (link === 'offline') retry = setTimeout(run, Math.min(30_000, 1000 * 2 ** failures++));
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      // Ohne offene App soll Telegram niemanden als online zeigen
      clearTimeout(retry);
      const old = controller;
      controller = undefined;
      old?.abort();
    } else if (!controller) {
      failures = 0;
      void run();
    }
  });
  void run();
  return { reconnect: () => void run() };
}
