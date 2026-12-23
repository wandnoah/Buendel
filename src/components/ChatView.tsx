import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Chat, Message, State, Task } from '../types.ts';
import { NETWORKS } from '../networks/index.ts';
import { formatShortSlot, formatSlot, formatTime, startOfDay } from '../slots.ts';
import { summaryOf, wordsOf } from '../message.ts';
import { phoneOf, telLink } from '../phone.ts';
import { stopPlayback } from '../player.ts';
import { confirmSlot, loadOlder, newTask, react, retry, saveTask, setOpenChat, showNotice, takeTarget, updateChat, useTyping } from '../store.ts';
import { useDock } from '../dock.ts';
import { useHold } from '../hold.ts';
import { dueLabel, findDeadline } from '../deadline.ts';
import { Attachment } from './Attachment.tsx';
import { ChatMenu } from './ChatMenu.tsx';
import { Composer } from './Composer.tsx';
import { ContactSheet } from './ContactSheet.tsx';
import { MessageSheet } from './MessageSheet.tsx';
import { TaskSheet } from './Tasks.tsx';
import { Avatar, Icon } from './ui.tsx';

function dayLabel(at: number) {
  const now = Date.now();
  if (at >= startOfDay(now)) return 'Heute';
  if (at >= startOfDay(now, -1)) return 'Gestern';
  return new Date(at).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
}

/** Steht in der Nachricht eine Frist, wird daraus mit einem Tipp eine Aufgabe. */
function TaskChip({ message, chatId, tasks, onOpen }: { message: Message; chatId: string; tasks: Task[]; onOpen: (t: Task) => void }) {
  const task = tasks.find((t) => t.messageId === message.id && t.chatId === chatId);
  const words = wordsOf(message);
  const found = useMemo(() => findDeadline(words, message.at), [words, message.at]);
  const side = message.mine ? 'chip mine' : 'chip';
  if (task) {
    return (
      <button className={`${side} saved`} onClick={() => onOpen(task)}>
        <Icon name="check" />
        {task.done ? 'Aufgabe erledigt' : task.due === undefined ? 'Aufgabe' : `Aufgabe, ${dueLabel(task.due)}`}
      </button>
    );
  }
  if (!found || found.due < startOfDay(Date.now())) return null;
  return (
    <button className={side} onClick={() => saveTask(newTask(chatId, found.text, found.due, message.id))}>
      <Icon name="plus" />
      Aufgabe bis {dueLabel(found.due)}
    </button>
  );
}

