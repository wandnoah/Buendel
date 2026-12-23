import { readFileSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/**
 * Kleiner Stand als JSON-Datei. Geschrieben wird nacheinander und über eine Zwischendatei,
 * damit ein Absturz nie eine halbe Datei hinterlässt.
 */
export class JsonFile<T extends object> {
  value: T;
  readonly #file: string;
  #writing: Promise<void> = Promise.resolve();
  #scheduled = false;

  constructor(file: string, empty: T) {
    this.#file = file;
    this.value = empty;
    try {
      this.value = { ...empty, ...(JSON.parse(readFileSync(file, 'utf8')) as Partial<T>) };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') console.error(`${file} ist nicht lesbar und wird neu angelegt:`, e instanceof Error ? e.message : e);
    }
  }

  save() {
    if (this.#scheduled) return;
    this.#scheduled = true;
    this.#writing = this.#writing
      .then(async () => {
        this.#scheduled = false;
        await mkdir(dirname(this.#file), { recursive: true, mode: 0o700 });
        await writeFile(`${this.#file}.neu`, JSON.stringify(this.value), { mode: 0o600 });
        await rename(`${this.#file}.neu`, this.#file);
      })
      .catch((e: unknown) => {
        this.#scheduled = false;
        console.error(`${this.#file} nicht gespeichert:`, e instanceof Error ? e.message : e);
      });
  }

  /** Wartet, bis alles auf der Platte ist. */
  flush = () => this.#writing;
}
