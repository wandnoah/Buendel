import type { AiSettings, ChatAi, ChatAiPatch } from '../protocol.ts';
import type { Chat, NetworkId, State, Suggestion } from '../types.ts';

/** Angaben, die App und Server beide ändern können. */
type Shared = Pick<ChatAi, 'consent' | 'context' | 'company'>;
const FIELDS = ['consent', 'context', 'company'] as const;

export const localAi = (state: State, chat: Chat): Shared => ({
  consent: chat.aiConsent,
  context: state.contacts[chat.id]?.context || undefined,
  company: state.contacts[chat.id]?.company || undefined,
});

/**
 * Gleicht mit dem letzten gemeinsamen Stand ab: Was hier seitdem geändert wurde, bleibt
 * und wird später gemeldet, alles andere übernimmt den Stand des Servers.
 */
export function merge<T extends object>(local: T, base: Partial<T>, remote: T): T {
  const out = { ...local };
  for (const key of Object.keys({ ...local, ...remote }) as (keyof T)[]) if (local[key] === base[key]) out[key] = remote[key];
  return out;
}

/** Ein hier verworfener Entwurf bleibt verworfen, auch wenn der Server das noch nicht weiß. */
const keepDiscarded = (local: Suggestion | undefined, remote: Suggestion | undefined) =>
  local && !local.text && local.messageId === remote?.messageId ? local : remote;

/** Übernimmt den KI-Stand des Servers für echte Chats. */
export function applyAi(state: State, chats: Record<string, ChatAi>, full: boolean): State {
  const contacts = { ...state.contacts };
  const suggestions = { ...state.suggestions };
  const synced = { ...state.synced };
  const next = state.chats.map((chat) => {
    const remote = chats[chat.id] ?? (full ? {} : undefined);
    if (!chat.live || !remote) return chat;
    const { consent, ...known } = merge(localAi(state, chat), synced[chat.id] ?? {}, pick(remote));
    synced[chat.id] = pick(remote);
    contacts[chat.id] = { ...contacts[chat.id], ...known };
    const suggestion = consent ? keepDiscarded(suggestions[chat.id], remote.suggestion) : undefined;
    if (suggestion) suggestions[chat.id] = suggestion;
    else delete suggestions[chat.id];
    return chat.aiConsent === consent ? chat : { ...chat, aiConsent: consent };
  });
  return { ...state, chats: next, contacts, suggestions, synced };
}

const pick = (ai: ChatAi): Shared => ({ consent: ai.consent, context: ai.context, company: ai.company });

/** Was der Server noch nicht weiß. */
export function pendingAi(state: State): { chatId: string; patch: ChatAiPatch }[] {
  return state.chats.flatMap((chat) => {
    if (!chat.live) return [];
    const local = localAi(state, chat);
    const base = state.synced[chat.id] ?? {};
    const patch: ChatAiPatch = {};
    for (const key of FIELDS) {
      if (local[key] === base[key]) continue;
      if (key === 'consent') patch.consent = local.consent ?? false;
      else patch[key] = local[key] ?? '';
    }
    return Object.keys(patch).length ? [{ chatId: chat.id, patch }] : [];
  });
}

export const localSettings = ({ settings }: State): AiSettings => ({
  ai: settings.ai.includes('telegram'),
  autoReply: settings.autoReply,
  hidden: settings.hidden.includes('telegram'),
  tone: settings.tone,
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
});

export function applySettings(state: State, remote: AiSettings): State {
  // Ein neues Gerät übernimmt, was schon eingestellt ist, statt es mit Vorgaben zu überschreiben
  const { ai, autoReply, hidden, tone } = state.syncedSettings ? merge(localSettings(state), state.syncedSettings, remote) : remote;
  const withTelegram = (list: NetworkId[], on: boolean): NetworkId[] => [...list.filter((n) => n !== 'telegram'), ...(on ? (['telegram'] as const) : [])];
  return {
    ...state,
    syncedSettings: remote,
    settings: { ...state.settings, autoReply, tone, ai: withTelegram(state.settings.ai, ai), hidden: withTelegram(state.settings.hidden, hidden) },
  };
}

export function settingsPending(state: State): boolean {
  const local = localSettings(state);
  const base = state.syncedSettings;
  return !base || (['ai', 'autoReply', 'hidden', 'tone'] as const).some((k) => local[k] !== base[k]);
}