/** Sprechblase. Gedrückt halten öffnet, was sich mit der Nachricht tun lässt. */
function Bubble({ chat, message: m, follows, onActions }: { chat: Chat; message: Message; follows: boolean; onActions: () => void }) {
  const hold = useHold(onActions);
  const quoted = m.replyTo && (chat.messages.find((x) => x.id === m.replyTo!.id) ?? null);
  const quote = m.replyTo && (m.replyTo.text || (quoted ? summaryOf(quoted) : 'Frühere Nachricht'));
  const bare = m.media?.kind === 'sticker';
  return (
    <div
      id={`message-${m.id}`}
      className={`bubble ${m.mine ? 'mine' : ''} ${follows ? 'follows' : ''} ${bare ? 'bare' : ''}`}
      {...hold}
    >
      {m.author && !follows && <strong>{m.author}</strong>}
      {quote && (
        <button className="quote" onClick={() => document.getElementById(`message-${m.replyTo!.id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })}>
          {quote}
        </button>
      )}
      <Attachment chat={chat} message={m} />
      {m.text && <p>{m.text}</p>}
      <time>{m.status === 'sending' ? 'wird gesendet' : (m.edited ? 'bearbeitet ' : '') + formatTime(m.at)}</time>
      {m.reactions && (
        <span className="reactions">
          {m.reactions.map((x) => (
            <button key={x.emoji} aria-pressed={x.mine} aria-label={`${x.emoji}, ${x.count}`} onClick={() => react(chat.id, m, x.emoji)}>
              {x.emoji}
              {x.count > 1 && ` ${x.count}`}
            </button>
          ))}
        </span>
      )}
    </div>
  );
}

export function ChatView({ chat, state, onBack }: { chat: Chat; state: State; onBack: () => void }) {
  const typing = useTyping(chat.id);
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const dock = useDock();
  const atEnd = useRef(true);
  const [sheet, setSheet] = useState<'menu' | 'contact' | Task | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const chosen = chat.messages.find((m) => m.id === selected);
  const call = telLink(phoneOf(chat, state));

  useEffect(() => {
    setOpenChat(chat.id);
    const onVisible = () => document.visibilityState === 'visible' && setOpenChat(chat.id);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      setOpenChat(null);
      stopPlayback();
    };
  }, [chat.id]);

  // Aus der Suche: so weit zurückblättern, bis die gesuchte Nachricht da ist
  useEffect(() => {
    const wanted = takeTarget(chat.id);
    if (!wanted) return;
    let current = true;
    void (async () => {
      const find = () => document.getElementById(`message-${wanted}`);
      for (let i = 0; i < 40 && current && !find(); i++) {
        if (!(await loadOlder(chat.id))) await new Promise((r) => setTimeout(r, 150));
        await new Promise(requestAnimationFrame);
      }
      if (!current) return;
      const el = find();
      if (!el) return showNotice('Die Nachricht liegt zu weit zurück. Sieh sie dir in Telegram an.');
      atEnd.current = false;
      el.scrollIntoView({ block: 'center' });
      el.classList.add('found-message');
      setTimeout(() => el.classList.remove('found-message'), 2000);
    })();
    return () => void (current = false);
  }, [chat.id]);

  // Am Ende bleiben, wenn Tastatur, Vorschläge oder neue Nachrichten Platz brauchen.
  useLayoutEffect(() => {
    const el = scroller.current!;
    const stick = () => {
      if (atEnd.current) el.scrollTop = el.scrollHeight;
    };
    stick();
    const observer = new ResizeObserver(stick);
    observer.observe(el);
    observer.observe(content.current!);
    return () => observer.disconnect();
  }, []);

  // Beim Nachladen oben bleibt stehen, was man gerade liest
  const firstId = chat.messages[0]?.id;
  const before = useRef({ firstId, height: 0 });
  useLayoutEffect(() => {
    const el = scroller.current!;
    if (before.current.firstId !== firstId && !atEnd.current && before.current.height) el.scrollTop += el.scrollHeight - before.current.height;
    before.current = { firstId, height: el.scrollHeight };
  });

  const lastIsMine = chat.messages.at(-1)?.mine;
  useLayoutEffect(() => {
    if (!lastIsMine) return;
    atEnd.current = true;
    scroller.current!.scrollTop = scroller.current!.scrollHeight;
  }, [chat.messages.length, lastIsMine]);

  return (
    <section className="pane chat">
      <header className="chat-top">
        <button className="round back" onClick={onBack} aria-label="Zurück">
          <Icon name="back" />
        </button>
        <button className="who" onClick={() => setSheet('contact')} aria-label={`${chat.name}, Kontakt und Notizen`}>
          <Avatar chat={chat} />
          <span>
            <h1>{chat.name}</h1>
            <p>{typing ? 'schreibt …' : state.contacts[chat.id]?.company || NETWORKS[chat.network].label}</p>
          </span>
        </button>
        {call && (
          <a className="round" href={call} aria-label={`${chat.name} anrufen`}>
            <Icon name="phone" />
          </a>
        )}
        <button className="round" onClick={() => setSheet('menu')} aria-label="Optionen">
          <Icon name="more" />
        </button>
      </header>

      <div
        className="scroll messages"
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
          if (el.scrollTop < 300 && !atEnd.current) void loadOlder(chat.id);
        }}
      >
        <div ref={content} role="log" aria-label="Nachrichten">
          {chat.messages.map((m, i) => {
            const prev = chat.messages[i - 1];
            const newDay = !prev || startOfDay(prev.at) !== startOfDay(m.at);
            const follows = !newDay && prev.mine === m.mine && prev.author === m.author && m.at - prev.at < 600_000;
            return (
              <Fragment key={m.id}>
                {newDay && <p className="day">{dayLabel(m.at)}</p>}
                <Bubble chat={chat} message={m} follows={follows} onActions={() => setSelected(m.id)} />
                <TaskChip message={m} chatId={chat.id} tasks={state.tasks} onOpen={setSheet} />
                {m.status === 'failed' && (
                  <button className="link failed" onClick={() => retry(chat.id, m)}>
                    Nicht gesendet. Erneut versuchen
                  </button>
                )}
              </Fragment>
            );
          })}
          {typing && (
            <div className="bubble typing" aria-label="schreibt">
              <i />
              <i />
              <i />
            </div>
          )}
          <div className="dock-space" />
        </div>
      </div>

      <div className="dock" ref={dock}>
        {chat.offer && (
          <div className="offer">
            <p>
              <strong>{chat.offer.title}:</strong> Welche Zeit wurde zugesagt?
            </p>
            <button className="round" aria-label="Angebot schließen" onClick={() => updateChat(chat.id, { offer: undefined })}>
              <Icon name="close" />
            </button>
            <div>
              {chat.offer.slots.map((s) => (
                <button
                  key={s}
                  onClick={() => {
                    confirmSlot(chat, s);
                    if (!chat.draft) updateChat(chat.id, { draft: `Super, dann ${formatSlot(s)}. Ist eingetragen!` });
                  }}
                >
                  {formatShortSlot(s)}
                </button>
              ))}
            </div>
          </div>
        )}
        <Composer chat={chat} state={state} />
      </div>

      {sheet === 'menu' && <ChatMenu chat={chat} onClose={() => setSheet(null)} onLeave={onBack} />}
      {chosen && <MessageSheet chat={chat} message={chosen} onClose={() => setSelected(null)} />}
      {sheet === 'contact' && <ContactSheet chat={chat} state={state} onClose={() => setSheet(null)} />}
      {sheet && typeof sheet === 'object' && <TaskSheet task={sheet} onClose={() => setSheet(null)} />}
    </section>
  );
}
