import type { Chat, Shortcut } from './types.ts';

export type Action = 'photo' | 'file' | 'task' | 'contact' | 'booking' | 'suggest' | 'summary' | 'snooze';

export interface Command {
  name: string;
  hint: string;
  action?: Action;
  text?: string;
}

export const BUILT_IN: Command[] = [
  { name: 'foto', hint: 'Foto oder Video senden', action: 'photo' },
  { name: 'datei', hint: 'Datei senden', action: 'file' },
  { name: 'antwort', hint: 'KI-Antworten vorschlagen', action: 'suggest' },
  { name: 'zusammenfassung', hint: 'Chat kurz zusammenfassen', action: 'summary' },
  { name: 'aufgabe', hint: 'Aufgabe mit Frist anlegen', action: 'task' },
  { name: 'notiz', hint: 'Firma, Absprachen und Notizen', action: 'contact' },
  { name: 'termin', hint: 'Freie Zeiten anbieten', action: 'booking' },
  { name: 'erinnern', hint: 'Chat später wieder vorlegen', action: 'snooze' },
];

const fold = (s: string) => s.toLocaleLowerCase('de').normalize('NFD').replace(/\p{M}/gu, '');

/** Suchtext, wenn direkt vor dem Cursor ein /Kürzel getippt wird, sonst null. */
export function slashQuery(text: string, caret: number): { start: number; query: string } | null {
  const m = /(?:^|\s)\/([\p{L}\p{N}-]*)$/u.exec(text.slice(0, caret));
  return m ? { start: caret - m[1].length - 1, query: m[1] } : null;
}

export function findCommands(query: string, shortcuts: Shortcut[]): Command[] {
  const q = fold(query);
  const all = [...BUILT_IN, ...shortcuts.map((s) => ({ name: s.name, hint: s.text, text: s.text }))];
  return all.filter((c) => fold(c.name).startsWith(q));
}

export const normalizeName = (raw: string) =>
  raw.trim().toLocaleLowerCase('de').replace(/^\/+/, '').replace(/\s+/g, '-').replace(/[^\p{L}\p{N}-]/gu, '');

/** Ersetzt {name} durch den Vornamen; in Gruppen und bei Titeln durch den passenden Rest. */
export function fillTemplate(text: string, chat: Pick<Chat, 'name' | 'group'>) {
  const name = chat.group ? 'zusammen' : /^(Dr|Prof)\./.test(chat.name) ? chat.name : chat.name.split(' ')[0];
  return text.replaceAll('{name}', name);
}
