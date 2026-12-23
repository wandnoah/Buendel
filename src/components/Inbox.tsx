import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { Found } from '../protocol.ts';
import type { Chat, NetworkId, State } from '../types.ts';
import { NETWORK_IDS, NETWORKS } from '../networks/index.ts';
import { formatTime, startOfDay } from '../slots.ts';
import { summaryOf } from '../message.ts';
import { jumpTo, markRead, openFound, searchTelegram, setArchived, showNotice, updateChat, useServer, useTyping } from '../store.ts';
import { open } from '../navigation.ts';
import { useDock } from '../dock.ts';
import { useHold } from '../hold.ts';
import { ChatMenu } from './ChatMenu.tsx';
import { readyDraft } from './DraftCard.tsx';
import { openTasks } from './Tasks.tsx';
import { Avatar, Icon, Sheet } from './ui.tsx';

type Filter = 'ungelesen' | 'archiv' | NetworkId;

function when(at: number) {
  const now = Date.now();
  if (at >= startOfDay(now)) return formatTime(at);
  if (at >= startOfDay(now, -1)) return 'Gestern';
  if (at >= startOfDay(now, -6)) return new Date(at).toLocaleDateString('de-DE', { weekday: 'short' });
  return new Date(at).toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric' });
}

const LIMIT = 92;

