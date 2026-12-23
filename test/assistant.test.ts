import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Assistant } from '../server/assistant.ts';
import { TelegramBridge } from '../server/telegram.ts';
import { Transcriber, type Recognize } from '../server/transcriber.ts';
import type { AiRequest } from '../src/ai/prompts.ts';
import { applyAi, applySettings, pendingAi, settingsPending } from '../src/ai/sync.ts';
import type { AiSettings, ChatAi } from '../src/protocol.ts';
import { seed } from '../src/seed.ts';
import type { State } from '../src/types.ts';
import { fakeTelegram } from './fake-telegram.ts';

const ON: AiSettings = { ai: true, autoReply: true, hidden: false, tone: 'locker', timeZone: 'Europe/Berlin' };
const TEAM = 'tg-1000000000022';
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ki-'));
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

async function setup(perDay?: number) {
  const fake = fakeTelegram({ signedIn: true });
  const telegram = new TelegramBridge(fake.client);
  const ask = vi.fn(async (r: AiRequest, _signal?: AbortSignal): Promise<unknown> => ({ reply: `Zu: ${r.messages.at(-1)!.text}`, context: 'Angebot', sources: [] }));
  const recognize = vi.fn<Recognize>(async () => 'Geht es auch am Montag?');
  const transcriber = new Transcriber({ telegram, recognize, file: join(dir, 'texte.json') });
  const create = () => new Assistant({ telegram, ask, transcriber, file: join(dir, 'ki.json'), perDay });
  const assistant = create();
  await telegram.start();
  await vi.advanceTimersByTimeAsync(0);
  const of = (id = 'tg11') => (assistant.snapshot() as { chats: Record<string, ChatAi> }).chats[id];
  return { ...fake, telegram, ask, assistant, create, of, recognize, transcriber };
}

describe('Entwürfe auf dem Server', () => {
  it('schickt ohne Zustimmung und ohne Einstellungen nichts an die KI', async () => {
    const { ask, assistant, receive } = await setup();
    receive('anna', 'Hallo?');
    await vi.advanceTimersByTimeAsync(60_000);
    assistant.configure(ON);
    receive('anna', 'Noch da?');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ask).not.toHaveBeenCalled();
  });
  it('bereitet bei geschlossener App vor, einmal je Schwung, und sendet nie', async () => {
    const { ask, assistant, receive, calls, of } = await setup();
    assistant.configure(ON);
    assistant.patch('tg11', { consent: true });
    await vi.advanceTimersByTimeAsync(10);
    expect(of()).toMatchObject({ context: 'Angebot', suggestion: { text: 'Zu: Schickst du mir bitte das Angebot bis Freitag?' } });
    receive('anna', 'Super');
    await vi.advanceTimersByTimeAsync(2000);
    const last = receive('anna', 'Wann passt es?');
    await vi.advanceTimersByTimeAsync(3000);
    expect(ask).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(ask.mock.calls[1][0]).toMatchObject({ task: 'draft', context: 'Angebot' });
    expect(of().suggestion).toMatchObject({ messageId: String(last.id), text: 'Zu: Wann passt es?' });
    // Weder als online noch als gelesen gemeldet, und nichts verschickt
    expect(calls.filter((c) => ['sendText', 'readHistory', 'setOnline'].includes(c.name))).toEqual([]);
  });
  it('bricht ab, wenn die Zustimmung zurückgenommen oder geantwortet wird', async () => {
    const { ask, assistant, receive, telegram, of } = await setup();
    assistant.configure(ON);
    let finish = (_: unknown) => {};
    ask.mockImplementation(() => new Promise((r) => (finish = r)));
    assistant.patch('tg11', { consent: true });
    await vi.advanceTimersByTimeAsync(10);
    expect(of().status).toBe('running');
    assistant.patch('tg11', { consent: false });
    expect(ask.mock.calls[0][1]!.aborted).toBe(true);
    finish({ reply: 'zu spät', context: 'x', sources: [] });
    await vi.advanceTimersByTimeAsync(10);
    expect(of()).toEqual({ consent: false, status: undefined });

    assistant.patch('tg11', { consent: true });
    receive('anna', 'Und?');
    await vi.advanceTimersByTimeAsync(5000);
    expect(ask).toHaveBeenCalledTimes(2);
    await telegram.send('tg11', 'Ja', '1');
    expect(ask.mock.calls[1][1]!.aborted).toBe(true);
  });
  it('wartet in Gruppen auf eine Pause, beim Öffnen nicht', async () => {
    const { ask, assistant, receive } = await setup();
    assistant.configure(ON);
    assistant.patch(TEAM, { consent: true });
    await vi.advanceTimersByTimeAsync(10);
    expect(ask).toHaveBeenCalledTimes(1);
    receive('team', 'Wer kommt mit?');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(ask).toHaveBeenCalledTimes(1);
    assistant.prepare(TEAM);
    await vi.advanceTimersByTimeAsync(10);
    expect(ask).toHaveBeenCalledTimes(2);
  });
  it('versucht es nach Fehlern höchstens dreimal und hält die Tagesgrenze ein', async () => {
    const { ask, assistant, of } = await setup();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    assistant.configure(ON);
    ask.mockRejectedValue(new Error('weg'));
    assistant.patch('tg11', { consent: true });
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(ask).toHaveBeenCalledTimes(3);
    expect(of().status).toBe('failed');

    const limited = await setup(1);
    limited.assistant.configure(ON);
    limited.assistant.patch('tg11', { consent: true });
    await vi.advanceTimersByTimeAsync(10);
    limited.receive('anna', 'Noch eine');
    await vi.advanceTimersByTimeAsync(5000);
    expect(limited.ask.mock.calls.length).toBeLessThanOrEqual(1);
    expect(limited.of().status).toBe('failed');
  });
  it('merkt sich alles über Neustarts und vergisst es beim Abmelden', async () => {
    const { assistant, create, telegram, of } = await setup();
    assistant.configure(ON);
    assistant.patch('tg11', { consent: true });
    await vi.advanceTimersByTimeAsync(10);
    await assistant.flush();
    const again = create();
    expect(again.allows('tg11')).toBe(true);
    expect(again.snapshot()).toMatchObject({ settings: ON, chats: { tg11: { suggestion: { sources: [] } } } });
    await telegram.logOut();
    expect(of()).toBeUndefined();
    expect(assistant.allows('tg11')).toBe(false);
    await Promise.all([assistant.flush(), again.flush()]);
  });
  it('ist ohne Schalter aus, bricht beim Ausschalten ab und bleibt bei bisherigen Nutzern an', async () => {
    const { ask, assistant, create, of } = await setup();
    assistant.configure({ ...ON, ai: undefined });
    assistant.patch('tg11', { consent: true });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ask).not.toHaveBeenCalled();
    ask.mockImplementation(() => new Promise(() => {}));
    assistant.configure(ON);
    await vi.advanceTimersByTimeAsync(10);
    expect(of().status).toBe('running');
    assistant.configure({ ...ON, ai: false });
    expect(ask.mock.calls[0][1]!.aborted).toBe(true);
    expect(assistant.allows('tg11')).toBe(false);
    await assistant.flush();
    expect(create().allows('tg11')).toBe(false);

    const { ai: _, ...before } = ON;
    writeFileSync(join(dir, 'ki.json'), JSON.stringify({ settings: before, chats: { tg11: { consent: true } } }));
    const updated = create();
    expect([updated.allows('tg11'), updated.allows('tg12')]).toEqual([true, false]);
    await updated.flush();
  });
  it('erstellt nach dem Sperren eines Ordners alles neu', async () => {
    const { ask, assistant, of } = await setup();
    assistant.configure(ON);
    assistant.patch('tg11', { consent: true });
    await vi.advanceTimersByTimeAsync(10);
    assistant.discardAll();
    expect(of().suggestion).toBeUndefined();
    await vi.advanceTimersByTimeAsync(10);
    expect(ask).toHaveBeenCalledTimes(2);
    await assistant.flush();
  });
});

