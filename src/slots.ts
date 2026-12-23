import type { Appointment, Offer } from './types.ts';

const MIN = 60_000;
const STEP = 30;

export interface Day {
  date: number;
  slots: number[];
}

export const startOfDay = (t: number, addDays = 0) => {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + addDays).getTime();
};

/** Freie Zeiten der nächsten `count` Werktage; volle Tage bleiben als leerer Tag sichtbar. */
export function freeDays(
  now: number,
  minutes: number,
  appointments: Appointment[],
  { dayStart, dayEnd }: { dayStart: number; dayEnd: number },
  count = 7,
): Day[] {
  const days: Day[] = [];
  for (let i = 0; days.length < count; i++) {
    const day = new Date(startOfDay(now, i));
    if (day.getDay() === 0 || day.getDay() === 6) continue;
    const slots: number[] = [];
    for (let m = dayStart * 60; m + minutes <= dayEnd * 60; m += STEP) {
      const start = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, m).getTime();
      const end = start + minutes * MIN;
      if (start <= now) continue;
      if (appointments.some((a) => start < a.start + a.minutes * MIN && a.start < end)) continue;
      slots.push(start);
    }
    if (i === 0 && !slots.length) continue;
    days.push({ date: day.getTime(), slots });
  }
  return days;
}

export const formatTime = (t: number) =>
  new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });

export const formatSlot = (t: number) =>
  `${new Date(t).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'numeric' })} um ${formatTime(t)} Uhr`;

export const formatShortSlot = (t: number) =>
  `${new Date(t).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric' })} ${formatTime(t)}`;

export function offerText(title: string, minutes: number, slots: number[]) {
  const lines = [...slots].sort((a, b) => a - b).map((s) => `• ${formatSlot(s)}`);
  const question = slots.length > 1 ? 'Welcher dieser Termine passt am besten?' : 'Passt dieser Termin?';
  return `${title} (${minutes} Min.)\n${question}\n${lines.join('\n')}`;
}

/** Erste Zeile einer mit `offerText` erzeugten Terminliste, sonst null. */
export const firstOfferedTime = (text: string) => /^• (.+ Uhr)$/m.exec(text)?.[1] ?? null;

/** Nur die Termine, die nach dem Bearbeiten noch im gesendeten Text stehen. */
export function sentOffer(offer: Offer | undefined, text: string): Offer | undefined {
  const slots = offer?.slots.filter((s) => text.includes(formatSlot(s))) ?? [];
  return offer && slots.length ? { ...offer, slots } : undefined;
}
