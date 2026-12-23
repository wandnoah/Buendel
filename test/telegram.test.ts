import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Attempts } from '../server/attempts.ts';
import { createApp } from '../server/app.ts';
import { Assistant } from '../server/assistant.ts';
import { Push } from '../server/push.ts';
import { Transcriber } from '../server/transcriber.ts';
import { UserData } from '../server/userdata.ts';
import { TelegramBridge } from '../server/telegram.ts';
import type { ServerEvent } from '../src/protocol.ts';
import { applyEvent, applyHistory, mergeMessages } from '../src/sync.ts';
import type { Chat, Message } from '../src/types.ts';
import { fakeTelegram, group, msg } from './fake-telegram.ts';

async function ready() {
  const fake = fakeTelegram({ signedIn: true });
  const bridge = new TelegramBridge(fake.client);
  const events: ServerEvent[] = [];
  await bridge.start();
  const stop = bridge.subscribe((e) => events.push(e));
  await bridge.chats();
  return { ...fake, raw: fake.events, bridge, events, stop };
}

describe('Anmeldung', () => {
  it('führt über Nummer, Code und Passwort', async () => {
    const { client } = fakeTelegram();
    const bridge = new TelegramBridge(client);
    await bridge.start();
    expect(bridge.status).toBe('signedOut');
    await expect(bridge.requestCode('+490000000')).rejects.toMatchObject({ status: 422 });
    await bridge.requestCode('+491111111');
    await expect(bridge.submitCode('1')).rejects.toThrow('Der Code stimmt nicht.');
    await bridge.submitCode('12345');
    expect(bridge.status).toBe('password');
    await expect(bridge.submitPassword('x')).rejects.toThrow('Das Passwort stimmt nicht.');
    await bridge.submitPassword('geheim');
    expect(bridge.status).toBe('ready');
    await bridge.logOut();
    expect(bridge.status).toBe('signedOut');
  });
  it('lehnt alles ab, solange nichts eingerichtet ist', async () => {
    const bridge = new TelegramBridge(null);
    await bridge.start();
    await expect(bridge.chats()).rejects.toMatchObject({ status: 409 });
  });
});

describe('Chats', () => {
  it('lässt Kanäle weg und benennt Anhänge', async () => {
    const { bridge, events, raw } = await ready();
    const chats = await bridge.chats();
    expect(chats.map((c) => c.name)).toEqual(['Anna Beispiel', 'Team Vertrieb']);
    expect(chats[1].last).toMatchObject({ author: 'Ben', text: 'Protokoll ist da', media: { kind: 'file', name: 'Protokoll.pdf' } });
    raw.onNewMessage.emit(msg(group(-1000000000033, 'Kanal', 'channel'), 'Werbung'));
    expect(events).toEqual([]);
  });
  it('meldet neue Nachrichten und zählt ungelesene', async () => {
    const { receive, events } = await ready();
    receive('anna', 'Noch da?');
    expect(events.at(-1)).toMatchObject({ type: 'message', chatId: 'tg11', unread: 2, message: { text: 'Noch da?' } });
  });
  it('sendet bei Wiederholung nicht doppelt', async () => {
    const { bridge, calls } = await ready();
    expect(await bridge.send('tg11', 'Hi', '123')).toMatchObject({ mine: true, text: 'Hi' });
    expect(await bridge.send('tg11', 'Hi', '123')).toBeNull();
    expect(calls.filter((c) => c.name === 'sendText')).toHaveLength(1);
  });
  it('schreibt nur in bekannte Chats', async () => {
    const { bridge } = await ready();
    await expect(bridge.send('tg999', 'Hi', '1')).rejects.toMatchObject({ status: 404 });
    await expect(bridge.send('mara', 'Hi', '1')).rejects.toMatchObject({ status: 400 });
  });
  it('zeigt online nur bei geöffneter App', async () => {
    const { calls, stop } = await ready();
    stop();
    expect(calls.filter((c) => c.name === 'setOnline').map((c) => c.args[0])).toEqual([true, false]);
  });
  it('lässt „schreibt“ ablaufen', async () => {
    const { events: got, raw } = await ready();
    vi.useFakeTimers();
    raw.onUserTyping.emit({ chatId: 11, status: 'typing' });
    expect(got.at(-1)).toEqual({ type: 'typing', chatId: 'tg11', on: true });
    vi.advanceTimersByTime(6000);
    expect(got.at(-1)).toEqual({ type: 'typing', chatId: 'tg11', on: false });
  });
  afterEach(() => void vi.useRealTimers());
});

