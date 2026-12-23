import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app.ts';
import { Assistant } from '../server/assistant.ts';
import { Push, type SendPush } from '../server/push.ts';
import { TelegramBridge } from '../server/telegram.ts';
import { openAi, paragraphs, Transcriber, type Recognize } from '../server/transcriber.ts';
import { UserData } from '../server/userdata.ts';
import type { ServerEvent } from '../src/protocol.ts';
import { fakeTelegram, photo, profilePhoto, tone, voice } from './fake-telegram.ts';

let dir: string;
let close: (() => void) | undefined;
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'medien-'))));
afterEach(() => {
  close?.();
  close = undefined;
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

async function setup() {
  const fake = fakeTelegram({ signedIn: true });
  const telegram = new TelegramBridge(fake.client);
  const recognize = vi.fn<Recognize>(async () => 'Am Montag um zehn?');
  const transcriber = new Transcriber({ telegram, recognize, file: join(dir, 'texte.json') });
  const ask = vi.fn(async (_: unknown) => ({ reply: 'Passt', context: 'Termin', sources: [] }));
  const assistant = new Assistant({ telegram, ask, transcriber, file: join(dir, 'ki.json') });
  const sent: { title: string; body: string; url: string; badge?: number }[] = [];
  const send = vi.fn<SendPush>(async (_, payload) => void sent.push(JSON.parse(payload)));
  const push = new Push({ telegram, file: join(dir, 'push.json'), subject: 'https://localhost', send });
  const data = new UserData(join(dir, 'daten.json'));
  const events: ServerEvent[] = [];
  telegram.observe((e) => events.push(e));
  await telegram.start();
  await telegram.chats();
  const app = createApp({ code: 'ein-langer-code', telegram, ask, assistant, transcriber, push, data });
  await new Promise<void>((r) => app.listen(0, '127.0.0.1', r));
  close = () => {
    app.closeAllConnections();
    app.close();
  };
  const url = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
  const authorization = 'Bearer ein-langer-code';
  const post = (path: string, body: unknown) => fetch(url + path, { method: 'POST', headers: { authorization, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const media = (id: number) => fetch(`${url}/api/telegram/media?chatId=tg11&messageId=${id}`, { headers: { authorization } });
  const upload = (params: Record<string, string>, body: Uint8Array) =>
    fetch(`${url}/api/telegram/upload?${new URLSearchParams({ chatId: 'tg11', caption: '', ...params })}`, {
      method: 'POST', headers: { authorization, 'content-type': 'application/octet-stream' }, body: body as Uint8Array<ArrayBuffer>,
    });
  return { ...fake, telegram, transcriber, assistant, recognize, ask, push, send, sent, data, events, post, media, upload, url };
}

describe('Anhänge', () => {
  it('liefert Fotos nur mit Zugangscode und Sprachnachrichten als MP3', async () => {
    const { receive, media, url } = await setup();
    const picture = receive('anna', 'Schau', photo());
    expect((await fetch(`${url}/api/telegram/media?chatId=tg11&messageId=${picture.id}`)).status).toBe(401);
    const res = await media(picture.id);
    expect([res.status, res.headers.get('content-type'), (await res.arrayBuffer()).byteLength]).toEqual([200, 'image/jpeg', photo().fileSize]);
    const sound = await media(receive('anna', '', voice()).id);
    expect(sound.headers.get('content-type')).toBe('audio/mpeg');
    expect((await sound.arrayBuffer()).byteLength).toBeGreaterThan(1000);
  });
  it('gibt Einmal-Inhalte weder heraus noch an KI und Spracherkennung', async () => {
    const { receive, media, events, assistant, recognize, ask, post } = await setup();
    assistant.configure({ ai: true, autoReply: true, hidden: false, tone: 'locker', timeZone: 'Europe/Berlin' });
    assistant.patch('tg11', { consent: true });
    const once = receive('anna', 'Nur einmal', photo({ ttlSeconds: 10 }));
    const spoken = receive('anna', '', voice({ ttlSeconds: 2147483647 }));
    expect(events.at(-1)).toMatchObject({ message: { once: true, text: '' } });
    expect((events.at(-1) as { message: object }).message).not.toHaveProperty('media.kind');
    expect((await media(once.id)).status).toBe(404);
    expect((await post('/api/telegram/transcribe', { chatId: 'tg11', messageId: String(spoken.id) })).status).toBe(422);
    expect(recognize).not.toHaveBeenCalled();
    expect(JSON.stringify(ask.mock.calls)).not.toContain('Nur einmal');
  });
  it('sendet Fotos mit Unterschrift und wandelt Aufnahmen um', async () => {
    const { upload, calls } = await setup();
    const res = await upload({ randomId: '5', kind: 'photo', name: 'foto.jpg', mime: 'image/jpeg', caption: 'Da!' }, photo().content);
    expect((await res.json()).message).toMatchObject({ mine: true, text: 'Da!', media: { kind: 'photo' } });
    const spoken = await upload({ randomId: '6', kind: 'voice', name: 'aufnahme', mime: 'audio/mp4', replyTo: '101' }, tone(2));
    expect((await spoken.json()).message).toMatchObject({ media: { kind: 'voice', duration: 2 } });
    const [, media, params] = calls.filter((c) => c.name === 'sendMedia')[1].args as [number, { file: Uint8Array; waveform: number[] }, object];
    expect(Buffer.from(media.file).subarray(0, 4).toString()).toBe('OggS');
    expect(media.waveform.length).toBe(100);
    expect(Math.max(...media.waveform)).toBeLessThan(32);
    expect(params).toMatchObject({ replyTo: 101 });
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    expect((await upload({ randomId: '7', kind: 'voice', name: 'x', mime: 'audio/mp4' }, new Uint8Array([1, 2, 3]))).status).toBe(422);
  });
  it('bearbeitet, löscht, reagiert, sucht und öffnet neue Chats', async () => {
    const { post, events, calls } = await setup();
    const { message } = await (await post('/api/telegram/send', { chatId: 'tg11', text: 'Hai', randomId: '9', replyTo: 101 })).json();
    await post('/api/telegram/edit', { chatId: 'tg11', messageId: message.id, text: 'Hi' });
    expect(events.at(-1)).toMatchObject({ type: 'edit', message: { text: 'Hi', edited: true } });
    await post('/api/telegram/react', { chatId: 'tg11', messageId: message.id, emoji: '👍' });
    expect(events.at(-1)).toMatchObject({ type: 'edit', message: { reactions: [{ emoji: '👍', mine: true }] } });
    await post('/api/telegram/delete', { chatId: 'tg11', messageId: message.id, forAll: false });
    expect(calls.find((c) => c.name === 'delete')!.args[2]).toEqual({ revoke: false });
    expect(events.at(-1)).toEqual({ type: 'delete', chatId: 'tg11', ids: [message.id] });
    expect(await (await post('/api/telegram/search', { query: 'Angebot' })).json()).toMatchObject({ people: [{ id: 'tg13', name: 'Clara Neu' }], messages: [{ chatId: 'tg11' }] });
    expect((await post('/api/telegram/send', { chatId: 'tg13', text: 'Hallo', randomId: '10' })).status).toBe(404);
    await post('/api/telegram/open', { chatId: 'tg13' });
    expect((await post('/api/telegram/send', { chatId: 'tg13', text: 'Hallo', randomId: '10' })).status).toBe(200);
  });
});

describe('Mitschriften', () => {
  it('entstehen nur mit Zustimmung, fließen in den Entwurf und verschwinden wieder', { timeout: 12_000 }, async () => {
    const { receive, assistant, recognize, ask, telegram, post } = await setup();
    assistant.configure({ ai: true, autoReply: true, hidden: false, tone: 'locker', timeZone: 'Europe/Berlin' });
    const first = receive('anna', '', voice());
    expect((await post('/api/telegram/transcribe', { chatId: 'tg11', messageId: String(first.id) })).status).toBe(403);
    expect(recognize).not.toHaveBeenCalled();
    assistant.patch('tg11', { consent: true });
    await vi.waitFor(() => expect(ask).toHaveBeenCalled(), 9000);
    expect(recognize).toHaveBeenCalledTimes(1);
    expect(recognize.mock.calls[0][0].keywords).toContain('Anna Beispiel');
    expect(JSON.stringify(ask.mock.calls[0][0])).toContain('Am Montag um zehn?');
    expect((await telegram.history('tg11')).at(-1)!.transcript).toEqual({ status: 'done', text: 'Am Montag um zehn?' });
    assistant.patch('tg11', { consent: false });
    expect((await telegram.history('tg11')).at(-1)!.transcript).toBeUndefined();
  });
  it('gliedert lange Texte, ohne sie zu ändern', () => {
    const long = 'Das ist ein ganz normaler Satz mit etwas Inhalt. '.repeat(20).trim();
    expect(paragraphs(long).split('\n\n').length).toBeGreaterThan(1);
    expect(paragraphs(long).replace(/\n\n/g, ' ')).toBe(long);
    expect(paragraphs(' Kurz. ')).toBe('Kurz.');
  });
  it('fragt OpenAI ohne Namen noch einmal, wenn die Anfrage abgelehnt wird', async () => {
    const bodies: FormData[] = [];
    vi.stubGlobal('fetch', async (_: string, init: { body: FormData }) => {
      bodies.push(init.body);
      return bodies.length === 1 ? new Response('nein', { status: 400 }) : Response.json({ text: 'Hallo' });
    });
    expect(await openAi('k')({ file: new Uint8Array(3), mime: 'audio/ogg', keywords: ['Anna'] }, new AbortController().signal)).toBe('Hallo');
    expect(bodies.map((b) => b.getAll('keywords[]').length)).toEqual([1, 0]);
    expect(bodies[0].get('model')).toBe('gpt-transcribe');
  });
});

describe('Mitteilungen', () => {
  const device = { endpoint: 'https://push.example/1', keys: { p256dh: 'a', auth: 'b' }, preview: true };
  it('klingeln nur bei geschlossener App und nicht aus stummen Chats', async () => {
    const { receive, push, sent, telegram, post } = await setup();
    push.subscribe(device);
    receive('anna', 'Bist du da?');
    expect(sent).toEqual([{ title: 'Anna Beispiel', body: 'Bist du da?', url: '/#chat-tg11', tag: 'tg11', badge: 2 }]);
    const stop = telegram.subscribe(() => {});
    receive('anna', 'App ist offen');
    stop();
    await post('/api/telegram/mute', { chatId: 'tg11', muted: true });
    receive('anna', 'Stumm');
    expect(sent).toHaveLength(1);
  });
  it('verraten ohne Vorschau keinen Text und vergessen abgemeldete Geräte', async () => {
    const { receive, push, sent, send } = await setup();
    push.subscribe({ ...device, preview: false });
    receive('anna', 'Geheim');
    expect(sent[0].body).toBe('Neue Nachricht');
    send.mockRejectedValueOnce(Object.assign(new Error('weg'), { statusCode: 410 }));
    receive('anna', 'Noch eine');
    await new Promise((r) => setTimeout(r, 5));
    receive('anna', 'Und noch eine');
    expect(send).toHaveBeenCalledTimes(2);
  });
});

it('bewahrt eigene Daten über einen Neustart', async () => {
  const { data, post } = await setup();
  await post('/api/data', { changes: { 'task:1': { title: 'A' }, 'task:2': { title: 'B' } } });
  await post('/api/data', { changes: { 'task:2': null } });
  expect((await post('/api/data', { changes: { __proto: 1 } })).status).toBe(400);
  await data.flush();
  expect(new UserData(join(dir, 'daten.json')).snapshot()).toEqual({ type: 'data', full: true, records: { 'task:1': { title: 'A' } } });
});

describe('Profilbilder', () => {
  it('lädt jedes Bild mit einer Anfrage und nur mit Zugangscode', async () => {
    const { url, telegram, calls } = await setup();
    const path = `${url}/api/telegram/photo?chatId=tg11&photo=1`;
    const headers = { authorization: 'Bearer ein-langer-code' };
    const [anna, team] = await telegram.chats();
    expect([anna.photo, team.photo]).toEqual(['1', undefined]);
    expect((await fetch(path)).status).toBe(401);
    const both = await Promise.all([fetch(path, { headers }), fetch(path, { headers })]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    expect(both[0].headers.get('cache-control')).toContain('immutable');
    expect(calls.filter((c) => c.name === 'downloadAsBuffer').map((c) => c.args)).toEqual([[{ photo: 1 }, { limit: 65_536 }]]);
    expect((await fetch(path.replace('tg11', 'tg-1000000000022'), { headers })).status).toBe(404);
  });
  it('versucht es nach einem Fehler neu und erkennt ein neues Bild', async () => {
    const { telegram, state, anna } = await setup();
    state.failPhoto = true;
    await expect(telegram.photo('tg11', '1')).rejects.toThrow('Netz weg');
    state.failPhoto = false;
    expect((await telegram.photo('tg11', '1')).length).toBeGreaterThan(0);
    anna.photo = profilePhoto(2);
    expect((await telegram.chats())[0].photo).toBe('2');
    expect(() => telegram.photo('tg11', '1')).toThrow('Kein Profilbild');
    expect((await telegram.photo('tg11', '2')).length).toBeGreaterThan(0);
  });
});
