import { describe, expect, it } from 'vitest';
import { buildPrompt, readDraft } from '../src/ai/prompts.ts';
import { nextDraft, QUIET_MS, type Situation } from '../src/ai/schedule.ts';
import { seed } from '../src/seed.ts';
import type { Chat, State } from '../src/types.ts';

const now = new Date(2026, 11, 22, 12).getTime();
const chat = (id: string, ago: number, extra: Partial<Chat> = {}): Chat => ({
  id, name: id, network: 'telegram', unread: 1, draft: '',
  messages: [{ id: `${id}-1`, mine: false, text: 'Hi', at: now - ago }], ...extra,
});
const state = (chats: Chat[], extra: Partial<State> = {}): State => ({ ...seed(now), suggestions: {}, chats, ...extra });
const at = (s: Partial<Situation> = {}): Situation => ({ openChat: null, since: 0, typing: {}, failed: new Map(), now, ...s });

describe('Automatische Entwürfe', () => {
  it('wartet, bis ein Schwung Nachrichten vorbei ist', () => {
    expect(nextDraft(state([chat('a', 1000)]), at())).toMatchObject({ chatId: 'a', wait: QUIET_MS - 1000 });
    expect(nextDraft(state([chat('a', 60_000)]), at())?.wait).toBe(0);
    expect(nextDraft(state([chat('a', 60_000)]), at({ typing: { a: true } }))?.wait).toBe(QUIET_MS);
    // Uhr des Servers geht vor: trotzdem nicht länger warten
    expect(nextDraft(state([chat('a', -60_000)]), at())?.wait).toBe(QUIET_MS);
  });
  it('nimmt fertige Aufträge vor wartenden, dann den offenen Chat', () => {
    expect(nextDraft(state([chat('neu', 0), chat('alt', 60_000)]), at())?.chatId).toBe('alt');
    expect(nextDraft(state([chat('a', 10_000), chat('b', 60_000)]), at({ openChat: 'b' }))?.chatId).toBe('b');
  });
  it('überlässt echte Chats dem Server', () => {
    expect(nextDraft(state([chat('a', 60_000, { live: true, aiConsent: true })]), at({ openChat: 'a' }))).toBeNull();
  });
  it('lässt aus, was keinen Entwurf braucht', () => {
    const own = chat('a', 60_000);
    own.messages.push({ id: 'x', mine: true, text: 'Ja', at: now });
    const done = { suggestions: { a: { messageId: 'a-1', text: '' } } };
    expect(nextDraft(state([own]), at({ openChat: 'a' }))).toBeNull();
    expect(nextDraft(state([chat('a', 60_000)], done), at())).toBeNull();
    expect(nextDraft(state([chat('a', 60_000)]), at({ failed: new Map([['a', 'a-1']]) }))).toBeNull();
    const off = state([chat('a', 60_000)]);
    expect(nextDraft({ ...off, settings: { ...off.settings, autoReply: false } }, at({ openChat: 'a' }))).toBeNull();
    expect(nextDraft({ ...off, settings: { ...off.settings, ai: [] } }, at({ openChat: 'a' }))).toBeNull();
    // Gesperrte Dienste bleiben zu, auch wenn sie in den Einstellungen stehen
    expect(nextDraft({ ...state([chat('a', 60_000, { network: 'whatsapp' })]), settings: { ...off.settings, ai: ['whatsapp'] } }, at({ openChat: 'a' }))).toBeNull();
  });
  it('bereitet Älteres erst beim Öffnen vor', () => {
    const old = state([chat('a', 60_000)]);
    expect(nextDraft(old, at({ since: now - 1000 }))).toBeNull();
    expect(nextDraft(old, at({ since: now - 1000, openChat: 'a' }))?.chatId).toBe('a');
  });
  it('hat zu jeder offenen Nachricht der Testchats schon ein Ergebnis liegen', () => {
    const fresh = seed(now);
    for (const c of fresh.chats.filter((x) => !x.messages.at(-1)!.mine)) expect(fresh.suggestions[c.id]).toMatchObject({ messageId: c.messages.at(-1)!.id });
    expect(nextDraft(fresh, at())).toBeNull();
  });
  it('gibt den Kontext weiter und prüft die Antwort', () => {
    const prompt = buildPrompt({ task: 'draft', chatId: 'x', chatName: 'x', tone: 'locker', messages: [], today: 'heute', context: 'Es geht um das Angebot.' });
    expect(prompt).toContain('Es geht um das Angebot.');
    expect(readDraft({ reply: ' ', context: ' Neu ' })).toEqual({ reply: '', context: 'Neu', sources: [] });
    expect(() => readDraft({ reply: 'x' })).toThrow();
  });
});
