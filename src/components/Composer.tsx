import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type MouseEvent } from 'react';
import type { Chat, State, Task, Tone } from '../types.ts';
import { AiError, exampleReplies, suggest, summarize } from '../ai/client.ts';
import { fillTemplate, findCommands, slashQuery, type Command } from '../commands.ts';
import { back } from '../navigation.ts';
import { offerText } from '../slots.ts';
import { shrinkPhoto } from '../media.ts';
import { summaryOf } from '../message.ts';
import { startRecording, type Recorder } from '../recorder.ts';
import { editMessage, newTask, send, showNotice, update, updateChat } from '../store.ts';
import { isTouch } from '../viewport.ts';
import { BookingSheet } from './BookingSheet.tsx';
import { aiBarrier } from '../ai/consent.ts';
import { Consent } from './Consent.tsx';
import { DraftCard, readyDraft, Sources } from './DraftCard.tsx';
import { ContactSheet } from './ContactSheet.tsx';
import { SnoozeSheet } from './SnoozeSheet.tsx';
import { TaskSheet } from './Tasks.tsx';
import { Icon, type IconName } from './ui.tsx';

type Panel =
  | { kind: 'loading'; task: 'suggest' | 'summary' }
  | { kind: 'suggest'; items: string[]; sources?: string[]; examples?: string }
  | { kind: 'summary'; text: string }
  | { kind: 'consent'; task: 'suggest' | 'summary' }
  | { kind: 'error'; task: 'suggest' | 'summary'; text: string };

const ICONS: Record<NonNullable<Command['action']>, IconName> = {
  photo: 'photo',
  file: 'file',
  task: 'check',
  contact: 'person',
  booking: 'calendar',
  suggest: 'spark',
  summary: 'text',
  snooze: 'clock',
};
const TONES: Tone[] = ['locker', 'neutral', 'förmlich'];

/** Mehr nimmt der Server nicht an. */
const MAX_UPLOAD = 50_000_000;

/** Hält den Fokus im Textfeld, damit die iPhone-Tastatur beim Tippen auf Knöpfe offen bleibt. */
const keepFocus = (e: MouseEvent) => e.preventDefault();

/** Läuft statt des Textfelds, solange aufgenommen wird. */
function Recording({ recorder, onEnd }: { recorder: Recorder; onEnd: (r: { blob: Blob; duration: number } | null) => void }) {
  const [now, setNow] = useState(Date.now());
  const done = useRef(false);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => {
      clearInterval(timer);
      // Chat verlassen: nicht heimlich weiter aufnehmen
      if (!done.current) recorder.cancel();
    };
  }, [recorder]);
  const seconds = Math.max(0, Math.floor((now - recorder.startedAt) / 1000));
  return (
    <footer className="composer recording">
      <button className="round glass" aria-label="Aufnahme verwerfen" onClick={() => onEnd(null)}>
        <Icon name="trash" />
      </button>
      <span role="timer" className="glass">
        <i />
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
      </span>
      <button
        className="round send"
        aria-label="Sprachnachricht senden"
        onClick={() => {
          done.current = true;
          void recorder.stop().then(onEnd);
        }}
      >
        <Icon name="send" />
      </button>
    </footer>
  );
}

