import type { ServerEvent } from '../src/protocol.ts';
import { HttpError } from './errors.ts';
import { JsonFile } from './files.ts';

const MAX_RECORDS = 20_000;

/**
 * Aufgaben, Notizen, Kürzel und Ähnliches aus der App. So überstehen sie einen Gerätewechsel,
 * und mehrere Geräte zeigen dasselbe. Der Server deutet die Inhalte nicht.
 */
export class UserData {
  readonly #store: JsonFile<{ records: Record<string, unknown> }>;
  readonly #listeners = new Set<(e: ServerEvent) => void>();

  constructor(file: string) {
    this.#store = new JsonFile(file, { records: {} });
  }

  subscribe(listener: (e: ServerEvent) => void) {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  snapshot = (): ServerEvent => ({ type: 'data', full: true, records: this.#store.value.records });

  /** null löscht einen Eintrag. */
  change(changes: Record<string, unknown>) {
    const records = { ...this.#store.value.records };
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) delete records[key];
      else records[key] = value;
    }
    if (Object.keys(records).length > MAX_RECORDS) throw new HttpError(413, 'Zu viele Einträge');
    this.#store.value.records = records;
    this.#store.save();
    for (const l of this.#listeners) l({ type: 'data', full: false, records: changes });
  }

  flush = () => this.#store.flush();
}
