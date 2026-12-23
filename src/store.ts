import { useSyncExternalStore } from 'react';
import { applyAi, applySettings, localSettings, pendingAi, settingsPending } from './ai/sync.ts';
import type { Chat, Contact, Media, Message, NetworkId, Shortcut, State, Suggestion, Task } from './types.ts';
import { IN_PREVIEW } from './ai/client.ts';
import type { Connection } from './networks/index.ts';
import { applyRecords, pendingRecords } from './datasync.ts';
import { fileOf, keepFile, moveFile } from './media.ts';
import { summaryOf } from './message.ts';
import type { Found, ServerEvent, TelegramStatus } from './protocol.ts';
import { connect, post, upload, type Link } from './server.ts';
import { applyEvent, applyHistory, KEEP, mergeMessages } from './sync.ts';
import { createDemoConnection } from './networks/demo.ts';
import { newId } from './id.ts';
import { DEMO, initial } from './seed.ts';
import { sentOffer } from './slots.ts';

const KEY = 'buendel.state.v1';

/** Termine und Aufgaben aus den Testdaten. */
const DEMO_ID = /^[at]\d$/;

/** Entfernt die Testchats samt allem, was zu ihnen gehört. */
function withoutDemo(s: State): State {
  const demo = new Set(s.chats.filter((c) => !c.live).map((c) => c.id));
  const keep = <T>(records: Record<string, T>) => Object.fromEntries(Object.entries(records).filter(([id]) => !demo.has(id)));
  return {
    ...s,
    chats: s.chats.filter((c) => c.live),
    appointments: s.appointments.filter((a) => !DEMO_ID.test(a.id)),
    tasks: s.tasks.filter((t) => !DEMO_ID.test(t.id)),
    contacts: keep(s.contacts),
    suggestions: keep(s.suggestions),
  };
}

function resume(saved: State): State {
  if (!saved.settings.ai) {
    // Stand von vor dem Schalter je Messenger: Ob die KI an ist, sagt der Server
    saved.settings.ai = initial().settings.ai;
    if (saved.syncedSettings) saved.syncedSettings.ai = saved.settings.ai.includes('telegram');
  }
  saved.settings = { ...saved.settings, autoReply: saved.settings.autoReply ?? true };
  // Beim Schließen unterbrochene Sendungen lassen sich so erneut anstoßen
  for (const c of saved.chats) {
    // Dateien selbst werden nicht gespeichert, nicht Gesendetes davon ist verloren
    c.messages = c.messages.filter((m) => !(m.status && m.media));
    for (const m of c.messages) if (m.status) m.status = 'failed';
  }
  return saved;
}

function load(): State {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const saved: State = { ...JSON.parse(raw) };
      saved.tasks ??= [];
      saved.contacts ??= {};
      saved.suggestions ??= {};
      saved.synced ??= {};
      if (!DEMO) return resume(withoutDemo(saved));
      const fresh = initial();
      if (saved.demo !== fresh.demo && !saved.chats.some((c) => c.live)) {
        // Neue Testdaten; Aufgaben, Kürzel und eigene Notizen bleiben
        saved.chats = fresh.chats;
        saved.suggestions = fresh.suggestions;
        for (const [id, c] of Object.entries(fresh.contacts)) saved.contacts[id] = { ...saved.contacts[id], ...c };
      }
      saved.demo = fresh.demo;
      for (const [id, s] of Object.entries(fresh.suggestions)) {
        const chat = saved.chats.find((c) => c.id === id);
        if (saved.suggestions[id] || chat?.messages.at(-1)?.id !== s.messageId) continue;
        saved.suggestions[id] = s;
        saved.contacts[id] = { ...fresh.contacts[id], ...saved.contacts[id] };
      }
      return resume(saved);
    }
  } catch {
    /* kein oder unlesbarer Speicher: mit Testdaten starten */
  }
  return initial();
}

let state = load();
let typing: Record<string, boolean> = {};
/** Offener Chat: neue Nachrichten darin gelten sofort als gelesen. */
let openChat: string | null = null;
const listeners = new Set<() => void>();

let saveTimer: ReturnType<typeof setTimeout> | undefined;

