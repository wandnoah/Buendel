import { startOfDay } from './slots.ts';

const DAYS = ['sonntag', 'montag', 'dienstag', 'mittwoch', 'donnerstag', 'freitag', 'samstag'];
const PATTERN = new RegExp(
  String.raw`(?<!\p{L})bis\s+(?:spätestens\s+)?(?:(?:zum|nächsten|kommenden|diesen)\s+)?` +
    String.raw`(heute|morgen|übermorgen|ende der woche|ende des monats|${DAYS.join('|')}|(\d{1,2})\.\s?(\d{1,2})\.?(\d{4})?)(?!\p{L})`,
  'iu',
);

export interface Deadline {
  text: string;
  due: number;
}

function resolve(m: RegExpExecArray, at: number): number | null {
  const word = m[1].toLocaleLowerCase('de');
  const today = new Date(at);
  if (m[2]) {
    const [day, month] = [Number(m[2]), Number(m[3]) - 1];
    const make = (year: number) => new Date(year, month, day);
    let d = make(m[4] ? Number(m[4]) : today.getFullYear());
    if (d.getMonth() !== month || d.getDate() !== day) return null;
    // Ohne Jahr ist das nächste Vorkommen gemeint: „bis 5.1.“ im Dezember
    if (!m[4] && d.getTime() < startOfDay(at)) d = make(today.getFullYear() + 1);
    return d.getTime();
  }
  if (word === 'ende des monats') return new Date(today.getFullYear(), today.getMonth() + 1, 0).getTime();
  const fixed = { heute: 0, morgen: 1, übermorgen: 2 }[word];
  if (fixed !== undefined) return startOfDay(at, fixed);
  const target = word === 'ende der woche' ? 5 : DAYS.indexOf(word);
  return startOfDay(at, (target - today.getDay() + 7) % 7 || (word === 'ende der woche' ? 0 : 7));
}

/** Erkennt „… bis Freitag“ als Aufgabe mit Frist. „Bis Freitag!“ ist nur ein Gruß. */
export function findDeadline(text: string, at: number): Deadline | null {
  for (const sentence of text.split(/(?<=[!?])\s+|(?<=\p{L}\p{L}\.)\s+|\n+/u)) {
    const m = PATTERN.exec(sentence);
    if (!m || sentence.slice(0, m.index).trim().split(/\s+/).length < 3) continue;
    const due = resolve(m, at);
    if (due !== null) return { text: sentence.trim().slice(0, 160), due };
  }
  return null;
}

/** Für <input type="date">, in Ortszeit. */
export function toDateInput(t: number | undefined): string {
  if (t === undefined) return '';
  const d = new Date(t);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
}

export function fromDateInput(value: string): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : undefined;
}

export function dueLabel(due: number, now = Date.now()): string {
  if (due < startOfDay(now)) return `überfällig seit ${new Date(due).toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric' })}`;
  if (due === startOfDay(now)) return 'heute';
  if (due === startOfDay(now, 1)) return 'morgen';
  return new Date(due).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric' });
}
