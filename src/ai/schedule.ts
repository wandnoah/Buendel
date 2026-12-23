import type { Chat, State } from '../types.ts';
import { aiBarrier } from './consent.ts';

/** So lange warten wir auf weitere Nachrichten, damit ein Schwung nur einen Entwurf kostet. */
export const QUIET_MS = 4000;

export interface Situation {
  openChat: string | null;
  /** Nur seitdem eingetroffene Nachrichten werden ungeöffnet vorbereitet. */
  since: number;
  typing: Record<string, boolean>;
  /** Chat-ID zu Nachricht, für die es schon einmal nicht geklappt hat. */
  failed: ReadonlyMap<string, string>;
  now: number;
}

/** ID der Nachricht, die einen Entwurf braucht, sonst null. */
export function wantsDraft(chat: Chat | undefined, state: State): string | null {
  const last = chat?.messages.at(-1);
  if (!chat || !last || last.mine || !state.settings.autoReply) return null;
  if (state.settings.hidden.includes(chat.network) || aiBarrier(chat, state.settings)) return null;
  return state.suggestions[chat.id]?.messageId === last.id ? null : last.id;
}

/**
 * Wählt den nächsten Testchat für einen Entwurf. Der offene Chat geht vor, dann der neueste.
 * Für echte Chats erledigt das der Server, siehe `server/assistant.ts`.
 */
export function nextDraft(state: State, s: Situation): { chatId: string; messageId: string; wait: number } | null {
  const jobs = state.chats.flatMap((chat) => {
    const messageId = chat.live ? null : wantsDraft(chat, state);
    if (!messageId || s.failed.get(chat.id) === messageId) return [];
    const { at } = chat.messages.at(-1)!;
    const isOpen = chat.id === s.openChat;
    if (!isOpen && at < s.since) return [];
    const quiet = Math.min(QUIET_MS, Math.max(0, at + QUIET_MS - s.now));
    return [{ chatId: chat.id, messageId, wait: s.typing[chat.id] ? QUIET_MS : quiet, isOpen, at }];
  });
  jobs.sort((a, b) => Number(a.wait > 0) - Number(b.wait > 0) || Number(b.isOpen) - Number(a.isOpen) || a.wait - b.wait || b.at - a.at);
  const [job] = jobs;
  return job ? { chatId: job.chatId, messageId: job.messageId, wait: job.wait } : null;
}
