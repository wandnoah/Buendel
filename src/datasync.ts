import type { Appointment, Chat, Contact, Shortcut, State, Task } from './types.ts';

/** Aufgaben, Notizen, Kürzel und Ähnliches als einzelne Einträge für den Server. */
type Records = Record<string, unknown>;
type Flags = Pick<Chat, 'pinned' | 'archived' | 'snoozedUntil'>;
type Own = Pick<Contact, 'phone' | 'note' | 'agreements' | 'updatedAt'>;

const flagsOf = ({ pinned, archived, snoozedUntil }: Chat): Flags => ({ pinned: !!pinned, archived: !!archived, snoozedUntil });
// Kontext und Firma laufen über den Abgleich der KI
const ownOf = ({ phone, note, agreements, updatedAt }: Contact): Own => ({ phone, note, agreements, updatedAt });

export function toRecords(state: State): Records {
  const out: Records = { 'settings:day': { dayStart: state.settings.dayStart, dayEnd: state.settings.dayEnd } };
  for (const t of state.tasks) out[`task:${t.id}`] = t;
  for (const s of state.shortcuts) out[`shortcut:${s.id}`] = s;
  for (const a of state.appointments) out[`appointment:${a.id}`] = a;
  const demo = new Set(state.chats.filter((c) => !c.live).map((c) => c.id));
  for (const [id, c] of Object.entries(state.contacts)) if (!demo.has(id) && Object.values(ownOf(c)).some(Boolean)) out[`contact:${id}`] = ownOf(c);
  for (const c of state.chats) if (c.live) out[`flags:${c.id}`] = flagsOf(c);
  return out;
}

const json = (v: unknown) => JSON.stringify(v);

/** Schreibt einen Eintrag in den Stand; undefined entfernt ihn. */
function put(state: State, key: string, value: unknown): State {
  const [kind, id] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
  const list = <T extends { id: string }>(items: T[]) =>
    value === undefined ? items.filter((x) => x.id !== id) : items.some((x) => x.id === id) ? items.map((x) => (x.id === id ? (value as T) : x)) : [...items, value as T];
  switch (kind) {
    case 'task':
      return { ...state, tasks: list<Task>(state.tasks) };
    case 'shortcut':
      return { ...state, shortcuts: list<Shortcut>(state.shortcuts) };
    case 'appointment':
      return { ...state, appointments: list<Appointment>(state.appointments) };
    case 'contact': {
      const none: Own = { phone: undefined, note: undefined, agreements: undefined, updatedAt: undefined };
      return { ...state, contacts: { ...state.contacts, [id]: { ...state.contacts[id], ...none, ...(value as Own | undefined) } } };
    }
    case 'flags':
      return value === undefined ? state : { ...state, chats: state.chats.map((c) => (c.id === id ? { ...c, snoozedUntil: undefined, ...(value as Flags) } : c)) };
    case 'settings':
      return value === undefined ? state : { ...state, settings: { ...state.settings, ...(value as object) } };
    default:
      return state;
  }
}

/**
 * Übernimmt Einträge vom Server. Was hier seit dem letzten gemeinsamen Stand geändert wurde,
 * bleibt und wird danach gemeldet.
 */
export function applyRecords(state: State, remote: Records, full: boolean): State {
  // Ein leerer Server ist neu aufgesetzt; dann zählt, was auf dem Gerät liegt
  const wiped = full && !Object.keys(remote).length;
  const first = !state.syncedData || wiped;
  const base = wiped ? {} : { ...state.syncedData };
  const local = toRecords(state);
  const keys = new Set([...Object.keys(remote), ...(full ? Object.keys(base) : [])]);
  let next = state;
  // Ein neues Gerät bringt nur Vorgaben mit; die Kürzel vom Server gelten, auch die gelöschten
  if (first && full && Object.keys(remote).some((k) => k.startsWith('shortcut:'))) next = { ...next, shortcuts: [] };
  for (const key of keys) {
    const value = remote[key] ?? undefined;
    const before = base[key];
    if (json(local[key]) === before || before === undefined) next = put(next, key, value);
    if (value === undefined) delete base[key];
    else base[key] = json(value);
  }
  return { ...next, syncedData: base };
}

/** Was der Server noch nicht weiß; null steht für gelöscht. */
export function pendingRecords(state: State): Records {
  const base = state.syncedData ?? {};
  const local = toRecords(state);
  const out: Records = {};
  for (const [key, value] of Object.entries(local)) if (json(value) !== base[key]) out[key] = value;
  const known = new Set(state.chats.map((c) => `flags:${c.id}`));
  // Chats, die Telegram gerade nicht liefert, sind nicht gelöscht
  for (const key of Object.keys(base)) if (!(key in local) && (!key.startsWith('flags:') || known.has(key))) out[key] = null;
  return out;
}
