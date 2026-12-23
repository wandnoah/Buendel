import type { Appointment, State } from '../types.ts';
import { formatTime, startOfDay } from '../slots.ts';
import { removeAppointment } from '../store.ts';
import { back, open } from '../navigation.ts';
import { Icon } from './ui.tsx';

export function Appointments({ state }: { state: State }) {
  const upcoming = state.appointments
    .filter((a) => a.start + a.minutes * 60_000 > Date.now())
    .sort((a, b) => a.start - b.start);
  const days = [...Map.groupBy(upcoming, (a: Appointment) => startOfDay(a.start))];

  return (
    <section className="pane">
      <header className="bar">
        <button className="round" onClick={back} aria-label="Zurück">
          <Icon name="back" />
        </button>
        <h1>Termine</h1>
      </header>
      <div className="scroll page">
        {days.map(([day, list]) => (
          <section key={day} className="agenda">
            <h2>{new Date(day).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })}</h2>
            <ul>
              {list.map((a) => {
                const chat = state.chats.find((c) => c.id === a.chatId);
                return (
                  <li key={a.id}>
                    <time>
                      {formatTime(a.start)}
                      <small>{a.minutes} Min.</small>
                    </time>
                    <span>
                      <strong>{a.title}</strong>
                      {chat && (
                        <button className="link" onClick={() => open(`chat-${chat.id}`)}>
                          {chat.name}
                        </button>
                      )}
                    </span>
                    <button className="round" onClick={() => removeAppointment(a.id)} aria-label={`${a.title} löschen`}>
                      <Icon name="close" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        {!days.length && <p className="empty">Noch keine Termine. Tippe in einem Chat /termin, um Zeiten anzubieten.</p>}
        <p className="note">Testkalender in der App. Dein iPhone-Kalender ist noch nicht verbunden.</p>
      </div>
    </section>
  );
}
