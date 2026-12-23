import { createHash, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { MAX_CONTEXT, MAX_MESSAGES } from '../src/ai/prompts.ts';
import type { ServerEvent } from '../src/protocol.ts';
import type { Ask } from './ai.ts';
import type { Assistant } from './assistant.ts';
import { Attempts, clientOf } from './attempts.ts';
import { toMp3, toVoice } from './audio.ts';
import { HttpError } from './errors.ts';
import type { Push } from './push.ts';
import { isTelegram, type TelegramBridge } from './telegram.ts';
import type { Transcriber } from './transcriber.ts';
import type { UserData } from './userdata.ts';
import type { Vault } from './vault.ts';

const DIST = resolve(fileURLToPath(new URL('../dist', import.meta.url)));
const MAX_BODY = 1_000_000;
const MAX_UPLOAD = 50_000_000;

const Request = z.object({
  task: z.enum(['suggest', 'summary', 'notes', 'draft']),
  chatId: z.string().max(40),
  context: z.string().max(MAX_CONTEXT + 200),
  today: z.string().max(40),
  chatName: z.string().max(200),
  tone: z.enum(['locker', 'neutral', 'förmlich']),
  messages: z.array(z.object({ from: z.string().max(200), text: z.string().max(8000), date: z.string().max(10) })).min(1).max(MAX_MESSAGES),
});
const digest = (s: string) => createHash('sha256').update(s).digest();
const authorized = (req: IncomingMessage, code: string) =>
  !code || timingSafeEqual(digest(req.headers.authorization ?? ''), digest(`Bearer ${encodeURIComponent(code)}`));

async function readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'Anfrage zu groß');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const body = await readBody(req, MAX_BODY);
  try {
    return JSON.parse(body.toString('utf8'));
  } catch {
    throw new HttpError(400, 'Ungültiges JSON');
  }
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new HttpError(400, 'Ungültige Anfrage');
  return result.data;
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};

/** Kommt von hier statt vom Webserver davor, damit es hinter jedem davon gilt. */
const PAGE_HEADERS = {
  'strict-transport-security': 'max-age=31536000',
  'content-security-policy':
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
};

async function serveFile(pathname: string, res: ServerResponse) {
  const wanted = resolve(join(DIST, pathname));
  if (wanted !== DIST && !wanted.startsWith(DIST + sep)) throw new HttpError(404, 'Nicht gefunden');
  const file = wanted === DIST ? join(DIST, 'index.html') : wanted;
  if (!(await stat(file).catch(() => null))?.isFile()) throw new HttpError(404, 'Nicht gefunden');
  res.writeHead(200, {
    'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
    'cache-control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    ...PAGE_HEADERS,
  });
  createReadStream(file).pipe(res);
}

const Phone = z.object({ phone: z.string().transform((p) => p.replace(/[^\d+]/g, '')).pipe(z.string().regex(/^\+\d{7,15}$/)) });
const Code = z.object({ code: z.string().trim().min(1).max(32) });
const Password = z.object({ password: z.string().min(1).max(500) });
const ChatId = z.object({ chatId: z.string().max(40) });
const Outgoing = ChatId.extend({ text: z.string().trim().min(1).max(4096), randomId: z.string().regex(/^\d{1,18}$/), replyTo: z.number().int().positive().optional() });
const OneMessage = ChatId.extend({ messageId: z.coerce.number().int().positive() });
const History = ChatId.extend({ before: z.number().int().positive().optional() });
const Edit = OneMessage.extend({ text: z.string().trim().min(1).max(4096) });
const Upload = ChatId.extend({
  randomId: z.string().regex(/^\d{1,18}$/),
  kind: z.enum(['photo', 'video', 'voice', 'file']),
  name: z.string().min(1).max(200),
  mime: z.string().max(100).regex(/^[\w.+-]+\/[\w.+-]+$/),
  caption: z.string().max(1024),
  duration: z.coerce.number().min(0).max(86_400).optional(),
  replyTo: z.coerce.number().int().positive().optional(),
});
const PushTarget = z.object({ endpoint: z.url({ protocol: /^https$/ }).max(1000) });
const PushInput = PushTarget.extend({ keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }), preview: z.boolean() });
const Changes = z.object({ changes: z.record(z.string().regex(/^(task|contact|shortcut|appointment|flags|settings):.{1,80}$/), z.unknown()) });