function persist() {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  try {
    const chats = state.chats.map((c) => (c.messages.length > KEEP ? { ...c, messages: c.messages.slice(-KEEP) } : c));
    localStorage.setItem(KEY, JSON.stringify({ ...state, chats }));
  } catch {
    /* App bleibt ohne Speicher benutzbar */
  }
}
// iOS beendet Apps im Hintergrund ohne Vorwarnung
addEventListener('pagehide', persist);
document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && persist());

function commit(next: State) {
  state = next;
  // Beim Tippen und Laden ändert sich viel; das Schreiben kann einen Moment warten
  saveTimer ??= setTimeout(persist, 300);
  listeners.forEach((l) => l());
}

export const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export const useStore = () => useSyncExternalStore(subscribe, () => state);
export const useTyping = (chatId: string) => useSyncExternalStore(subscribe, () => !!typing[chatId]);

export const update = (patch: Partial<State>) => commit({ ...state, ...patch });

export const updateChat = (id: string, patch: Partial<Chat> | ((c: Chat) => Partial<Chat>)) =>
  update({
    chats: state.chats.map((c) => (c.id === id ? { ...c, ...(typeof patch === 'function' ? patch(c) : patch) } : c)),
  });

export function markRead(id: string) {
  const chat = state.chats.find((c) => c.id === id);
  if (!chat?.unread) return;
  updateChat(id, { unread: 0 });
  if (chat.live) reportRead(id);
}

const reportRead = (chatId: string) =>
  // Scheitert das, meldet Telegram beim nächsten Verbinden wieder den alten Stand
  void post('/api/telegram/read', { chatId }).catch((e) => console.warn('Lesestatus nicht gemeldet', e));

export function setOpenChat(id: string | null) {
  if (openChat && openChat !== id) {
    exhausted.delete(openChat);
    updateChat(openChat, (c) => (c.messages.length > KEEP ? { messages: c.messages.slice(-KEEP) } : {}));
  }
  openChat = id;
  listeners.forEach((l) => l());
  if (!id) return;
  markRead(id);
  void loadHistory(id);
}

async function loadHistory(id: string) {
  if (!state.chats.find((c) => c.id === id)?.live || server.link !== 'online') return;
  try {
    const { messages } = await post<{ messages: Message[] }>('/api/telegram/history', { chatId: id });
    updateChat(id, (c) => ({ messages: applyHistory(c, messages) }));
  } catch (e) {
    console.warn('Verlauf nicht geladen', e);
  }
}

/** Chats, deren Anfang schon geladen ist. */
const exhausted = new Set<string>();
let loadingOlder = false;

/** Lädt ältere Nachrichten nach. false, wenn es keine mehr gibt oder das Laden scheitert. */
export async function loadOlder(id: string): Promise<boolean> {
  const chat = state.chats.find((c) => c.id === id);
  const first = chat?.messages.find((m) => !m.status);
  if (!chat?.live || !first || loadingOlder || exhausted.has(id) || server.link !== 'online') return false;
  loadingOlder = true;
  try {
    const { messages } = await post<{ messages: Message[] }>('/api/telegram/history', { chatId: id, before: Number(first.id) });
    if (!messages.length) exhausted.add(id);
    else updateChat(id, (c) => ({ messages: mergeMessages(messages, c.messages) }));
    return messages.length > 0;
  } catch (e) {
    console.warn('Ältere Nachrichten nicht geladen', e);
    return false;
  } finally {
    loadingOlder = false;
  }
}

/** Nachricht, zu der der nächste geöffnete Chat springen soll. */
let target: { chatId: string; id: string } | null = null;
export const jumpTo = (chatId: string, id: string) => void (target = { chatId, id });
export function takeTarget(chatId: string) {
  const id = target?.chatId === chatId ? target.id : null;
  if (id) target = null;
  return id;
}

export const searchTelegram = (query: string) => post<Found>('/api/telegram/search', { query });
/** Nimmt einen gefundenen Chat in die Liste auf. Er kommt über den Ereignisstrom an. */
export async function openFound(chatId: string) {
  await post('/api/telegram/open', { chatId });
  for (let i = 0; i < 40 && !state.chats.some((c) => c.id === chatId); i++) await new Promise((r) => setTimeout(r, 50));
}