export function Composer({ chat, state }: { chat: Chat; state: State }) {
  const input = useRef<HTMLTextAreaElement>(null);
  const request = useRef<AbortController>(null);
  const [caret, setCaret] = useState(chat.draft.length);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [sheet, setSheet] = useState<'booking' | 'snooze' | 'contact' | Task | null>(null);

  const photos = useRef<HTMLInputElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const [recorder, setRecorder] = useState<Recorder | null>(null);

  const text = chat.draft;
  const slash = dismissed ? null : slashQuery(text, caret);
  const commands = slash ? findCommands(slash.query, state.shortcuts) : [];
  const menuOpen = commands.length > 0;
  const current = Math.min(active, commands.length - 1);

  // Vorschläge gehören zum Stand des Chats; mit jeder neuen Nachricht sind sie veraltet.
  useEffect(() => {
    setPanel(null);
    return () => request.current?.abort();
  }, [chat.messages.length]);

  useLayoutEffect(() => {
    const el = input.current!;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 176)}px`;
  }, [text]);

  const setText = (value: string, position = value.length, focus = true) => {
    updateChat(chat.id, { draft: value });
    setCaret(position);
    requestAnimationFrame(() => {
      if (focus) input.current?.focus({ preventScroll: true });
      input.current?.setSelectionRange(position, position);
    });
  };

  async function run(task: 'suggest' | 'summary', tone = state.settings.tone, ask = !!aiBarrier(chat, state.settings)) {
    request.current?.abort();
    if (ask) return setPanel({ kind: 'consent', task });
    const controller = new AbortController();
    request.current = controller;
    setPanel({ kind: 'loading', task });
    const known = { tone, context: state.contacts[chat.id]?.context, company: state.contacts[chat.id]?.company };
    let next: Panel;
    try {
      next =
        task === 'suggest'
          ? { kind: 'suggest', ...(await suggest(chat, known, controller.signal)) }
          : { kind: 'summary', text: await summarize(chat, known, controller.signal) };
    } catch (e) {
      const message = e instanceof AiError ? e.message : 'Das hat nicht geklappt. Versuch es noch einmal.';
      next =
        task === 'suggest' && e instanceof AiError && e.unavailable
          ? { kind: 'suggest', items: exampleReplies(tone), examples: message }
          : { kind: 'error', task, text: message };
    }
    if (!controller.signal.aborted) setPanel(next);
  }

  function choose(command: Command) {
    const start = slash?.start ?? text.length;
    const before = text.slice(0, start);
    const after = text.slice(slash ? caret : start);
    const insert = command.text ? fillTemplate(command.text, chat) : '';
    setText(before + insert + after, before.length + insert.length, !command.action || command.action === 'suggest');
    setActive(0);
    if (command.action === 'suggest' || command.action === 'summary') void run(command.action);
    if (command.action === 'booking' || command.action === 'snooze' || command.action === 'contact') setSheet(command.action);
    // Muss direkt aus dem Tipp heraus geschehen, sonst öffnet Safari die Auswahl nicht
    if (command.action === 'photo') photos.current?.click();
    if (command.action === 'file') files.current?.click();
    if (command.action === 'task') setSheet(newTask(chat.id));
  }

  const editing = chat.messages.find((m) => m.id === chat.editing);
  const answering = chat.messages.find((m) => m.id === chat.replyTo);
  const leaveContext = () => {
    updateChat(chat.id, { replyTo: undefined, editing: undefined, draft: editing ? '' : text });
    setCaret(0);
  };
  // Nach „Antworten“ und „Bearbeiten“ gleich weiterschreiben
  useEffect(() => {
    if (chat.replyTo || chat.editing) input.current?.focus({ preventScroll: true });
  }, [chat.replyTo, chat.editing]);

  /** Schickt Dateien ab; ein schon geschriebener Text wird zur Bildunterschrift der ersten. */
  async function attach(list: Iterable<File>, asFile = false) {
    let caption = editing ? '' : text.trim();
    for (const file of list) {
      if (file.size > MAX_UPLOAD) {
        showNotice(`„${file.name}“ ist größer als 50 MB. Schick es bitte über Telegram.`);
        continue;
      }
      const photo = !asFile && file.type.startsWith('image/') && file.type !== 'image/gif' ? await shrinkPhoto(file) : null;
      const isVideo = !asFile && file.type.startsWith('video/');
      send(chat.id, caption, {
        file: photo?.blob ?? file,
        media: photo
          ? { kind: 'photo', name: 'foto.jpg', mime: 'image/jpeg', size: photo.blob.size, width: photo.width, height: photo.height }
          : { kind: isVideo ? 'video' : 'file', name: file.name || 'datei', mime: file.type || 'application/octet-stream', size: file.size },
      });
      caption = '';
    }
  }

  function onPaste(e: ClipboardEvent) {
    if (!e.clipboardData.files.length) return;
    e.preventDefault();
    void attach([...e.clipboardData.files]);
  }

  async function record() {
    try {
      setRecorder(await startRecording());
    } catch (e) {
      showNotice(e instanceof Error ? e.message : 'Aufnehmen geht hier nicht.');
    }
  }

  function submit() {
    const value = text.trim();
    if (!value) return;
    if (editing) editMessage(chat.id, editing, value);
    else send(chat.id, value);
    setCaret(0);
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.nativeEvent.isComposing) return;
    if (menuOpen) {
      const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
      if (step) {
        e.preventDefault();
        setActive((current + step + commands.length) % commands.length);
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        choose(commands[current]);
      } else if (e.key === 'Escape') {
        setDismissed(true);
      }
    } else if (e.key === 'Enter' && !e.shiftKey && !isTouch()) {
      e.preventDefault();
      submit();
    }
  }

  function openMenu() {
    if (menuOpen) return setDismissed(true);
    setDismissed(false);
    setActive(0);
    const before = text.slice(0, caret);
    const add = !before || /\s$/.test(before) ? '/' : ' /';
    setText(before + add + text.slice(caret), caret + add.length);
  }

  if (recorder) {
    return (
      <Recording
        recorder={recorder}
        onEnd={(result) => {
          setRecorder(null);
          if (!result) return;
          send(chat.id, '', { file: result.blob, media: { kind: 'voice', name: 'aufnahme', mime: result.blob.type || 'audio/mp4', duration: result.duration, size: result.blob.size } });
        }}
      />
    );
  }

  return (
    <footer className="composer">
      <input ref={photos} type="file" accept="image/*,video/*" multiple hidden onChange={(e) => { void attach([...e.target.files!]); e.target.value = ''; }} />
      <input ref={files} type="file" multiple hidden onChange={(e) => { void attach([...e.target.files!], true); e.target.value = ''; }} />
      {(editing || answering) && (
        <div className="context-bar">
          <Icon name={editing ? 'edit' : 'reply'} />
          <span>
            <strong>{editing ? 'Bearbeiten' : `Antwort an ${answering!.mine ? 'dich selbst' : (answering!.author ?? chat.name)}`}</strong>
            <small>{summaryOf((editing ?? answering)!)}</small>
          </span>
          <button className="round" aria-label="Abbrechen" onMouseDown={keepFocus} onClick={leaveContext}>
            <Icon name="close" />
          </button>
        </div>
      )}
      {menuOpen && (
        <ul className="menu" role="listbox" id="commands" aria-label="Kürzel">
          {commands.map((c, i) => (
            <li key={c.name} role="option" id={`command-${i}`} aria-selected={i === current}>
              <button tabIndex={-1} onMouseDown={keepFocus} onClick={() => choose(c)}>
                <Icon name={c.action ? ICONS[c.action] : 'slash'} />
                <span>
                  <strong>/{c.name}</strong>
                  <small>{c.hint}</small>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {!menuOpen && panel && (
        <div className="panel" aria-live="polite">
          <div className="panel-head">
            {panel.kind === 'suggest' || (panel.kind === 'loading' && panel.task === 'suggest') ? (
              <div className="tones" role="group" aria-label="Tonfall">
                {TONES.map((t) => (
                  <button
                    key={t}
                    aria-pressed={state.settings.tone === t}
                    onMouseDown={keepFocus}
                    onClick={() => {
                      update({ settings: { ...state.settings, tone: t } });
                      void run('suggest', t);
                    }}
                  >
                    {t}
                  </button>
                ))}
              </div>
            ) : (
              <strong>{panel.kind === 'consent' ? 'KI in diesem Chat' : 'Zusammenfassung'}</strong>
            )}
            <button
              className="round"
              aria-label="Schließen"
              onMouseDown={keepFocus}
              onClick={() => {
                request.current?.abort();
                setPanel(null);
              }}
            >
              <Icon name="close" />
            </button>
          </div>
          {panel.kind === 'loading' && (
            <div className="loading" role="status">
              <span className="sr">KI schreibt …</span>
              <i />
              <i />
              <i />
            </div>
          )}
          {panel.kind === 'suggest' && (
            <>
              {panel.examples && <p className="hint">{panel.examples} Das sind feste Beispiele, keine KI-Antworten.</p>}
              {panel.items.map((s) => (
                <button key={s} className="suggestion" onMouseDown={keepFocus} onClick={() => { setText(s); setPanel(null); }}>
                  {s}
                </button>
              ))}
              <Sources titles={panel.sources} />
            </>
          )}
          {panel.kind === 'summary' && <p>{panel.text}</p>}
          {panel.kind === 'consent' && (
            <Consent chat={chat} settings={state.settings} onAccept={() => (panel.task === 'suggest' && state.settings.autoReply ? setPanel(null) : void run(panel.task, undefined, false))} />
          )}
          {panel.kind === 'error' && (
            <p>
              {panel.text}{' '}
              <button className="link" onClick={() => void run(panel.task)}>
                Erneut versuchen
              </button>
            </p>
          )}
        </div>
      )}

      {!menuOpen && !panel && !text.trim() && !editing && (
        <DraftCard
          chat={chat}
          state={state}
          onEdit={setText}
          onOthers={() => void run('suggest')}
          onConsent={() => setPanel({ kind: 'consent', task: 'suggest' })}
        />
      )}

      <div className="input-row">
        <div className="input glass">
          <button className="round" onMouseDown={keepFocus} onClick={openMenu} aria-label="Anhängen und Kürzel" aria-expanded={menuOpen}>
            <Icon name={menuOpen ? 'close' : 'plus'} />
          </button>
          <textarea
            ref={input}
            id="message"
            rows={1}
            value={text}
            placeholder="Nachricht"
            aria-label={`Nachricht an ${chat.name}`}
            aria-controls={menuOpen ? 'commands' : undefined}
            aria-activedescendant={menuOpen ? `command-${current}` : undefined}
            enterKeyHint="enter"
            onChange={(e) => {
              updateChat(chat.id, { draft: e.target.value });
              setCaret(e.target.selectionStart);
              setDismissed(false);
              setActive(0);
            }}
            onPaste={onPaste}
            onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
            onKeyDown={onKeyDown}
          />
        </div>
        {text.trim() ? (
          <button className="round send" onMouseDown={keepFocus} onClick={submit} aria-label="Senden">
            <Icon name="send" />
          </button>
        ) : (
          <>
            <button className="round glass" onClick={() => void record()} aria-label="Sprachnachricht aufnehmen">
              <Icon name="mic" />
            </button>
            {/* Liegt schon ein Entwurf bereit, führt „Andere“ zu weiteren Vorschlägen */}
            {(panel || !readyDraft(chat, state)) && (
              <button className="round glass spark" onMouseDown={keepFocus} onClick={() => void run('suggest')} aria-label="KI-Antworten vorschlagen">
                <Icon name="spark" />
              </button>
            )}
          </>
        )}
      </div>

      {sheet === 'booking' && (
        <BookingSheet
          state={state}
          onClose={() => setSheet(null)}
          onPick={(offer) => {
            setSheet(null);
            updateChat(chat.id, { offerDraft: offer });
            const lead = text.trim();
            setText((lead ? `${lead}\n\n` : '') + offerText(offer.title, offer.minutes, offer.slots));
          }}
        />
      )}
      {sheet === 'contact' && <ContactSheet chat={chat} state={state} onClose={() => setSheet(null)} />}
      {sheet && typeof sheet === 'object' && <TaskSheet task={sheet} onClose={() => setSheet(null)} />}
      {sheet === 'snooze' && <SnoozeSheet chat={chat} onClose={() => setSheet(null)} onDone={back} />}
    </footer>
  );
}
