import { findNotes, parseNote, topFolder, type Folder, type Note, type Query } from './ai/vault.ts';

/** Erfundene Notizen für Vorschau und Tests, passend zu den Testchats. */
export const DEMO_VAULT: Record<string, string> = {
  'Kunden/Weber Planung.md': `---
aliases: [Dr. Katrin Weber, Weber Planung GmbH]
---
Ansprechpartnerin: Dr. Katrin Weber, siezen.
Laufendes Projekt: [[Projekte/Neubau Hafenstraße|Neubau Hafenstraße]]
Mag klare Termine und kurze Nachrichten.`,
  'Projekte/Neubau Hafenstraße.md': `Kundin: [[Weber Planung]]

## Stand
- Angebot der Weber Planung ist geprüft und passt inhaltlich.
- Offen ist nur, ob der Zeitplan für Bauabschnitt 2 bis Ende März zu halten ist.
- Rückfrage dazu geht an Dr. Weber, danach Zusage.

Beteiligte: [[Privat/Kontostand]]`,
  'Projekte/Fotoshooting Team.md': `Angefragt bei studio.nordlicht.
6 Personen, Wunschtermin zweite Januarhälfte, vormittags.`,
  'Privat/Kontostand.md': `Nur für mich: Rücklagen und Kontostand. Weber Planung, Angebot, Hafenstraße.`,
};

export const demoNotes = (): Note[] => Object.entries(DEMO_VAULT).map(([path, raw]) => parseNote(path, raw));

const allowed = new Set(['Kunden', 'Projekte']);

export const demoFolders = (): Folder[] =>
  [...new Set(demoNotes().map((n) => topFolder(n.path)))]
    .sort()
    .map((name) => ({ name, notes: demoNotes().filter((n) => topFolder(n.path) === name).length, allowed: allowed.has(name) }));

export function setDemoFolder(folder: string, allow: boolean): Folder[] {
  if (allow) allowed.add(folder);
  else allowed.delete(folder);
  return demoFolders();
}

export const findDemoNotes = (query: Query) => findNotes(demoNotes().filter((n) => allowed.has(topFolder(n.path))), query);