type Handler = (body: unknown) => Promise<unknown> | unknown;

const FolderChoice = z.object({ folder: z.string().max(255), allowed: z.boolean() });
const AiPatch = z.object({
  chatId: z.string().max(40),
  consent: z.boolean().optional(),
  context: z.string().max(MAX_CONTEXT).optional(),
  company: z.string().max(200).optional(),
  discard: z.string().max(40).optional(),
});
const timeZone = z.string().max(60).refine((tz) => {
  try {
    return !!new Intl.DateTimeFormat('de', { timeZone: tz });
  } catch {
    return false;
  }
});
const NO_AI = 'Die KI ist für diesen Chat nicht freigegeben.';
const AiSettingsInput = z.object({ ai: z.boolean().optional(), autoReply: z.boolean(), hidden: z.boolean(), tone: z.enum(['locker', 'neutral', 'förmlich']), timeZone });

const routes = ({ telegram, ask, assistant, transcriber, push, data, vault = null }: Options): Record<string, Handler> => ({
  '/api/ai': (b) => {
    const input = parse(Request, b);
    if (!isTelegram(input.chatId)) throw new HttpError(404, 'Unbekannter Chat');
    if (!assistant.allows(input.chatId)) throw new HttpError(403, NO_AI);
    return ask(input);
  },
  '/api/ai/chat': (b) => {
    const { chatId, ...patch } = parse(AiPatch, b);
    if (!isTelegram(chatId)) throw new HttpError(400, 'Unbekannter Chat');
    assistant.patch(chatId, patch);
  },
  '/api/ai/settings': (b) => assistant.configure(parse(AiSettingsInput, b)),
  '/api/ai/prepare': (b) => assistant.prepare(parse(ChatId, b).chatId),
  '/api/vault': async () => ({ folders: vault && (await vault.folders()) }),
  '/api/vault/folder': async (b) => {
    if (!vault) throw new HttpError(404, 'Kein Vault eingerichtet');
    const { folder, allowed } = parse(FolderChoice, b);
    const folders = await vault.allow(folder, allowed);
    if (!allowed) assistant.discardAll();
    return { folders };
  },
  '/api/telegram/phone': (b) => {
    const input = Phone.safeParse(b);
    if (!input.success) throw new HttpError(422, 'Gib die Nummer mit Ländervorwahl ein, z. B. +49 …');
    return telegram.requestCode(input.data.phone);
  },
  '/api/telegram/code': (b) => telegram.submitCode(parse(Code, b).code),
  '/api/telegram/password': (b) => telegram.submitPassword(parse(Password, b).password),
  '/api/telegram/cancel': () => telegram.cancelLogin(),
  '/api/telegram/logout': () => telegram.logOut(),
  '/api/telegram/history': async (b) => {
    const { chatId, before } = parse(History, b);
    return { messages: await telegram.history(chatId, before) };
  },
  '/api/telegram/edit': (b) => {
    const { chatId, messageId, text } = parse(Edit, b);
    return telegram.edit(chatId, messageId, text);
  },
  '/api/telegram/delete': (b) => {
    const { chatId, messageId, forAll } = parse(OneMessage.extend({ forAll: z.boolean() }), b);
    return telegram.remove(chatId, messageId, forAll);
  },
  '/api/telegram/react': (b) => {
    const { chatId, messageId, emoji } = parse(OneMessage.extend({ emoji: z.string().max(16).nullable() }), b);
    return telegram.react(chatId, messageId, emoji);
  },
  '/api/telegram/mute': (b) => {
    const { chatId, muted } = parse(ChatId.extend({ muted: z.boolean() }), b);
    return telegram.mute(chatId, muted);
  },
  '/api/telegram/search': (b) => telegram.search(parse(z.object({ query: z.string().trim().min(2).max(100) }), b).query),
  '/api/telegram/open': (b) => telegram.open(parse(ChatId, b).chatId),
  '/api/telegram/transcribe': async (b) => {
    const { chatId, messageId } = parse(OneMessage, b);
    if (!assistant.allows(chatId)) throw new HttpError(403, NO_AI);
    const message = await telegram.message(chatId, messageId);
    if (!message) throw new HttpError(404, 'Nachricht nicht gefunden');
    await transcriber.run(chatId, message).catch((e: unknown) => {
      throw e instanceof HttpError ? e : new HttpError(502, 'Die Sprachnachricht ließ sich nicht umwandeln.');
    });
  },
  '/api/push/key': () => ({ key: push.publicKey }),
  '/api/push/subscribe': (b) => push.subscribe(parse(PushInput, b)),
  '/api/push/unsubscribe': (b) => push.unsubscribe(parse(PushTarget, b).endpoint),
  '/api/push/test': (b) => push.test(parse(PushTarget, b).endpoint),
  '/api/data': (b) => data.change(parse(Changes, b).changes),
  '/api/telegram/read': (b) => telegram.read(parse(ChatId, b).chatId),
  '/api/telegram/send': async (b) => {
    const { chatId, text, randomId, replyTo } = parse(Outgoing, b);
    return { message: await telegram.send(chatId, text, randomId, replyTo) };
  },
});