describe('Abgleich des KI-Stands', () => {
  const live = (extra: Partial<State> = {}): State => ({
    ...seed(), suggestions: {}, contacts: {},
    chats: [{ id: 'tg1', name: 'A', network: 'telegram', live: true, unread: 0, draft: '', messages: [] }],
    ...extra,
  });
  const remote: ChatAi = { consent: true, context: 'Server', suggestion: { messageId: '5', text: 'Hi' } };

  it('übernimmt den Server, behält aber eigene Änderungen bis zur Meldung', () => {
    const first = applyAi(live(), { tg1: remote }, true);
    expect(first.chats[0].aiConsent).toBe(true);
    expect(first.contacts.tg1.context).toBe('Server');
    expect(pendingAi(first)).toEqual([]);

    const edited = { ...first, contacts: { tg1: { context: 'Von mir' } } };
    const second = applyAi(edited, { tg1: { ...remote, context: 'Server neu' } }, true);
    expect(second.contacts.tg1.context).toBe('Von mir');
    expect(pendingAi(second)).toEqual([{ chatId: 'tg1', patch: { context: 'Von mir' } }]);
    expect(pendingAi(applyAi(second, { tg1: { ...remote, context: 'Von mir' } }, false))).toEqual([]);
  });
  it('lässt eine offline zurückgenommene Zustimmung nicht wieder aufleben', () => {
    const first = applyAi(live(), { tg1: remote }, true);
    const revoked = { ...first, chats: [{ ...first.chats[0], aiConsent: false }], contacts: {}, suggestions: {} };
    const after = applyAi(revoked, { tg1: remote }, true);
    expect(after.chats[0].aiConsent).toBe(false);
    expect(after.suggestions).toEqual({});
    expect(pendingAi(after)[0].patch).toMatchObject({ consent: false, context: '' });
  });
  it('hält Verworfenes verworfen und gleicht Einstellungen ab', () => {
    const discarded = live({ suggestions: { tg1: { messageId: '5', text: '' } } });
    expect(applyAi(discarded, { tg1: remote }, true).suggestions.tg1.text).toBe('');
    expect(settingsPending(live())).toBe(true);
    const synced = applySettings(live(), { ...ON, tone: 'neutral', hidden: true });
    expect(synced.settings).toMatchObject({ tone: 'neutral', hidden: ['telegram'] });
    const changed = { ...synced, settings: { ...synced.settings, autoReply: false } };
    expect(applySettings(changed, { ...ON, hidden: true }).settings).toMatchObject({ autoReply: false, tone: 'locker' });
    expect(settingsPending(applySettings(live(), ON))).toBe(false);
    expect(applySettings(live(), { ...ON, ai: false }).settings.ai).not.toContain('telegram');
  });
});
