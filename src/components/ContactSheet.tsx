import { useEffect, useRef, useState } from 'react';
import type { Chat, State, Task } from '../types.ts';
import { AiError, collectNotes } from '../ai/client.ts';
import type { FoundTask } from '../ai/prompts.ts';
import { dueLabel } from '../deadline.ts';
import { phoneOf, telLink } from '../phone.ts';
import { newTask, saveTask, updateContact } from '../store.ts';
import { aiBarrier } from '../ai/consent.ts';
import { Consent } from './Consent.tsx';
import { byDue, TaskList, TaskSheet } from './Tasks.tsx';
import { Icon, Sheet } from './ui.tsx';

/** Alles Wissenswerte zu einem Kontakt: Firma, offene Aufgaben, Absprachen und eigene Notizen. */
export function ContactSheet({ chat, state, onClose }: { chat: Chat; state: State; onClose: () => void }) {
  const contact = state.contacts[chat.id] ?? {};
  const [editing, setEditing] = useState<Task | null>(null);
  const [phase, setPhase] = useState<'idle' | 'consent' | 'loading'>('idle');
  const [error, setError] = useState('');
  const [found, setFound] = useState<FoundTask[]>([]);
  const request = useRef<AbortController>(null);
  useEffect(() => () => request.current?.abort(), []);

  const call = telLink(phoneOf(chat, state));
  const mine = state.tasks.filter((t) => t.chatId === chat.id);
  const todo = mine.filter((t) => !t.done).sort(byDue);

  async function collect() {
    const controller = (request.current = new AbortController());
    setPhase('loading');
    setError('');
    try {
      const notes = await collectNotes(chat, { tone: state.settings.tone, context: contact.context, company: contact.company }, controller.signal);
      if (controller.signal.aborted) return;
      updateContact(chat.id, (c) => ({ company: c.company || notes.company || undefined, agreements: notes.agreements, updatedAt: Date.now() }));
      setFound(notes.tasks.filter((f) => !mine.some((t) => t.text === f.text)));
    } catch (e) {
      if (controller.signal.aborted) return;
      setError(e instanceof AiError ? e.message : 'Das hat nicht geklappt. Versuch es noch einmal.');
    }
    setPhase('idle');
  }

  // Zwei Dialoge übereinander sind auf dem iPhone unübersichtlich, deshalb ersetzt einer den anderen
  if (editing) return <TaskSheet task={editing} onClose={() => setEditing(null)} />;

  return (
    <Sheet title={chat.name} onClose={onClose}>
      {!chat.group && (
        <label className="field">
          Firma
          <input id="contact-company" value={contact.company ?? ''} maxLength={200} placeholder="Noch nicht bekannt" onChange={(e) => updateContact(chat.id, () => ({ company: e.target.value }))} />
        </label>
      )}

      {!chat.group && (
        <div className="field">
          <label htmlFor="contact-phone">Telefon</label>
          <div className="with-action">
            <input
              id="contact-phone"
              type="tel"
              autoComplete="off"
              maxLength={40}
              value={contact.phone ?? ''}
              placeholder={chat.phone ?? 'Noch nicht bekannt'}
              onChange={(e) => updateContact(chat.id, () => ({ phone: e.target.value || undefined }))}
            />
            {call && (
              <a className="round" href={call} aria-label="Anrufen">
                <Icon name="phone" />
              </a>
            )}
          </div>
        </div>
      )}

      <label className="field">
        Worum es geht
        <textarea
          id="contact-context"
          rows={4}
          maxLength={2000}
          value={contact.context ?? ''}
          placeholder="Die KI füllt das, sobald sie eine Antwort vorbereitet."
          onChange={(e) => updateContact(chat.id, () => ({ context: e.target.value }))}
        />
        <small>Daraus entstehen deine Antwortentwürfe. Du kannst alles korrigieren.</small>
      </label>

      <section>
        <h3>Offene Aufgaben</h3>
        <TaskList tasks={todo} onEdit={setEditing} />
        {found.map((f) => (
          <button
            key={f.text}
            className="found"
            onClick={() => {
              saveTask(newTask(chat.id, f.text, f.due));
              setFound((l) => l.filter((x) => x !== f));
            }}
          >
            <Icon name="plus" />
            <span>
              {f.text}
              <small>{f.due === undefined ? 'Vorschlag aus dem Chat' : `Vorschlag aus dem Chat · ${dueLabel(f.due)}`}</small>
            </span>
          </button>
        ))}
        <button className="link" onClick={() => setEditing(newTask(chat.id))}>
          Aufgabe hinzufügen
        </button>
      </section>

      <section>
        <h3>Letzte Absprachen</h3>
        {contact.agreements?.length ? (
          <ul className="agreements">
            {contact.agreements.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        ) : (
          <p className="hint">{contact.updatedAt ? 'Im Chat stehen keine Absprachen.' : 'Noch nichts festgehalten.'}</p>
        )}
        {error && <p role="alert">{error}</p>}
        {phase === 'consent' ? (
          <Consent chat={chat} settings={state.settings} onAccept={() => void collect()} />
        ) : (
          <button className="link" disabled={phase === 'loading'} onClick={() => (aiBarrier(chat, state.settings) ? setPhase('consent') : void collect())}>
            {phase === 'loading' ? 'KI liest den Chat …' : contact.updatedAt ? 'Aus dem Chat aktualisieren' : 'Mit KI aus dem Chat holen'}
          </button>
        )}
      </section>

      <label className="field">
        Eigene Notizen
        <textarea id="contact-note" rows={3} value={contact.note ?? ''} onChange={(e) => updateContact(chat.id, () => ({ note: e.target.value }))} />
      </label>
    </Sheet>
  );
}
