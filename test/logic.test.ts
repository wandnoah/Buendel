import { describe, expect, it } from 'vitest';
import { buildPrompt, readNotes, readSuggestions } from '../src/ai/prompts.ts';
import { fillTemplate, findCommands, normalizeName, slashQuery } from '../src/commands.ts';
import { dueLabel, findDeadline, fromDateInput, toDateInput } from '../src/deadline.ts';
import { DEFAULT_SHORTCUTS, seed } from '../src/seed.ts';
import { firstOfferedTime, formatSlot, freeDays, offerText, sentOffer } from '../src/slots.ts';

const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
const hours = { dayStart: 9, dayEnd: 17 };

describe('/-Menü', () => {
  it('erkennt ein Kürzel vor dem Cursor', () => {
    expect(slashQuery('/ter', 4)).toEqual({ start: 0, query: 'ter' });
    expect(slashQuery('Hi /spä', 7)).toEqual({ start: 3, query: 'spä' });
  });
  it('ignoriert Schrägstriche in Wörtern und Links', () => {
    expect(slashQuery('und/oder', 8)).toBeNull();
    expect(slashQuery('https://a.de', 12)).toBeNull();
    expect(slashQuery('/termin ', 8)).toBeNull();
  });
  it('findet Kürzel auch ohne Umlaut', () => {
    expect(findCommands('spat', DEFAULT_SHORTCUTS).map((c) => c.name)).toEqual(['später']);
    expect(findCommands('', DEFAULT_SHORTCUTS)).toHaveLength(11);
  });
  it('setzt Namen ein', () => {
    expect(fillTemplate('Hi {name}', { name: 'Mara Lindner' })).toBe('Hi Mara');
    expect(fillTemplate('Hi {name}', { name: 'WG', group: true })).toBe('Hi zusammen');
    expect(normalizeName(' /Mein Büro! ')).toBe('mein-büro');
  });
});

describe('Termine', () => {
  const tuesday = at(22, 10, 10);
  it('lässt Vergangenes, Belegtes und Wochenenden aus', () => {
    const days = freeDays(tuesday, 60, [{ id: 'x', title: '', start: at(22, 12), minutes: 60 }], hours);
    expect(days[0].slots[0]).toBe(at(22, 10, 30));
    expect(days[0].slots).toContain(at(22, 11));
    expect(days[0].slots).not.toContain(at(22, 11, 30));
    expect(days[0].slots).not.toContain(at(22, 12, 30));
    expect(days[0].slots).toContain(at(22, 13));
    expect(days[0].slots.at(-1)).toBe(at(22, 16));
    expect(days.some((d) => [0, 6].includes(new Date(d.date).getDay()))).toBe(false);
  });
  it('überspringt heute nach Feierabend', () => {
    expect(freeDays(at(22, 20), 30, [], hours)[0].date).toBe(at(23, 0));
  });
  it('merkt sich nur Termine, die im gesendeten Text stehen', () => {
    const slots = [at(23, 10), at(23, 11)];
    const text = offerText('Kaffee', 30, slots);
    expect(firstOfferedTime(text)).toBe(formatSlot(slots[0]));
    const edited = text.replace(`\n• ${formatSlot(slots[0])}`, '');
    expect(sentOffer({ title: 'Kaffee', minutes: 30, slots }, edited)?.slots).toEqual([slots[1]]);
    expect(sentOffer({ title: 'Kaffee', minutes: 30, slots }, 'Hallo')).toBeUndefined();
  });
  it('legt Testtermine nie aufs Wochenende', () => {
    for (let d = 1; d <= 14; d++)
      for (const a of seed(at(d, 12)).appointments) expect([0, 6]).not.toContain(new Date(a.start).getDay());
  });
});

describe('KI', () => {
  it('prüft die Antwort', () => {
    expect(readSuggestions({ suggestions: [' a ', '', 3, 'b'] })).toEqual({ items: ['a', 'b'], sources: [] });
    expect(() => readSuggestions({})).toThrow();
  });
  it('gibt den Verlauf als JSON weiter', () => {
    const messages = [{ from: 'Ich', text: 'Zeile\n"zwei"', date: '2026-12-22' }];
    expect(buildPrompt({ task: 'suggest', chatId: 'x', chatName: 'x', tone: 'locker', messages, today: 'Dienstag, 2026-12-22', context: '' })).toContain(JSON.stringify(messages));
  });
});

describe('Aufgaben aus Nachrichten', () => {
  const tuesday = at(22, 15);
  const due = (text: string, t = tuesday) => {
    const d = findDeadline(text, t)?.due;
    return d === undefined ? null : toDateInput(d);
  };
  it('erkennt Fristen', () => {
    expect(due('Schick mir bitte das Angebot bis Freitag')).toBe('2026-12-25');
    expect(due('Kannst du das bis morgen fertig machen?')).toBe('2026-12-23');
    expect(due('Bitte überweise den Betrag bis spätestens 5.1.')).toBe('2027-01-05');
    expect(due('Ich brauche die Zahlen bis zum 30.12.2026.')).toBe('2026-12-30');
    expect(due('Ich brauche die Zahlen bis Dienstag')).toBe('2026-12-29');
    expect(due('Wir klären das bitte bis Ende der Woche')).toBe('2026-12-25');
  });
  it('hält Grüße und Unsinn nicht für Aufgaben', () => {
    for (const t of ['Bis Freitag!', 'Dann bis morgen', 'Super, danke dir. Bis Montag!', 'Bitte schick das bis 45.13.', 'Wir haben bis Freitagabend offen'])
      expect(due(t)).toBeNull();
  });
  it('nimmt nur den passenden Satz', () => {
    expect(findDeadline('Hallo! Schick mir das Angebot bis Freitag. Danke!', tuesday)?.text).toBe('Schick mir das Angebot bis Freitag.');
  });
  it('rechnet Tage in Ortszeit', () => {
    expect(toDateInput(fromDateInput('2026-03-29'))).toBe('2026-03-29');
    expect(fromDateInput('')).toBeUndefined();
    expect(dueLabel(at(21, 0), tuesday)).toContain('überfällig');
    expect(dueLabel(at(23, 0), tuesday)).toBe('morgen');
  });
  it('liest Kontaktnotizen und verwirft Unbrauchbares', () => {
    expect(readNotes({ company: 'X', agreements: ['a', 'a'], tasks: [{ text: 'T', due: '2026-12-25' }, { text: '', due: '' }, null] })).toEqual({
      company: 'X', agreements: ['a'], tasks: [{ text: 'T', due: at(25, 0) }],
    });
    expect(() => readNotes({ company: 'X' })).toThrow();
  });
});