const newMessage = (m: Omit<Message, 'id' | 'at'>): Message => ({ ...m, id: newId(), at: Date.now() });

const demo: Connection | null = DEMO ? createDemoConnection() : null;
demo?.subscribe((e) => {
  if (e.type === 'typing') {
    typing = { ...typing, [e.chatId]: e.on };
    listeners.forEach((l) => l());
    return;
  }
  updateChat(e.chatId, (c) => ({
    messages: [...c.messages, newMessage({ mine: false, text: e.text, author: e.author })],
    unread: openChat === c.id && document.visibilityState === 'visible' ? 0 : c.unread + 1,
    archived: false,
    snoozedUntil: undefined,
  }));
});

let server: { link: Link; telegram: TelegramStatus; transcribe: boolean } = { link: IN_PREVIEW ? 'none' : 'connecting', telegram: 'unconfigured', transcribe: false };
export const useServer = () => useSyncExternalStore(subscribe, () => server);

/** Was der Server gerade für echte Chats tut, nach Chat-ID. */
let drafting: Record<string, 'running' | 'failed' | undefined> = {};
export const draftingOnServer = (chatId: string) => drafting[chatId];

/** Momentaufnahme für Abläufe außerhalb von React. */
export const getSnapshot = () => ({
  state,
  openChat,
  typing,
});

function setServer(patch: Partial<typeof server>) {
  server = { ...server, ...patch };
  listeners.forEach((l) => l());
}

let aiReady = false;
let dataReady = false;
let syncTimer: ReturnType<typeof setTimeout> | undefined;

/** Meldet dem Server Zustimmungen, Korrekturen und Einstellungen. Was scheitert, folgt beim nächsten Verbinden. */
async function syncServer() {
  clearTimeout(syncTimer);
  syncTimer = undefined;
  if (!aiReady || !state.chats.some((c) => c.live)) return;
  const jobs = pendingAi(state).map(({ chatId, patch }) => post('/api/ai/chat', { chatId, ...patch }));
  if (settingsPending(state)) jobs.push(post('/api/ai/settings', localSettings(state)));
  const changes = dataReady ? pendingRecords(state) : {};
  if (Object.keys(changes).length) jobs.push(post('/api/data', { changes }));
  for (const r of await Promise.allSettled(jobs)) if (r.status === 'rejected') console.warn('Änderungen nicht gemeldet', r.reason);
}

if (!IN_PREVIEW) {
  subscribe(() => {
    // Beim Tippen in Notizen nicht jeden Buchstaben schicken
    if (aiReady) syncTimer ??= setTimeout(syncServer, 800);
  });
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && void syncServer());
}

/** Bestätigt die Zustimmung. Sie muss auf dem Server ankommen, bevor er etwas an die KI gibt. */
export async function allowAi(chatId: string) {
  await post('/api/ai/chat', { chatId, consent: true });
  updateChat(chatId, { aiConsent: true });
}

/** Schaltet die KI für einen Messenger ein. Auch das muss zuerst auf dem Server ankommen. */
export async function enableAi(network: NetworkId) {
  if (network === 'telegram' && state.chats.some((c) => c.live)) await post('/api/ai/settings', { ...localSettings(state), ai: true });
  update({ settings: { ...state.settings, ai: [...new Set([...state.settings.ai, network])] } });
}

