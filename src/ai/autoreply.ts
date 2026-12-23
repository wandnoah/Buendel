import { useSyncExternalStore } from 'react';
import { post } from '../server.ts';
import { draftingOnServer, getSnapshot, saveSuggestion, subscribe, updateContact } from '../store.ts';
import { AiError, draftReply, IN_PREVIEW } from './client.ts';
import { nextDraft, wantsDraft } from './schedule.ts';

/**
 * Bereitet Antworten in den Testchats vor, immer eine nach der anderen. Für echte Chats
 * macht das der Server, auch bei geschlossener App; hier bittet die App ihn nur um Fehlendes.
 * Gesendet wird nichts: Das geschieht nur, wenn jemand den Entwurf im Chat freigibt.
 */
const startedAt = Date.now();
let running: { chatId: string; messageId: string; controller: AbortController } | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let pausedUntil = 0;
const failed = new Map<string, string>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

function check() {
  clearTimeout(timer);
  const { state, openChat, typing } = getSnapshot();
  askServer();
  if (running) {
    // Beantwortet, gesperrt oder von einer neueren Nachricht überholt: nicht weiter bezahlen
    const chat = state.chats.find((c) => c.id === running!.chatId);
    if (wantsDraft(chat, state) !== running.messageId) running.controller.abort();
    return;
  }
  const now = Date.now();
  if (document.visibilityState !== 'visible') return;
  if (now < pausedUntil) {
    if (pausedUntil !== Infinity) timer = setTimeout(check, pausedUntil - now);
    return;
  }
  const job = nextDraft(state, { openChat, since: startedAt, typing, failed, now });
  if (!job) return;
  if (job.wait > 0) timer = setTimeout(check, job.wait);
  else void run(job.chatId, job.messageId);
}

/** Zuletzt beim Server angefragte Nachricht je Chat, damit eine Anfrage reicht. */
const asked = new Map<string, string>();

/** Ältere Chats bereitet der Server erst vor, wenn jemand sie öffnet. */
function askServer(again = false) {
  const { state, openChat } = getSnapshot();
  const chat = state.chats.find((c) => c.id === openChat);
  const messageId = chat?.live ? wantsDraft(chat, state) : null;
  if (!chat || !messageId || (asked.get(chat.id) === messageId && !again)) return;
  asked.set(chat.id, messageId);
  post('/api/ai/prepare', { chatId: chat.id }).catch((e) => console.warn('Entwurf nicht angefragt', e));
}

async function run(chatId: string, messageId: string) {
  const own = { chatId, messageId, controller: new AbortController() };
  running = own;
  notify();
  try {
    const { state } = getSnapshot();
    const chat = state.chats.find((c) => c.id === chatId);
    if (!chat) return;
    const before = state.contacts[chatId]?.context;
    const { reply, context, sources } = await draftReply(
      chat,
      { tone: state.settings.tone, context: before, company: state.contacts[chatId]?.company },
      own.controller.signal,
    );
    if (own.controller.signal.aborted) return;
    // Hat jemand den Kontext inzwischen selbst geändert, gilt diese Fassung
    updateContact(chatId, (c) => (c.context === before ? { context } : {}));
    saveSuggestion(chatId, { messageId: own.messageId, text: reply, sources });
  } catch (e) {
    if (own.controller.signal.aborted) return;
    failed.set(chatId, own.messageId);
    if (e instanceof AiError && e.unavailable) pausedUntil = IN_PREVIEW ? Infinity : Date.now() + 600_000;
    else if (e instanceof AiError && e.limited) pausedUntil = Date.now() + 300_000;
  } finally {
    running = null;
    notify();
    check();
  }
}

export function startAutoReply() {
  document.addEventListener('visibilitychange', check);
  const stop = subscribe(check);
  check();
  return () => {
    stop();
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', check);
  };
}

export function retryDraft(chatId: string) {
  if (getSnapshot().state.chats.find((c) => c.id === chatId)?.live) return askServer(true);
  failed.delete(chatId);
  pausedUntil = 0;
  notify();
  check();
}

export const useDrafting = (chatId: string, messageId: string | undefined): 'running' | 'failed' | 'idle' =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      const stop = subscribe(l);
      return () => {
        listeners.delete(l);
        stop();
      };
    },
    () => draftingOnServer(chatId) ?? (running?.chatId === chatId ? 'running' : messageId !== undefined && failed.get(chatId) === messageId ? 'failed' : 'idle'),
  );
