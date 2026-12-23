import { useMemo, useState } from 'react';
import type { Offer, State } from '../types.ts';
import { formatTime, freeDays } from '../slots.ts';
import { Sheet } from './ui.tsx';

const MAX = 3;

export function BookingSheet({ state, onClose, onPick }: { state: State; onClose: () => void; onPick: (o: Offer) => void }) {
  const [title, setTitle] = useState('Treffen');
  const [minutes, setMinutes] = useState(30);
  const [picked, setPicked] = useState<number[]>([]);
  const [now] = useState(Date.now);
  const days = useMemo(
    () => freeDays(now, minutes, state.appointments, state.settings),
    [now, minutes, state.appointments, state.settings],
  );
  const [date, setDate] = useState<number>();
  const day = days.find((d) => d.date === date) ?? days.find((d) => d.slots.length) ?? days[0];

  const toggle = (slot: number) =>
    setPicked((p) => (p.includes(slot) ? p.filter((s) => s !== slot) : p.length < MAX ? [...p, slot] : p));

  return (
    <Sheet title="Termin anbieten" onClose={onClose}>
      <label className="field">
        Worum geht es?
        <input id="booking-title" value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <div className="segments" role="group" aria-label="Dauer">
        {[15, 30, 60, 90].map((m) => (
          <button key={m} aria-pressed={minutes === m} onClick={() => { setMinutes(m); setPicked([]); }}>
            {m} Min.
          </button>
        ))}
      </div>
      <div className="days" role="group" aria-label="Tag">
        {days.map((d) => {
          const count = picked.filter((s) => d.slots.includes(s)).length;
          return (
            <button key={d.date} aria-pressed={d === day} disabled={!d.slots.length} onClick={() => setDate(d.date)}>
              <span>{new Date(d.date).toLocaleDateString('de-DE', { weekday: 'short' })}</span>
              <strong>{new Date(d.date).getDate()}</strong>
              {count > 0 && <i aria-label={`${count} gewählt`} />}
            </button>
          );
        })}
      </div>
      <div className="times" role="group" aria-label="Freie Zeiten">
        {day.slots.map((s) => (
          <button key={s} aria-pressed={picked.includes(s)} disabled={picked.length >= MAX && !picked.includes(s)} onClick={() => toggle(s)}>
            {formatTime(s)}
          </button>
        ))}
        {!day.slots.length && <p>In diesem Zeitraum ist nichts frei.</p>}
      </div>
      <p className="hint">
        {picked.length ? `${picked.length} von ${MAX} gewählt.` : `Wähle bis zu ${MAX} Zeiten.`} Belegte Zeiten sind ausgeblendet.
      </p>
      <button
        className="primary"
        disabled={!picked.length}
        onClick={() => onPick({ title: title.trim() || 'Treffen', minutes, slots: [...picked].sort((a, b) => a - b) })}
      >
        In Nachricht einfügen
      </button>
    </Sheet>
  );
}