function onServerEvent(e: ServerEvent) {
  if (e.type === 'ping') return;
  if (e.type === 'typing') {
    typing = { ...typing, [e.chatId]: e.on };
    listeners.forEach((l) => l());
    return;
  }
  if (e.type === 'status') {
    setServer({ telegram: e.status });
    // Abgemeldet: echte Chats vom Gerät entfernen
    if ((e.status === 'signedOut' || e.status === 'unconfigured') && state.chats.some((c) => c.live)) {
      const fresh = initial();
      update({ chats: fresh.chats, contacts: { ...state.contacts, ...fresh.contacts }, suggestions: {}, synced: {} });
    }
    return;
  }
  if (e.type === 'ai') {
    const status = Object.fromEntries(Object.entries(e.chats).map(([id, c]) => [id, c.status]));
    drafting = e.full ? status : { ...drafting, ...status };
    aiReady ||= e.full;
    if (e.full) setServer({ transcribe: !!e.transcribe });
    const next = e.settings ? applySettings(state, e.settings) : state;
    commit(applyAi(e.full && e.settings === null ? { ...next, syncedSettings: undefined } : next, e.chats, e.full));
    // Auf Reisen einmal je Verbindung, sonst überschrieben sich zwei Geräte ständig
    if (e.full && e.settings && e.settings.timeZone !== localSettings(state).timeZone) void post('/api/ai/settings', localSettings(state)).catch(() => {});
    return;
  }
  if (e.type === 'data') {
    dataReady ||= e.full;
    commit(applyRecords(state, e.records, e.full));
    return;
  }
  if (e.type === 'message' && e.randomId) moveFile(`out-${e.randomId}`, e.message.id);
  const visibleChat = document.visibilityState === 'visible' ? openChat : null;
  const base = e.type === 'chats' ? withoutDemo(state) : state;
  const next: Partial<State> = { ...base, chats: applyEvent(base.chats, e, visibleChat) };
  update(next);
  if (!visibleChat) return;
  if (e.type === 'chats') setOpenChat(visibleChat);
  if (e.type === 'message' && e.chatId === visibleChat && !e.message.mine) reportRead(visibleChat);
}

const link = IN_PREVIEW
  ? null
  : connect(onServerEvent, (l) => {
      // Erst nach dem Stand des Servers ist klar, was er noch nicht weiß
      if (l !== 'online') aiReady = dataReady = false;
      setServer({ link: l });
    });
export const reconnect = () => link?.reconnect();

/** Bis zu 18 Ziffern: Telegram erkennt daran einen wiederholten Versuch. */
const randomId = () => String(Math.floor(Math.random() * 9e8) + 1e8) + String(Math.floor(Math.random() * 9e8) + 1e8);

async function deliver(chatId: string, m: Message) {
  const common = { chatId, randomId: m.id.slice('out-'.length), replyTo: m.replyTo && Number(m.replyTo.id) };
  try {
    const { message } = m.media
      ? await upload<{ message: Message | null }>(
          { ...common, kind: m.media.kind, name: m.media.name ?? 'datei', mime: m.media.mime?.split(';')[0] || 'application/octet-stream', caption: m.text, duration: m.media.duration },
          fileOf(m.id)!,
        )
      : await post<{ message: Message | null }>('/api/telegram/send', { ...common, text: m.text });
    if (message) moveFile(m.id, message.id);
    updateChat(chatId, (c) => {
      // Der Ereignisstrom kann schneller gewesen sein
      if (!message && !c.messages.some((x) => x.id === m.id)) return {};
      return { messages: mergeMessages(c.messages.filter((x) => x.id !== m.id), [message ?? { ...m, status: undefined }]) };
    });
  } catch (e) {
    console.warn('Nicht gesendet', e);
    setStatus(chatId, m.id, 'failed');
  }
}

const setStatus = (chatId: string, id: string, status: Message['status']) =>
  updateChat(chatId, (c) => ({ messages: c.messages.map((x) => (x.id === id ? { ...x, status } : x)) }));

export function retry(chatId: string, m: Message) {
  setStatus(chatId, m.id, 'sending');
  void deliver(chatId, m);
}

/** Zitat für die Anzeige, solange der Server die Antwort noch nicht bestätigt hat. */
const quote = (chat: Chat): Message['replyTo'] => {
  const m = chat.replyTo && chat.messages.find((x) => x.id === chat.replyTo);
  return m ? { id: m.id, text: summaryOf(m).slice(0, 200) } : undefined;
};

