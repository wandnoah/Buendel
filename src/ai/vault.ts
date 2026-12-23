/** Suche in Obsidian-Notizen. Ohne Datei- und Netzzugriff, damit Server und Vorschau dasselbe benutzen. */

export interface Note {
  /** Pfad im Vault, z. B. `Kunden/Weber Planung.md`. */
  path: string;
  title: string;
  aliases: string[];
  /** Ziele der Verknüpfungen, wie sie in der Notiz stehen. */
  links: string[];
  text: string;
}

export interface Excerpt {
  title: string;
  text: string;
}

export interface Folder {
  /** Oberster Ordner, '' für Notizen ohne Ordner. */
  name: string;
  notes: number;
  allowed: boolean;
}

const MAX_NOTES = 5;
const MAX_EXCERPT = 1500;
/** Notizen mit mehr Verknüpfungen sind Übersichten: Was sie verlinken, ist kein Hinweis auf Bezug. */
const HUB_LINKS = 25;

const STOP = new Set(
  `aber alle allem allen aller alles als also am an auch auf aus bei beim bin bis bist bitte da dabei dafur damit dann das dass dein deine deinen dem den denn der des dich die dies diese diesen dieser dir doch dort du durch ein eine einem einen einer eines er es etwas euch euer fur ganz gar gern gerne gerade geht gibt gut guten habe haben hallo hast hat hatte heute hey hier hi ich ihm ihn ihnen ihr ihre ihren im immer in ist ja jetzt kann kannst kein keine konnen konnte konnten konnt lg liebe machen mal man mehr mein meine meinen mich mir mit mochte morgen muss nach nicht nichts noch nun nur ob oder ohne schon sehr sein seine sich sie sind so soll sollen sonst tag uber um und uns unser unter viel vielen vielleicht vom von vor wann war waren warum was wegen weil welche wenn wer werde werden wie wieder will wir wird wo wollen worden wurde wurden zu zum zur dank danke grusse the and for you your with that this have are was not can will from what when how please thanks`
    .split(/\s+/),
);

const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/ß/g, 'ss');

/** Kürzt häufige deutsche Endungen, damit „Angebote“ zu „Angebot“ passt. */
const stem = (w: string) => (w.length > 5 ? w.replace(/(ern|em|er|en|es|e|s|n)$/, '') : w.length === 5 ? w.replace(/[esn]$/, '') : w);

export const terms = (s: string): string[] =>
  (plain(s).match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length > 2 && !STOP.has(w)).map(stem);