/** Der Inhalt kommt unverändert als Rumpf, alles Weitere steht in der Adresse. */
async function receiveFile(req: IncomingMessage, params: URLSearchParams, telegram: TelegramBridge) {
  const { chatId, randomId, replyTo, ...upload } = parse(Upload, Object.fromEntries(params));
  const body = new Uint8Array(await readBody(req, MAX_UPLOAD));
  if (!body.length) throw new HttpError(400, 'Die Datei ist leer');
  const file =
    upload.kind === 'voice' ? { ...upload, ...(await toVoice(body)), name: 'nachricht.ogg', mime: 'audio/ogg' } : { ...upload, file: body };
  return { message: await telegram.sendFile(chatId, file, randomId, replyTo) };
}

async function sendMedia(res: ServerResponse, params: URLSearchParams, telegram: TelegramBridge) {
  const { chatId, messageId } = parse(OneMessage, Object.fromEntries(params));
  const media = await telegram.media(chatId, messageId, params.has('preview'));
  const isVoice = media.mime === 'audio/ogg';
  const { stream, mime, size } = isVoice ? { stream: toMp3(media.stream), mime: 'audio/mpeg', size: undefined } : media;
  res.writeHead(200, {
    // Nie als Webseite ausliefern: Der Inhalt kommt von Fremden
    'content-type': /^(image\/(jpeg|png|webp|gif)|video\/|audio\/)/.test(mime) ? mime : 'application/octet-stream',
    'content-disposition': 'attachment',
    'content-security-policy': "default-src 'none'; sandbox",
    'x-content-type-options': 'nosniff',
    'cache-control': 'private, max-age=604800, immutable',
    vary: 'authorization',
    ...(size && { 'content-length': size }),
  });
  await pipeline(stream, res);
}

async function sendPhoto(res: ServerResponse, params: URLSearchParams, telegram: TelegramBridge) {
  const { chatId, photo } = parse(ChatId.extend({ photo: z.string().regex(/^-?\d{1,20}$/) }), Object.fromEntries(params));
  const bytes = await telegram.photo(chatId, photo);
  res.writeHead(200, {
    'content-type': 'image/jpeg',
    'x-content-type-options': 'nosniff',
    // Ein neues Bild bekommt eine neue Kennung und damit eine neue Adresse
    'cache-control': 'private, max-age=31536000, immutable',
    vary: 'authorization',
    'content-length': bytes.length,
  });
  res.end(bytes);
}