export function send(chatId: string, text: string, attachment?: { media: Media; file: Blob }) {
  const chat = state.chats.find((c) => c.id === chatId);
  if (!chat) return;
  const base = { mine: true, text, media: attachment?.media, replyTo: quote(chat) };
  const message: Message = chat.live ? { ...base, id: `out-${randomId()}`, at: Date.now(), status: 'sending' } : newMessage(base);
  if (attachment) keepFile(message.id, attachment.file);
  updateChat(chatId, (c) => ({
    offer: sentOffer(c.offerDraft, text) ?? c.offer,
    offerDraft: undefined,
    messages: [...c.messages, message],
    draft: '',
    replyTo: undefined,
    archived: false,
    snoozedUntil: undefined,
  }));
  if (chat.live) void deliver(chatId, message);
  else void demo?.send(chatId, text);
}

const patchMessage = (chatId: string, id: string, fn: (m: Message) => Partial<Message>) =>
  updateChat(chatId, (c) => ({ messages: c.messages.map((m) => (m.id === id ? { ...m, ...fn(m) } : m)) }));

/** Für Handgriffe an einzelnen Nachrichten: sofort zeigen, bei einem Fehler zurücknehmen und melden. */
async function act(chatId: string, path: string, body: object, undo: () => void) {
  if (!state.chats.find((c) => c.id === chatId)?.live) return;
  try {
    await post(path, { chatId, ...body });
  } catch (e) {
    undo();
    showNotice(e instanceof Error ? e.message : 'Das hat nicht geklappt.');
  }
}

export function editMessage(chatId: string, m: Message, text: string) {
  updateChat(chatId, { editing: undefined, draft: '' });
  if (text === m.text) return;
  patchMessage(chatId, m.id, () => ({ text, edited: true }));
  void act(chatId, '/api/telegram/edit', { messageId: Number(m.id), text }, () => patchMessage(chatId, m.id, () => ({ text: m.text, edited: m.edited })));
}

export function deleteMessage(chatId: string, m: Message, forAll: boolean) {
  updateChat(chatId, (c) => ({ messages: c.messages.filter((x) => x.id !== m.id) }));
  if (m.status) return;
  void act(chatId, '/api/telegram/delete', { messageId: Number(m.id), forAll }, () => updateChat(chatId, (c) => ({ messages: mergeMessages(c.messages, [m]) })));
}

/** Wie in Telegram eine eigene Reaktion je Nachricht; dieselbe noch einmal nimmt sie zurück. */
export function react(chatId: string, m: Message, emoji: string) {
  const mine = m.reactions?.find((r) => r.mine)?.emoji;
  const next = mine === emoji ? null : emoji;
  const counts = new Map(m.reactions?.map((r) => [r.emoji, r.count - Number(r.mine)]));
  if (next) counts.set(next, (counts.get(next) ?? 0) + 1);
  const reactions = [...counts].filter(([, count]) => count > 0).map(([e, count]) => ({ emoji: e, count, mine: e === next }));
  patchMessage(chatId, m.id, () => ({ reactions: reactions.length ? reactions : undefined }));
  void act(chatId, '/api/telegram/react', { messageId: Number(m.id), emoji: next }, () => patchMessage(chatId, m.id, () => ({ reactions: m.reactions })));
}

export function setMuted(chatId: string, muted: boolean) {
  updateChat(chatId, { muted });
  void act(chatId, '/api/telegram/mute', { muted }, () => updateChat(chatId, { muted: !muted }));
}

/** Mehr passen unten nicht nebeneinander. */
const MAX_PINS = 4;

export function togglePin(chat: Chat) {
  const pinned = state.chats.filter((c) => c.pinned && !c.archived && !c.snoozedUntil).length;
  if (!chat.pinned && pinned >= MAX_PINS) return showNotice(`Es passen ${MAX_PINS} Favoriten nach unten. Nimm zuerst einen heraus.`);
  updateChat(chat.id, { pinned: !chat.pinned });
}

/** Das Archiv ist nur über die Suche zu sehen; wer aus Versehen dorthin wischt, soll den Chat wiederfinden. */
export function setArchived(chat: Chat, archived: boolean) {
  updateChat(chat.id, { archived, snoozedUntil: undefined });
  if (archived) showNotice(`${chat.name} ist archiviert. Du findest den Chat in der Suche unter „Archiv“.`);
}

