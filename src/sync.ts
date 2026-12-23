import type { RemoteChat, ServerEvent } from './protocol.ts';
import type { Chat, Message } from './types.ts';

/** So viele Nachrichten je Chat bleiben auf dem Gerät; Älteres lädt die App beim Hochscrollen. */
export const KEEP = 60;

const byTime = (a: Message, b: Message) => a.at - b.at || Number(a.id) - Number(b.id) || 0;

/** Fügt Nachrichten ein; gleiche IDs werden ersetzt statt verdoppelt. */
export function mergeMessages(old: Message[], incoming: Message[]): Message[] {
  const map = new Map(old.map((m) => [m.id, m]));
  for (const m of incoming) map.set(m.id, m);
  return [...map.values()].sort(byTime);
}

function fromRemote(r: RemoteChat, old?: Chat): Chat {
  const { last } = r;
  // Während die App zu war: Eine neue Nachricht holt den Chat zurück in den Posteingang
  const news = old && last && !last.mine && last.at > (old.messages.at(-1)?.at ?? 0);
  return {
    draft: '',
    pinned: r.pinned,
    archived: r.archived,
    ...old,
    ...(news && { archived: false, snoozedUntil: undefined }),
    id: r.id,
    name: r.name,
    group: r.group,
    network: 'telegram',
    live: true,
    muted: r.muted,
    phone: r.phone,
    appLink: r.appLink,
    photo: r.photo,
    unread: r.unread,
    messages: mergeMessages(old?.messages ?? [], r.last ? [r.last] : []),
  };
}

/** Wendet ein Ereignis des Servers auf die Chatliste an. */
export function applyEvent(chats: Chat[], e: ServerEvent, openChat: string | null): Chat[] {
  const patch = (id: string, fn: (c: Chat) => Partial<Chat>) => chats.map((c) => (c.id === id ? { ...c, ...fn(c) } : c));
  switch (e.type) {
    case 'chats': {
      const old = new Map(chats.map((c) => [c.id, c]));
      return e.chats.map((r) => fromRemote(r, old.get(r.id)));
    }
    case 'chat':
      return [...chats.filter((c) => c.id !== e.chat.id), fromRemote(e.chat, chats.find((c) => c.id === e.chat.id))];
    case 'message':
      return patch(e.chatId, (c) => ({
        messages: mergeMessages(e.randomId ? c.messages.filter((m) => m.id !== `out-${e.randomId}`) : c.messages, [e.message]),
        unread: e.message.mine || openChat === c.id ? 0 : (e.unread ?? c.unread + 1),
        // Eine neue Nachricht holt den Chat zurück in den Posteingang
        archived: false,
        snoozedUntil: undefined,
      }));
    case 'edit':
      return patch(e.chatId, (c) => (c.messages.some((m) => m.id === e.message.id) ? { messages: mergeMessages(c.messages, [e.message]) } : {}));
    case 'delete': {
      const ids = new Set(e.ids);
      // Ohne chatId sind private Chats und einfache Gruppen gemeint. Supergruppen zählen eigene IDs.
      const affected = (c: Chat) => (e.chatId ? c.id === e.chatId : c.live && !c.id.startsWith('tg-100'));
      return chats.map((c) => (affected(c) && c.messages.some((m) => ids.has(m.id)) ? { ...c, messages: c.messages.filter((m) => !ids.has(m.id)) } : c));
    }
    case 'transcript':
      return patch(e.chatId, (c) => ({ messages: c.messages.map((m) => (m.id === e.id ? { ...m, transcript: e.transcript } : m)) }));
    case 'muted':
      return patch(e.chatId, () => ({ muted: e.muted }));
    case 'read':
      return patch(e.chatId, () => ({ unread: e.unread }));
    default:
      return chats;
  }
}

/** Ersetzt den Verlauf durch den vom Server; noch nicht Gesendetes und Neueres bleibt. */
export function applyHistory(chat: Chat, history: Message[]): Message[] {
  const newest = history.at(-1)?.at ?? 0;
  const oldest = history[0]?.at ?? 0;
  const ids = new Set(history.map((m) => m.id));
  // Bereits geladenes Älteres bleibt nur, wenn es lückenlos anschließt
  const connected = chat.messages.some((m) => ids.has(m.id));
  return mergeMessages(history, chat.messages.filter((m) => m.status || m.at > newest || (connected && m.at < oldest)));
}
