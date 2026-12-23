import { readFileSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { findNotes, parseNote, topFolder, type Excerpt, type Folder, type Note, type Query } from '../src/ai/vault.ts';

const RESCAN_MS = 30_000;
const MAX_FILE = 500_000;

/**
 * Liest den Obsidian-Vault, ohne je hineinzuschreiben. Welche Ordner die KI benutzen darf,
 * steht außerhalb des Vaults; neue Ordner sind gesperrt, bis jemand sie freigibt.
 */
export class Vault {
  readonly #dir: string;
  readonly #config: string;
  #allowed: ReadonlySet<string>;
  #cache = new Map<string, { stamp: string; note: Note }>();
  #paths: string[] = [];
  #scanned = 0;
  #scan: Promise<void> | null = null;

  constructor(dir: string, config: string) {
    this.#dir = dir;
    this.#config = config;
    this.#allowed = new Set(readAllowed(config));
  }

  async folders(): Promise<Folder[]> {
    await this.#refresh(true);
    const counts = new Map<string, number>();
    for (const p of this.#paths) counts.set(topFolder(p), (counts.get(topFolder(p)) ?? 0) + 1);
    return [...counts]
      .map(([name, notes]) => ({ name, notes, allowed: this.#allowed.has(name) }))
      .sort((a, b) => Number(a.name === '') - Number(b.name === '') || a.name.localeCompare(b.name, 'de'));
  }

  async allow(folder: string, allowed: boolean): Promise<Folder[]> {
    const next = new Set(this.#allowed);
    if (allowed) next.add(folder);
    else next.delete(folder);
    // Sperren gilt sofort, auch falls das Speichern scheitert
    if (!allowed) this.#allowed = next;
    await mkdir(dirname(this.#config), { recursive: true });
    await writeFile(`${this.#config}.neu`, JSON.stringify([...next]), { mode: 0o600 });
    await rename(`${this.#config}.neu`, this.#config);
    this.#allowed = next;
    return this.folders();
  }

  async find(query: Query): Promise<Excerpt[]> {
    if (!this.#allowed.size) return [];
    await this.#refresh();
    const notes = [...this.#cache.values()].map((c) => c.note).filter((n) => this.#allowed.has(topFolder(n.path)));
    return findNotes(notes, query);
  }

  async #refresh(force = false) {
    if (this.#scan) await this.#scan;
    if (!force && Date.now() - this.#scanned < RESCAN_MS) return;
    this.#scan ??= this.#read().finally(() => (this.#scan = null));
    await this.#scan;
  }

  async #read() {
    const paths: string[] = [];
    const walk = async (folder: string) => {
      const entries = await readdir(join(this.#dir, folder), { withFileTypes: true }).catch((e: unknown) => {
        console.error('Obsidian-Ordner nicht lesbar:', e instanceof Error ? e.message : e);
        return [];
      });
      for (const entry of entries) {
        // Versteckte Ordner enthalten Einstellungen und Gelöschtes; symbolische Links führten aus dem Vault hinaus
        if (entry.name.startsWith('.')) continue;
        const path = folder ? `${folder}/${entry.name}` : entry.name;
        if (entry.isDirectory()) await walk(path);
        else if (entry.isFile() && /\.md$/i.test(entry.name)) paths.push(path);
      }
    };
    await walk('');

    const cache = new Map<string, { stamp: string; note: Note }>();
    for (const path of paths) {
      if (!this.#allowed.has(topFolder(path))) continue;
      try {
        const file = join(this.#dir, path);
        const { size, mtimeMs } = await stat(file);
        if (size > MAX_FILE) continue;
        const stamp = `${size}-${mtimeMs}`;
        const known = this.#cache.get(path);
        cache.set(path, known?.stamp === stamp ? known : { stamp, note: parseNote(path, await readFile(file, 'utf8')) });
      } catch {
        /* wird gerade synchronisiert oder ist nicht lesbar: beim nächsten Mal */
      }
    }
    this.#paths = paths;
    this.#cache = cache;
    this.#scanned = Date.now();
  }
}

function readAllowed(config: string): string[] {
  try {
    const value: unknown = JSON.parse(readFileSync(config, 'utf8'));
    return Array.isArray(value) ? value.filter((v) => typeof v === 'string') : [];
  } catch {
    return [];
  }
}