const unquote = (s: string) => s.trim().replace(/^(['"])(.*)\1$/, '$2').trim();

function readAliases(frontmatter: string): string[] {
  const m = /^alias(?:es)?:[ \t]*(.*)((?:\r?\n[ \t]*-[ \t].*)*)/m.exec(frontmatter);
  if (!m) return [];
  const inline = m[1].trim().replace(/^\[(.*)\]$/, '$1').split(',');
  const list = m[2].split('\n').map((l) => l.replace(/^[ \t]*-[ \t]/, ''));
  return [...inline, ...list].map(unquote).filter(Boolean);
}

export function parseNote(path: string, raw: string): Note {
  // %%…%% sind Kommentare, die Obsidian selbst in der Leseansicht ausblendet
  const source = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/%%[\s\S]*?%%/g, '');
  const frontmatter = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(source);
  const links = [
    ...[...source.matchAll(/\[\[([^\]|#^]+)[^\]]*\]\]/g)].map((m) => m[1].trim()),
    ...[...source.matchAll(/\]\(<?([^)>\s:]+\.md)(?:#[^)]*)?>?\)/g)].map((m) => {
      try {
        return decodeURIComponent(m[1]);
      } catch {
        return m[1];
      }
    }),
  ];
  const text = source
    .replace(/^---\n([\s\S]*?)\n---(?:\n|$)/, '$1\n\n')
    // Nur der sichtbare Name bleibt, der Pfad könnte einen gesperrten Ordner verraten
    .replace(/!?\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g, (_, target: string, label?: string) => label || target.split('/').pop()!)
    .trim();
  return {
    path,
    title: path.split('/').pop()!.replace(/\.md$/i, ''),
    aliases: frontmatter ? readAliases(frontmatter[1]) : [],
    links: [...new Set(links)],
    text,
  };
}

export const topFolder = (path: string) => (path.includes('/') ? path.slice(0, path.indexOf('/')) : '');

const linkKey = (s: string) => s.normalize('NFC').toLowerCase().replace(/^(\.{0,2}\/)+/, '').replace(/\.md$/, '');

/** Löst Verknüpfungen wie Obsidian auf: über den Pfad oder nur über den Namen der Notiz. */
function neighbours(notes: Note[]): Map<Note, Set<Note>> {
  const byKey = new Map<string, Note>();
  for (const n of notes) for (const a of n.aliases) byKey.set(linkKey(a), n);
  for (const n of notes) byKey.set(linkKey(n.title), n);
  for (const n of notes) byKey.set(linkKey(n.path), n);
  const out = new Map(notes.map((n) => [n, new Set<Note>()]));
  for (const n of notes) {
    if (n.links.length > HUB_LINKS) continue;
    for (const link of n.links) {
      const target = byKey.get(linkKey(link)) ?? byKey.get(linkKey(link.split('/').pop()!));
      if (!target || target === n) continue;
      out.get(n)!.add(target);
      out.get(target)!.add(n);
    }
  }
  return out;
}

/** Wählt bei langen Notizen die Absätze, die zur Anfrage passen, in ursprünglicher Reihenfolge. */
function excerpt(note: Note, wanted: ReadonlySet<string>): string {
  if (note.text.length <= MAX_EXCERPT) return note.text;
  const parts = note.text.split(/\n(?=#{1,6} )|\n\s*\n/).map((s) => s.trim()).filter(Boolean);
  const ranked = parts
    .map((part, i) => ({ part: part.slice(0, MAX_EXCERPT), i, hits: new Set(terms(part).filter((t) => wanted.has(t))).size }))
    .sort((a, b) => b.hits - a.hits || a.i - b.i);
  const chosen: typeof ranked = [];
  let size = 0;
  for (const p of ranked) {
    if (size + p.part.length > MAX_EXCERPT) continue;
    chosen.push(p);
    size += p.part.length + 5;
  }
  return chosen.sort((a, b) => a.i - b.i).map((p) => p.part).join('\n[…]\n');
}

export interface Query {
  /** Namen, nach denen Notizen heißen können: Gegenüber und Firma. */
  names: string[];
  /** Kontext und jüngste Nachrichten. */
  text: string;
}

/**
 * Findet Notizen zum Gespräch und nimmt die mit ihnen verknüpften dazu.
 * Übergib nur freigegebene Notizen: Alles, was hier ankommt, kann bei der KI landen.
 */
export function findNotes(notes: Note[], query: Query): Excerpt[] {
  const nameTerms = query.names.flatMap(terms);
  const wanted = new Set([...nameTerms, ...terms(query.text)]);
  if (!notes.length || !wanted.size) return [];

  const docs = notes.map((note) => {
    const words = terms(note.text);
    const counts = new Map<string, number>();
    for (const w of words) if (wanted.has(w)) counts.set(w, (counts.get(w) ?? 0) + 1);
    const titles = [note.title, ...note.aliases].map((t) => new Set(terms(t)));
    for (const t of titles) for (const w of t) if (wanted.has(w)) counts.set(w, (counts.get(w) ?? 0) + 3);
    // Der ganze Titel kommt vor, etwa „Weber Planung“ in „Weber Planung GmbH“. Reine Datumstitel zählen nicht.
    const named = titles.some((t) => [...t].some((w) => w.length > 3 && /\p{L}/u.test(w)) && [...t].every((w) => wanted.has(w)));
    return { note, counts, named, length: words.length };
  });
  const average = docs.reduce((sum, d) => sum + d.length, 0) / docs.length || 1;
  const frequency = new Map<string, number>();
  for (const d of docs) for (const w of d.counts.keys()) frequency.set(w, (frequency.get(w) ?? 0) + 1);

  const scores = new Map<Note, number>();
  for (const d of docs) {
    let score = d.named ? 4 : 0;
    for (const [w, n] of d.counts) {
      const df = frequency.get(w)!;
      const idf = Math.log(1 + (docs.length - df + 0.5) / (df + 0.5));
      score += (idf * n * 2.2) / (n + 1.2 * (0.25 + (0.75 * d.length) / average));
    }
    scores.set(d.note, score);
  }
  const best = (list: Note[]) => list.sort((a, b) => scores.get(b)! - scores.get(a)!);
  // Ein einzelnes gemeinsames Wort ist zu wenig Bezug
  const direct = best(docs.filter((d) => d.named || d.counts.size > 1).map((d) => d.note)).slice(0, 3);

  const graph = neighbours(notes);
  const linked = new Set(direct.flatMap((n) => [...graph.get(n)!]).filter((n) => !direct.includes(n)));
  return [...direct, ...best([...linked])].slice(0, MAX_NOTES).map((n) => ({ title: n.title, text: excerpt(n, wanted) }));
}
