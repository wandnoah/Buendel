import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Vault } from '../server/vault.ts';
import { buildPrompt, checkSources } from '../src/ai/prompts.ts';
import { findNotes, parseNote, type Note } from '../src/ai/vault.ts';
import { demoNotes, findDemoNotes } from '../src/vault-demo.ts';

const notes = (files: Record<string, string>): Note[] => Object.entries(files).map(([p, t]) => parseNote(p, t));
const titles = (list: { title: string }[]) => list.map((n) => n.title);

describe('Notizen lesen', () => {
  it('erkennt Aliase, Verknüpfungen und blendet Kommentare aus', () => {
    const n = parseNote('Kunden/Weber.md', '---\naliases:\n  - "Dr. Weber"\n  - Katrin\ntags: x\n---\nSiehe [[Privat/Plan#Teil|den Plan]], ![[Bild.png]] und [Angebot](Angebote/Neu%20A.md). %%geheim%%');
    expect(n.aliases).toEqual(['Dr. Weber', 'Katrin']);
    expect(n.links).toEqual(['Privat/Plan', 'Bild.png', 'Angebote/Neu A.md']);
    expect(n.text).toContain('Siehe den Plan');
    expect(n.text).not.toMatch(/geheim|Privat/);
  });
});

describe('Notizen finden', () => {
  it('findet über den Namen und folgt Verknüpfungen in beide Richtungen', () => {
    const list = notes({
      'Weber Planung.md': 'Alias für das Büro. [[Hafen]]',
      'Hafen.md': 'Zeitplan bis März.',
      'Rechnung 7.md': 'Gestellt an [[Weber Planung]].',
      'Kochen.md': 'Nudeln mit Tomaten.',
    });
    expect(titles(findNotes(list, { names: ['Weber Planung GmbH'], text: 'Hallo!' })).sort()).toEqual(['Hafen', 'Rechnung 7', 'Weber Planung']);
  });
  it('findet gebeugte Wörter, aber nichts bei nur einem gemeinsamen Wort', () => {
    const list = notes({ 'Notiz.md': 'Angebote für Wartungen liegen bereit.', 'Kochen.md': 'Nudeln' });
    expect(titles(findNotes(list, { names: ['Mia'], text: 'Kommt das Angebot zur Wartung?' }))).toEqual(['Notiz']);
    expect(findNotes(list, { names: ['Mia'], text: 'Kommt das Angebot?' })).toEqual([]);
  });
  it('kürzt lange Notizen auf passende Absätze', () => {
    const filler = Array.from({ length: 40 }, (_, i) => `Absatz ${i} über Wetter und Wolken am Himmel der Stadt.`).join('\n\n');
    const [hit] = findNotes(notes({ 'Weber.md': `${filler}\n\nZeitplan für die Lieferung: Mai.` }), { names: ['Weber'], text: 'Lieferung laut Zeitplan?' });
    expect(hit.text.length).toBeLessThan(1700);
    expect(hit.text).toContain('Mai');
  });
  it('folgt keinen Übersichten mit sehr vielen Verknüpfungen', () => {
    const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`N${i}.md`, 'x']));
    const list = notes({ 'Weber.md': Object.keys(many).map((k) => `[[${k.slice(0, -3)}]]`).join(' '), ...many });
    expect(titles(findNotes(list, { names: ['Weber'], text: '' }))).toEqual(['Weber']);
  });
  it('bleibt bei vielen Notizen schnell', () => {
    const list = notes(Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [`N${i}.md`, `Projekt ${i} Angebot Weber `.repeat(40)])));
    const start = performance.now();
    findNotes(list, { names: ['Weber'], text: 'Angebot zum Projekt' });
    expect(performance.now() - start).toBeLessThan(3000);
  });
  it('lässt in der Vorschau die gesperrte Notiz weg, auch wenn sie verknüpft ist', () => {
    const query = { names: ['Dr. Katrin Weber'], text: 'Konnten Sie das Angebot schon prüfen?' };
    expect(titles(findNotes(demoNotes(), query))).toContain('Kontostand');
    expect(titles(findDemoNotes(query))).toEqual(['Weber Planung', 'Neubau Hafenstraße']);
  });
  it('gibt Notizen als Material weiter und nennt nur echte Quellen', () => {
    const list = [{ title: 'A', text: 'Inhalt' }];
    const req = { chatId: 'x', chatName: 'x', tone: 'locker' as const, messages: [], today: 'heute', context: '' };
    expect(buildPrompt({ ...req, task: 'draft' }, list)).toContain('"Inhalt"');
    expect(buildPrompt({ ...req, task: 'draft' })).not.toContain('Auszüge');
    expect(checkSources({ reply: 'x', sources: ['A', 'B'] }, list).sources).toEqual(['A']);
  });
});

describe('Vault auf dem Server', () => {
  const dirs: string[] = [];
  const setup = (files: Record<string, string>) => {
    const dir = mkdtempSync(join(tmpdir(), 'vault-'));
    dirs.push(dir);
    for (const [p, t] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, 'v', p)), { recursive: true });
      writeFileSync(join(dir, 'v', p), t);
    }
    return { dir: join(dir, 'v'), config: join(dir, 'daten', 'ordner.json') };
  };
  afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true })));
  const query = { names: ['Weber'], text: '' };

  it('gibt nur aus freigegebenen Ordnern etwas heraus und merkt sich die Wahl', async () => {
    const { dir, config } = setup({ 'Kunden/Weber.md': '[[Weber privat]]', 'Privat/Weber privat.md': 'geheim', 'Lose.md': 'x' });
    const vault = new Vault(dir, config);
    expect(await vault.find(query)).toEqual([]);
    expect((await vault.folders()).map((f) => [f.name, f.allowed])).toEqual([['Kunden', false], ['Privat', false], ['', false]]);
    await vault.allow('Kunden', true);
    expect(titles(await vault.find(query))).toEqual(['Weber']);
    const again = new Vault(dir, config);
    expect(titles(await again.find(query))).toEqual(['Weber']);
    await again.allow('Kunden', false);
    expect(await again.find(query)).toEqual([]);
    expect(readdirSync(dir).sort()).toEqual(['Kunden', 'Lose.md', 'Privat']);
  });
  it('übergeht versteckte Ordner und symbolische Links', async () => {
    const { dir, config } = setup({ 'Kunden/Weber.md': 'x', '.trash/Weber alt.md': 'x', '../draussen/Weber fremd.md': 'x' });
    symlinkSync(join(dir, '../draussen'), join(dir, 'Extern'));
    symlinkSync(join(dir, '../draussen/Weber fremd.md'), join(dir, 'Kunden/Weber fremd.md'));
    const vault = new Vault(dir, config);
    expect((await vault.folders()).map((f) => [f.name, f.notes])).toEqual([['Kunden', 1]]);
  });
  it('kommt mit einem fehlenden Vault zurecht', async () => {
    const { dir, config } = setup({});
    const vault = new Vault(join(dir, 'fehlt'), config);
    expect(await vault.folders()).toEqual([]);
  });
});