/** Hält die Verbindung offen und schickt erst den Stand, dann jede Änderung. */
async function streamEvents(res: ServerResponse, { telegram, assistant, transcriber, data }: Options) {
  res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
  const write = (e: ServerEvent) => void res.write(JSON.stringify(e) + '\n');
  const heartbeat = setInterval(write, 20_000, { type: 'ping' });
  // Zuerst anmelden: Was während des Ladens eintrifft, geht so nicht verloren
  // KI-Stand und eigene Daten gehören zu den Chats und werden erst danach verstanden
  const writeRest = () => {
    write(assistant.snapshot());
    write(data.snapshot());
  };
  const stops = [
    telegram.subscribe((e) => {
      write(e);
      if (e.type === 'chats') writeRest();
    }),
    assistant.subscribe(write),
    transcriber.subscribe(write),
    data.subscribe(write),
  ];
  res.on('close', () => {
    clearInterval(heartbeat);
    stops.forEach((stop) => stop());
  });
  write({ type: 'status', status: telegram.status });
  if (telegram.status !== 'ready') return;
  try {
    write({ type: 'chats', chats: await telegram.chats() });
    writeRest();
  } catch (e) {
    console.error('Chats nicht geladen:', e instanceof Error ? e.message : e);
    res.end(); // die App verbindet sich neu
  }
}

interface Options {
  code: string;
  telegram: TelegramBridge;
  ask: Ask;
  assistant: Assistant;
  transcriber: Transcriber;
  push: Push;
  data: UserData;
  vault?: Vault | null;
}

export function createApp(options: Options): Server {
  const { code, telegram } = options;
  const handlers = routes(options);
  const attempts = new Attempts();
  return createServer(async (req, res) => {
    // Gilt für alles, auch für Fehlerseiten: nicht in Suchmaschinen aufnehmen
    res.setHeader('x-robots-tag', 'noindex, nofollow, noarchive');
    try {
      let pathname: string;
      let params: URLSearchParams;
      try {
        const url = new URL(req.url ?? '/', 'http://localhost');
        pathname = decodeURIComponent(url.pathname);
        params = url.searchParams;
      } catch {
        throw new HttpError(400, 'Ungültige Adresse');
      }
      if (!pathname.startsWith('/api/')) {
        if (req.method !== 'GET') throw new HttpError(405, 'Nicht erlaubt');
        return await serveFile(pathname, res);
      }
      if (pathname === '/api/health' && req.method === 'GET') return void res.writeHead(200, { 'cache-control': 'no-store' }).end('ok');
      const client = clientOf(req);
      if (attempts.blocked(client)) throw new HttpError(429, 'Zu viele Versuche');
      if (!authorized(req, code)) {
        // Der erste Besuch ohne Code ist noch kein Rateversuch
        if (/^Bearer ./.test(req.headers.authorization ?? '')) attempts.fail(client);
        throw new HttpError(401, 'Zugangscode fehlt oder ist falsch');
      }
      if (pathname === '/api/session' && req.method === 'GET') return void res.writeHead(204, { 'cache-control': 'no-store' }).end();
      if (pathname === '/api/events' && req.method === 'GET') return await streamEvents(res, options);
      if (pathname === '/api/telegram/media' && req.method === 'GET') return await sendMedia(res, params, telegram);
      if (pathname === '/api/telegram/photo' && req.method === 'GET') return await sendPhoto(res, params, telegram);
      const reply = (body: unknown) =>
        void res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body ?? {}));
      if (pathname === '/api/telegram/upload' && req.method === 'POST') {
        if (req.headers['content-type'] !== 'application/octet-stream') throw new HttpError(415, 'Datei erwartet');
        return reply(await receiveFile(req, params, telegram));
      }
      const handler = Object.hasOwn(handlers, pathname) ? handlers[pathname] : undefined;
      if (!handler || req.method !== 'POST') throw new HttpError(404, 'Nicht gefunden');
      // Verhindert, dass fremde Webseiten den lokalen Server ohne CORS-Freigabe ansprechen.
      if (!req.headers['content-type']?.startsWith('application/json')) throw new HttpError(415, 'JSON erwartet');
      reply(await handler(await readJson(req)));
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error(e);
      if (res.headersSent) return void res.destroy();
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: e instanceof HttpError ? e.message : 'Interner Fehler' }));
    }
  });
}