export const transcribe = (chatId: string, m: Message) => {
  patchMessage(chatId, m.id, () => ({ transcript: { status: 'running' } }));
  void act(chatId, '/api/telegram/transcribe', { messageId: Number(m.id) }, () => patchMessage(chatId, m.id, () => ({ transcript: { status: 'failed' } })));
};

/** Kurze Meldung am unteren Rand, verschwindet von selbst. */
let notice: string | null = null;
let noticeTimer: ReturnType<typeof setTimeout> | undefined;
export const useNotice = () => useSyncExternalStore(subscribe, () => notice);
export function showNotice(text: string) {
  notice = text;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => {
    notice = null;
    listeners.forEach((l) => l());
  }, 5000);
  listeners.forEach((l) => l());
}

export function confirmSlot(chat: Chat, start: number) {
  if (!chat.offer) return;
  const { title, minutes } = chat.offer;
  update({
    appointments: [...state.appointments, { id: newId(), title, start, minutes, chatId: chat.id }],
    chats: state.chats.map((c) => (c.id === chat.id ? { ...c, offer: undefined } : c)),
  });
}

export const newTask = (chatId: string, text = '', due?: number, messageId?: string): Task => ({
  id: newId(),
  text,
  due,
  done: false,
  createdAt: Date.now(),
  chatId,
  messageId,
});

export const saveTask = (t: Task) =>
  update({ tasks: state.tasks.some((x) => x.id === t.id) ? state.tasks.map((x) => (x.id === t.id ? t : x)) : [...state.tasks, t] });

export const removeTask = (id: string) => update({ tasks: state.tasks.filter((t) => t.id !== id) });

export const updateContact = (chatId: string, patch: (c: Contact) => Partial<Contact>) => {
  const old = state.contacts[chatId] ?? {};
  update({ contacts: { ...state.contacts, [chatId]: { ...old, ...patch(old) } } });
};

/** Verwirft den Entwurf zu einer Nachricht. */
export function discardSuggestion(chatId: string, messageId: string) {
  saveSuggestion(chatId, { messageId, text: '' });
  if (!state.chats.find((c) => c.id === chatId)?.live) return;
  void post('/api/ai/chat', { chatId, discard: messageId }).catch((e) => console.warn('Verwerfen nicht gemeldet', e));
}

export const saveSuggestion = (chatId: string, s: Suggestion) => update({ suggestions: { ...state.suggestions, [chatId]: s } });

/** Nimmt die Zustimmung zurück und löscht, was die KI aus dem Chat abgeleitet hat. */
export function revokeAi(chatId: string) {
  const { [chatId]: _, ...suggestions } = state.suggestions;
  update({ suggestions });
  updateContact(chatId, () => ({ context: undefined }));
  updateChat(chatId, (c) => ({ aiConsent: false, messages: c.messages.map((m) => (m.transcript ? { ...m, transcript: undefined } : m)) }));
  void syncServer();
}

export const removeAppointment = (id: string) =>
  update({ appointments: state.appointments.filter((a) => a.id !== id) });

export const saveShortcut = (s: Shortcut) =>
  update({
    shortcuts: state.shortcuts.some((x) => x.id === s.id)
      ? state.shortcuts.map((x) => (x.id === s.id ? s : x))
      : [...state.shortcuts, s],
  });

export const removeShortcut = (id: string) =>
  update({ shortcuts: state.shortcuts.filter((s) => s.id !== id) });

/** Setzt Kürzel, Termine und Einstellungen zurück; echte Chats bleiben. */
export const resetDemo = () => {
  const fresh = initial();
  const live = state.chats.some((c) => c.live);
  commit(live || !DEMO ? { ...state, shortcuts: fresh.shortcuts, settings: fresh.settings, appointments: [] } : fresh);
};

/** Weckt zurückgestellte Chats, deren Zeit gekommen ist. */
export function wakeSnoozed(now = Date.now()) {
  if (!state.chats.some((c) => c.snoozedUntil && c.snoozedUntil <= now)) return;
  update({
    chats: state.chats.map((c) =>
      c.snoozedUntil && c.snoozedUntil <= now ? { ...c, snoozedUntil: undefined, unread: Math.max(1, c.unread) } : c,
    ),
  });
}
