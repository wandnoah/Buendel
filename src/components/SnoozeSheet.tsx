import type { Chat } from '../types.ts';
import { formatShortSlot, startOfDay } from '../slots.ts';
import { updateChat } from '../store.ts';
import { Sheet } from './ui.tsx';

const H = 3_600_000;

function options(now: number): [string, number][] {
  const at = (days: number, hour: number) => {
    const d = new Date(startOfDay(now, days));
    return d.setHours(hour);
  };
  const toMonday = (8 - new Date(now).getDay()) % 7 || 7;
  const list: [string, number][] = [['In einer Stunde', now + H]];
  if (at(0, 18) > now + H) list.push(['Heute Abend', at(0, 18)]);
  list.push(['Morgen früh', at(1, 9)]);
  if (toMonday > 1) list.push(['Nächsten Montag', at(toMonday, 9)]);
  return list;
}

export function SnoozeSheet({ chat, onClose, onDone }: { chat: Chat; onClose: () => void; onDone?: () => void }) {
  return (
    <Sheet title="Später erinnern" onClose={onClose}>
      <p className="hint">Der Chat verschwindet aus dem Posteingang und taucht dann als ungelesen wieder auf.</p>
      <div className="options">
        {options(Date.now()).map(([label, t]) => (
          <button
            key={label}
            onClick={() => {
              onClose();
              updateChat(chat.id, { snoozedUntil: t });
              onDone?.();
            }}
          >
            {label}
            <small>{formatShortSlot(t)}</small>
          </button>
        ))}
      </div>
    </Sheet>
  );
}