describe('Server', () => {
  it('schützt die Schnittstelle und liefert den Stand als Strom', async () => {
    const { bridge } = await ready();
    const ask = vi.fn(async () => ({ summary: 'Kurz' }));
    const dir = mkdtempSync(join(tmpdir(), 'ki-'));
    const transcriber = new Transcriber({ telegram: bridge, recognize: null, file: join(dir, 'texte.json') });
    const app = createApp({
      code: 'ein-langer-code', telegram: bridge, ask, transcriber,
      assistant: new Assistant({ telegram: bridge, ask, transcriber, file: join(dir, 'ki.json') }),
      push: new Push({ telegram: bridge, file: join(dir, 'push.json'), subject: 'https://localhost' }),
      data: new UserData(join(dir, 'daten.json')),
    });
    await new Promise<void>((r) => app.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
    const headers = { authorization: 'Bearer ein-langer-code', 'content-type': 'application/json' };
    try {
      for (const path of ['/api/events', '/api/telegram/send']) expect((await fetch(url + path)).status).toBe(401);
      const post = (path: string, body: unknown, h: Record<string, string> = headers) => fetch(url + path, { method: 'POST', headers: h, body: JSON.stringify(body) });
      expect((await post('/api/telegram/read', { chatId: 'tg11' }, { ...headers, 'content-type': 'text/plain' })).status).toBe(415);
      expect((await post('/api/telegram/send', { chatId: 'tg11', text: ' ', randomId: '1' })).status).toBe(400);
      expect((await post('/api/constructor', {})).status).toBe(404);
      expect((await (await post('/api/telegram/history', { chatId: 'tg11' })).json()).messages.map((m: Message) => m.text)[0]).toBe('Hallo!');

      const request = { task: 'summary', chatId: 'tg11', chatName: 'Anna', tone: 'locker', today: 'heute', context: '', messages: [{ from: 'Anna', text: 'x', date: '2026-12-22' }] };
      expect((await post('/api/ai', request)).status).toBe(403);
      expect(ask).not.toHaveBeenCalled();
      expect((await post('/api/ai/chat', { chatId: 'tg11', consent: true })).status).toBe(200);
      // Zustimmung allein genügt nicht, solange die KI für Telegram aus ist
      expect((await post('/api/ai', request)).status).toBe(403);
      expect((await post('/api/telegram/transcribe', { chatId: 'tg11', messageId: '1' })).status).toBe(403);
      expect((await post('/api/ai', { ...request, chatId: 'wa11' })).status).toBe(404);
      const settings = { autoReply: false, hidden: false, tone: 'locker', timeZone: 'Europe/Berlin' };
      expect((await post('/api/ai/settings', settings)).status).toBe(200);
      expect((await post('/api/ai', request)).status).toBe(403);
      expect(ask).not.toHaveBeenCalled();
      expect((await post('/api/ai/settings', { ...settings, ai: true })).status).toBe(200);
      expect((await post('/api/ai', request)).status).toBe(200);
      expect((await post('/api/ai/settings', { autoReply: true, hidden: false, tone: 'locker', timeZone: 'Mond/Krater' })).status).toBe(400);

      const reader = (await fetch(`${url}/api/events`, { headers })).body!.pipeThrough(new TextDecoderStream()).getReader();
      let text = '';
      while (text.split('\n').length < 4) text += (await reader.read()).value;
      const [status, chats, ai] = text.trim().split('\n').map((l) => JSON.parse(l));
      expect(status).toEqual({ type: 'status', status: 'ready' });
      expect(chats.chats).toHaveLength(2);
      expect(ai).toMatchObject({ type: 'ai', full: true, chats: { tg11: { consent: true } } });
      await reader.cancel();
    } finally {
      app.closeAllConnections();
      app.close();
    }
  });
});

describe('Abgleich in der App', () => {
  const m = (id: string, at: number, extra: Partial<Message> = {}): Message => ({ id, at, mine: false, text: id, ...extra });
  const chat = (id: string, messages: Message[], extra: Partial<Chat> = {}): Chat => ({ id, name: id, network: 'telegram', live: true, unread: 0, draft: '', messages, ...extra });
  const remote = { id: 'tg1', name: 'Neu', group: false, unread: 3, pinned: false, archived: false, muted: false, last: m('5', 5) };

  it('ersetzt Testdaten, behält aber Entwurf und Pin', () => {
    const [c, ...rest] = applyEvent([chat('mara', []), chat('tg1', [m('4', 4)], { draft: 'Hey', pinned: true })], { type: 'chats', chats: [remote] }, null);
    expect(rest).toEqual([]);
    expect(c).toMatchObject({ name: 'Neu', draft: 'Hey', pinned: true, unread: 3 });
    expect(c.messages.map((x) => x.id)).toEqual(['4', '5']);
  });
  it('holt archivierte Chats zurück, wenn inzwischen etwas Neues kam', () => {
    const archived = (at: number) => applyEvent([chat('tg1', [m('4', at)], { archived: true })], { type: 'chats', chats: [remote] }, null)[0].archived;
    expect(archived(4)).toBe(false);
    expect(archived(5)).toBe(true);
  });
  it('verdoppelt nichts und sortiert', () => {
    expect(mergeMessages([m('1', 1), m('3', 3)], [m('2', 2), m('3', 3)]).map((x) => x.id)).toEqual(['1', '2', '3']);
  });
  it('löscht nur im richtigen Chat', () => {
    const chats = [chat('tg1', [m('7', 1)]), chat('tg-1000000000022', [m('7', 1)])];
    const without = applyEvent(chats, { type: 'delete', ids: ['7'] }, null);
    expect(without.map((c) => c.messages.length)).toEqual([0, 1]);
    const within = applyEvent(chats, { type: 'delete', chatId: 'tg-1000000000022', ids: ['7'] }, null);
    expect(within.map((c) => c.messages.length)).toEqual([1, 0]);
  });
  it('behält beim Nachladen nicht Gesendetes', () => {
    const c = chat('tg1', [m('1', 1), m('out-9', 2, { mine: true, status: 'failed' }), m('gelöscht', 1)]);
    expect(applyHistory(c, [m('1', 1), m('3', 3)]).map((x) => x.id)).toEqual(['1', 'out-9', '3']);
  });
});

describe('Zugangssperre', () => {
  it('bremst falsche Codes je Adresse und hält Suchmaschinen fern', async () => {
    const { bridge } = await ready();
    const dir = mkdtempSync(join(tmpdir(), 'sperre-'));
    const ask = vi.fn(async () => ({}));
    const transcriber = new Transcriber({ telegram: bridge, recognize: null, file: join(dir, 'texte.json') });
    const app = createApp({
      code: 'ein-langer-code', telegram: bridge, ask, transcriber,
      assistant: new Assistant({ telegram: bridge, ask, transcriber, file: join(dir, 'ki.json') }),
      push: new Push({ telegram: bridge, file: join(dir, 'push.json'), subject: 'https://localhost' }),
      data: new UserData(join(dir, 'daten.json')),
    });
    await new Promise<void>((r) => app.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
    const from = (ip: string, code?: string, path = '/api/session') =>
      fetch(url + path, { headers: { 'x-forwarded-for': `9.9.9.9, ${ip}`, ...(code && { authorization: `Bearer ${code}` }) } });
    try {
      for (let i = 0; i < 12; i++) expect((await from('1.1.1.1')).status).toBe(401);
      for (let i = 0; i < 10; i++) expect((await from('1.1.1.1', 'geraten')).status).toBe(401);
      expect((await from('1.1.1.1', 'ein-langer-code')).status).toBe(429);
      expect((await from('2.2.2.2', 'ein-langer-code')).status).toBe(204);
      for (const path of ['/', '/api/health', '/api/events']) expect((await from('2.2.2.2', undefined, path)).headers.get('x-robots-tag')).toContain('noindex');
      const paths = ['events', 'session', 'ai', 'ai/chat', 'ai/settings', 'ai/prepare', 'vault', 'vault/folder', 'data', 'push/key', 'push/subscribe', 'push/unsubscribe', 'push/test',
        ...['phone', 'code', 'password', 'cancel', 'logout', 'history', 'edit', 'delete', 'react', 'mute', 'search', 'open', 'transcribe', 'read', 'send', 'media', 'photo', 'upload'].map((x) => `telegram/${x}`)];
      for (const path of paths) for (const method of ['GET', 'POST']) expect((await fetch(`${url}/api/${path}`, { method })).status, path).toBe(401);
    } finally {
      app.closeAllConnections();
      app.close();
    }
  });
  it('gibt nach einer Minute wieder frei', () => {
    const attempts = new Attempts();
    for (let i = 0; i < 10; i++) attempts.fail('a', 1000);
    expect(attempts.blocked('a', 2000)).toBe(true);
    expect(attempts.blocked('a', 62_000)).toBe(false);
    attempts.fail('a', 62_000);
    expect(attempts.blocked('a', 62_001)).toBe(false);
  });
});