/** Nach rechts wischen: gelesen/ungelesen. Nach links: archivieren. Gedrückt halten: alles Weitere. */
function SwipeRow({ chat, onMenu, children }: { chat: Chat; onMenu: (id: string) => void; children: ReactNode }) {
  const [dx, setDx] = useState(0);
  const from = useRef<{ x: number; y: number; active: boolean } | null>(null);
  const swiped = useRef(false);
  const hold = useHold(() => {
    from.current = null;
    onMenu(chat.id);
  });

  const move = (e: PointerEvent) => {
    const f = from.current;
    if (!f) return;
    const x = e.clientX - f.x;
    if (!f.active) {
      if (Math.abs(x) < 10 || Math.abs(x) < Math.abs(e.clientY - f.y)) return;
      f.active = true;
      swiped.current = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    setDx(Math.max(-LIMIT * 1.3, Math.min(LIMIT * 1.3, x)));
  };
  const end = (commit: boolean) => {
    if (commit && dx <= -LIMIT) setArchived(chat, !chat.archived);
    if (commit && dx >= LIMIT) {
      if (chat.unread) markRead(chat.id);
      else updateChat(chat.id, { unread: 1 });
    }
    from.current = null;
    setDx(0);
  };

  return (
    <li className={`swipe ${dx > 0 ? 'to-read' : dx < 0 ? 'to-archive' : ''}`}>
      <span className="swipe-label" aria-hidden="true">
        <Icon name={dx > 0 ? 'unread' : 'archive'} />
        {dx > 0 ? (chat.unread ? 'Gelesen' : 'Ungelesen') : chat.archived ? 'Zurückholen' : 'Archivieren'}
      </span>
      <div
        className="swipe-front"
        style={dx ? { transform: `translateX(${dx}px)`, transition: 'none' } : undefined}
        {...hold}
        onPointerDown={(e) => {
          swiped.current = false;
          if (e.pointerType !== 'mouse') from.current = { x: e.clientX, y: e.clientY, active: false };
        }}
        onPointerMove={move}
        onPointerUp={() => end(true)}
        onPointerCancel={() => end(false)}
        onClickCapture={(e) => {
          if (swiped.current) e.stopPropagation();
        }}
      >
        {children}
      </div>
    </li>
  );
}

function Row({ chat, selected, tasks, ready, onMenu }: { chat: Chat; selected: boolean; tasks: number; ready: boolean; onMenu: (id: string) => void }) {
  const typing = useTyping(chat.id);
  const last = chat.messages.at(-1);
  const sender = last?.mine ? 'Du: ' : last?.author ? `${last.author}: ` : '';
  return (
    <SwipeRow chat={chat} onMenu={onMenu}>
      <button
        className={`row ${chat.unread ? 'unread' : ''} ${selected ? 'selected' : ''}`}
        onClick={() => open(`chat-${chat.id}`)}
      >
        <Avatar chat={chat} />
        <span className="row-text">
          <span className="row-top">
            <strong>{chat.name}</strong>
            {chat.muted && (
              <span className="muted" role="img" aria-label="Stummgeschaltet">
                <Icon name="mute" />
              </span>
            )}
            {tasks > 0 && (
              <span className="open-tasks" aria-label={`${tasks} offene Aufgaben`}>
                <Icon name="check" />
                {tasks}
              </span>
            )}
            <time>{last && when(last.at)}</time>
          </span>
          <span className="row-bottom">
            <span className="preview">
              {typing ? (
                <em>schreibt …</em>
              ) : chat.draft ? (
                <>
                  <em>Entwurf: </em>
                  {chat.draft}
                </>
              ) : (
                sender + (last ? summaryOf(last) : '')
              )}
            </span>
            {ready && (
              <span className="ready">
                <span className="sr">Antwort </span>Bereit
              </span>
            )}
            {chat.unread > 0 && (
              <span className={`count ${chat.muted ? 'quiet' : ''}`} aria-label={`${chat.unread} ungelesen`}>
                {chat.unread}
              </span>
            )}
          </span>
        </span>
        <span className="sr">über {NETWORKS[chat.network].label}</span>
      </button>
    </SwipeRow>
  );
}

function Pin({ chat, selected, onMenu }: { chat: Chat; selected: boolean; onMenu: (id: string) => void }) {
  const hold = useHold(() => onMenu(chat.id));
  return (
    <li>
      <button className={selected ? 'selected' : ''} aria-label={chat.name + (chat.unread ? `, ${chat.unread} ungelesen` : '')} {...hold} onClick={() => open(`chat-${chat.id}`)}>
        <Avatar chat={chat} />
        {chat.unread > 0 && <i className="dot" />}
      </button>
    </li>
  );
}

/** Treffer aus dem ganzen Telegram-Konto: neue Gesprächspartner und ältere Nachrichten. */
function TelegramResults({ query, known }: { query: string; known: Set<string> }) {
  const [found, setFound] = useState<Found | null>(null);
  const [state, setState] = useState<'loading' | 'done' | string>('loading');
  useEffect(() => {
    setState('loading');
    let current = true;
    const timer = setTimeout(() => {
      searchTelegram(query).then(
        (f) => {
          if (!current) return;
          setFound(f);
          setState('done');
        },
        (e: Error) => {
          if (!current) return;
          setFound(null);
          setState(e.message);
        },
      );
    }, 450);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [query]);

  async function show(chatId: string, messageId?: string) {
    try {
      await openFound(chatId);
      if (messageId) jumpTo(chatId, messageId);
      open(`chat-${chatId}`);
    } catch (e) {
      showNotice(e instanceof Error ? e.message : 'Der Chat ließ sich nicht öffnen.');
    }
  }

  const people = found?.people.filter((p) => !known.has(p.id)) ?? [];
  return (
    <div className="found-list">
      {people.length > 0 && <h2>Neuer Chat</h2>}
      {people.map((p) => (
        <button key={p.id} onClick={() => void show(p.id)}>
          <Avatar chat={{ ...p, network: 'telegram' }} />
          <strong>{p.name}</strong>
        </button>
      ))}
      {!!found?.messages.length && <h2>Nachrichten</h2>}
      {found?.messages.map(({ chatId, chatName, message }) => (
        <button key={`${chatId}/${message.id}`} onClick={() => void show(chatId, message.id)}>
          <span>
            <strong>{chatName}</strong>
            <small>{summaryOf(message)}</small>
          </span>
          <time>{when(message.at)}</time>
        </button>
      ))}
      {state !== 'done' && <p className="note" role="status">{state === 'loading' ? 'Telegram wird durchsucht …' : state}</p>}
    </div>
  );
}

export function Inbox({ state, selected, children }: { state: State; selected?: string; children?: ReactNode }) {
  const [filter, setFilter] = useState<Filter | null>(null);
  const [search, setSearch] = useState('');
  /** `new`: über „Neuer Chat“ geöffnet, dasselbe Feld mit anderem Hinweis. */
  const [searching, setSearching] = useState<false | 'all' | 'new'>(false);
  const [menu, setMenu] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const dock = useDock();
  const { link, telegram } = useServer();
  const live = link === 'online' && telegram === 'ready';
  const todo = state.tasks.filter((t) => !t.done);
  const q = search.trim().toLocaleLowerCase('de');

  const visible = state.chats.filter((c) => !state.settings.hidden.includes(c.network));
  const away = (c: Chat) => !!(c.archived || c.snoozedUntil);
  const inbox = visible.filter((c) => !away(c));
  const inFilter =
    filter === 'archiv'
      ? visible.filter(away)
      : filter === 'ungelesen'
        ? inbox.filter((c) => c.unread)
        : filter
          ? inbox.filter((c) => c.network === filter)
          : q
            ? visible
            : inbox;
  const matches = q
    ? inFilter.filter((c) => c.name.toLocaleLowerCase('de').includes(q) || c.messages.some((m) => summaryOf(m).toLocaleLowerCase('de').includes(q)))
    : inFilter;
  const sorted = [...matches].sort((a, b) => (b.messages.at(-1)?.at ?? 0) - (a.messages.at(-1)?.at ?? 0));
  // Feste Reihenfolge, damit unter dem Daumen nichts den Platz wechselt
  const pins = inbox.filter((c) => c.pinned).sort((a, b) => a.name.localeCompare(b.name, 'de'));
  const menuChat = state.chats.find((c) => c.id === menu);

  const filters: [Filter, string][] = [
    ['ungelesen', 'Ungelesen'],
    ...NETWORK_IDS.filter((n) => visible.some((c) => c.network === n)).map((n): [Filter, string] => [n, NETWORKS[n].label]),
    ...(visible.some(away) ? [['archiv', 'Archiv'] as [Filter, string]] : []),
  ];

  const startSearch = (mode: 'all' | 'new') => {
    // iOS öffnet die Tastatur nur, wenn das Feld noch im selben Tipp den Fokus bekommt
    flushSync(() => {
      setMore(false);
      setSearching(mode);
    });
    input.current?.focus();
  };
  const endSearch = () => {
    // Schließt auf dem iPhone auch die Tastatur
    input.current?.blur();
    setSearching(false);
    setSearch('');
    setFilter(null);
  };

  return (
    <section className="pane inbox">
      <h1 className="sr">Chats</h1>
      {link === 'offline' && inbox.some((c) => c.live) && <p className="offline">Keine Verbindung. Ich versuche es weiter.</p>}
      <div className="scroll">
        <ul className="rows">
          {sorted.map((c) => (
            <Row
              key={c.id}
              chat={c}
              selected={c.id === selected}
              tasks={todo.filter((t) => t.chatId === c.id).length}
              ready={!!readyDraft(c, state)}
              onMenu={setMenu}
            />
          ))}
        </ul>
        {searching && live && q.length > 1 && <TelegramResults query={search.trim()} known={new Set(matches.map((c) => c.id))} />}
        {searching && live && !q && <p className="note">Für einen neuen Chat gib einen Namen, einen @Nutzernamen oder eine Telefonnummer mit +49 ein.</p>}
        {!visible.length && !live && link === 'online' && telegram !== 'connecting' ? (
          <div className="empty">
            <p>Verbinde Telegram, dann stehen deine Chats hier.</p>
            <button className="link" onClick={() => open('einstellungen')}>
              Zu den Einstellungen
            </button>
          </div>
        ) : !sorted.length && !(searching && live && q) && (
          <p className="empty">{q ? `Nichts gefunden für „${search.trim()}“.` : filter ? 'Hier ist nichts.' : 'Alles erledigt.'}</p>
        )}
        <div className="dock-space" />
      </div>
      {/* Unten, damit der Daumen herankommt; beim Tippen liegt alles direkt über der Tastatur */}
      <div className="dock" ref={dock}>
        {children}
        {searching ? (
          <>
            <div className="chips glass" role="group" aria-label="Filter">
              {filters.map(([id, label]) => (
                <button key={id} aria-pressed={filter === id} onClick={() => setFilter(filter === id ? null : id)}>
                  {label}
                </button>
              ))}
            </div>
            <div className="dock-row">
              <label className="search glass">
                <Icon name="search" />
                <input
                  ref={input}
                  id="search"
                  type="search"
                  placeholder={searching === 'new' ? 'Name, @Name oder +49 …' : 'Suchen'}
                  aria-label="Chats durchsuchen"
                  autoComplete="off"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </label>
              <button className="round glass" onClick={endSearch} aria-label="Suche schließen">
                <Icon name="close" />
              </button>
            </div>
          </>
        ) : (
          <nav className="dock-row" aria-label="Bereiche">
            <button className="round glass" onClick={() => setMore(true)} aria-label={todo.length ? `Menü, ${todo.length} offene Aufgaben` : 'Menü'}>
              <Icon name="menu" />
              {todo.length > 0 && <b aria-hidden="true">{todo.length}</b>}
            </button>
            {pins.length ? (
              <ul className="pins glass" aria-label="Favoriten">
                {pins.map((c) => (
                  <Pin key={c.id} chat={c} selected={c.id === selected} onMenu={setMenu} />
                ))}
              </ul>
            ) : (
              <button className="no-pins glass" onClick={() => showNotice('Halte einen Chat in der Liste gedrückt und wähle „Zu den Favoriten“.')}>
                <Icon name="star" />
                Favoriten
              </button>
            )}
            <button className="round glass" onClick={() => startSearch('all')} aria-label="Suchen">
              <Icon name="search" />
            </button>
          </nav>
        )}
      </div>
      {more && (
        <Sheet title="Menü" onClose={() => setMore(false)}>
          <div className="options">
            <button onClick={() => startSearch('new')}>
              Neuer Chat
              <Icon name="plus" />
            </button>
            <button onClick={openTasks}>
              {todo.length ? `Aufgaben (${todo.length})` : 'Aufgaben'}
              <Icon name="check" />
            </button>
            <button onClick={() => open('einstellungen')}>
              Einstellungen
              <Icon name="settings" />
            </button>
          </div>
        </Sheet>
      )}
      {menuChat && <ChatMenu chat={menuChat} onClose={() => setMenu(null)} />}
    </section>
  );
}
