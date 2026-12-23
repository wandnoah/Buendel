import { buildRequest, readDraft } from '../src/ai/prompts.ts';
import { QUIET_MS } from '../src/ai/schedule.ts';
import { aiBlocked } from '../src/networks/ai-rules.ts';
import type { AiSettings, ChatAi, ChatAiPatch, RemoteChat, ServerEvent } from '../src/protocol.ts';
import type { Ask } from './ai.ts';
import { JsonFile } from './files.ts';
import type { TelegramBridge } from './telegram.ts';
import type { Transcriber } from './transcriber.ts';

/** In Gruppen antworten oft andere; erst nach einer Pause lohnt sich ein Entwurf. */
const GROUP_QUIET_MS = 60_000;
/** Was länger liegt, wird erst beim Öffnen vorbereitet. */
const RECENT_MS = 3 * 24 * 3_600_000;
/** So viele der letzten Nachrichten werden nachträglich mitgeschrieben. */
const RECENT_SPOKEN = 20;
const RETRY_MS = [60_000, 600_000];

interface Saved {
  settings: AiSettings | null;
  chats: Record<string, ChatAi>;
  /** Entwürfe am laufenden Tag, als Schutz vor unbemerkten Kosten. */
  day: string;
  count: number;
}

interface Options {
  telegram: TelegramBridge;
  ask: Ask;
  transcriber: Transcriber;
  file: string;
  perDay?: number;
}

/**
 * Bereitet Antworten vor, sobald Nachrichten eintreffen, auch bei geschlossener App.
 * Ohne eingeschaltete KI und Zustimmung für den Chat verlässt nichts den Server, und gesendet wird hier nie.
 */
export class Assistant {
  readonly #telegram: TelegramBridge;
  readonly #ask: Ask;
  readonly #transcriber: Transcriber;
  readonly #store: JsonFile<Saved>;
  readonly #perDay: number;
  readonly #listeners = new Set<(e: ServerEvent) => void>();
  readonly #timers = new Map<string, NodeJS.Timeout>();
  readonly #attempts = new Map<string, { messageId: string; count: number }>();
  readonly #queue: string[] = [];
  readonly #status = new Map<string, 'running' | 'failed'>();
  #running: { chatId: string; controller: AbortController } | null = null;

  constructor({ telegram, ask, transcriber, file, perDay = 200 }: Options) {
    this.#telegram = telegram;
    this.#ask = ask;
    this.#transcriber = transcriber;
    this.#store = new JsonFile<Saved>(file, { settings: null, chats: {}, day: '', count: 0 });
    this.#perDay = perDay;
    // Vor dem Schalter je Messenger war die KI für Telegram an. Wer sie schon nutzt, behält sie.
    const { settings } = this.#saved;
    if (settings && settings.ai === undefined) {
      settings.ai = true;
      this.#save();
    }
    telegram.observe((e) => this.#onTelegram(e));
  }

  subscribe(listener: (e: ServerEvent) => void) {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  /** Vollständiger Stand für eine App, die sich gerade verbindet. */
  snapshot(): ServerEvent {
    const ids = new Set([...Object.keys(this.#saved.chats), ...this.#status.keys()]);
    return { type: 'ai', full: true, transcribe: this.#transcriber.available, settings: this.#saved.settings, chats: Object.fromEntries([...ids].map((id) => [id, this.#view(id)])) };
  }

  /** Beides muss gelten: KI für den Messenger eingeschaltet, und im Chat haben alle zugestimmt. */
  allows = (chatId: string) => this.#saved.settings?.ai === true && !aiBlocked('telegram') && this.#saved.chats[chatId]?.consent === true;

  /** Eine noch nicht neu geladene App kennt `ai` nicht; dann bleibt es, wie es ist. */
  configure({ ai = this.#saved.settings?.ai ?? false, ...rest }: Omit<AiSettings, 'ai'> & { ai?: boolean }) {
    const settings: AiSettings = { ai, ...rest };
    this.#saved.settings = settings;
    this.#save();
    this.#emit({ type: 'ai', full: false, settings, chats: {} });
    if (this.#enabled) this.#sweep();
    else this.#stopAll();
    if (!ai) this.#transcriber.stop();
  }

  patch(chatId: string, { discard, ...patch }: ChatAiPatch) {
    const chat: ChatAi = { ...this.#saved.chats[chatId] };
    if (patch.consent !== undefined) chat.consent = patch.consent;
    if (patch.context !== undefined) chat.context = patch.context || undefined;
    if (patch.company !== undefined) chat.company = patch.company || undefined;
    if (discard !== undefined && chat.suggestion?.messageId === discard) chat.suggestion = { messageId: discard, text: '' };
    if (patch.consent === false) {
      this.#stop(chatId);
      this.#status.delete(chatId);
      this.#transcriber.forget(chatId);
      delete chat.context;
      delete chat.suggestion;
    }
    this.#saved.chats[chatId] = chat;
    this.#save();
    this.#publish(chatId);
    if (patch.consent) this.prepare(chatId);
  }

  /** Jemand hat den Chat geöffnet oder will es noch einmal versuchen. */
  prepare(chatId: string) {
    const chat = this.#telegram.chat(chatId);
    if (chat && this.allows(chatId)) void this.#transcribe(chatId);
    if (!chat || !this.#wants(chat) || this.#isBusy(chatId)) return;
    this.#attempts.delete(chatId);
    this.#schedule(chatId, this.#quiet(chat, QUIET_MS));
  }

  /** Nach dem Sperren eines Ordners darf nichts daraus in Entwürfen übrig sein. */
  discardAll() {
    const running = this.#running?.chatId;
    this.#running?.controller.abort();
    for (const chat of Object.values(this.#saved.chats)) if (chat.suggestion?.text) delete chat.suggestion;
    this.#save();
    this.#emit(this.snapshot());
    this.#sweep();
    if (running) this.prepare(running);
  }

  /** Wartet, bis alles auf der Platte ist. */
  flush = () => this.#store.flush();

  get #saved() {
    return this.#store.value;
  }

  get #enabled() {
    const s = this.#saved.settings;
    return !!s?.ai && s.autoReply && !s.hidden;
  }

  #view(chatId: string): ChatAi {
    return { ...this.#saved.chats[chatId], status: this.#status.get(chatId) };
  }

  #emit(e: ServerEvent) {
    for (const l of this.#listeners) l(e);
  }

  #publish(chatId: string) {
    this.#emit({ type: 'ai', full: false, chats: { [chatId]: this.#view(chatId) } });
  }

  #setStatus(chatId: string, status?: 'running' | 'failed') {
    if (status) this.#status.set(chatId, status);
    else this.#status.delete(chatId);
    this.#publish(chatId);
  }

  #onTelegram(e: ServerEvent) {
    if (e.type === 'status') {
      if (e.status === 'ready') void this.#catchUp();
      // Ein anderes Konto darf weder Zustimmungen noch Entwürfe erben
      if (e.status === 'signedOut') {
        this.#stopAll();
        this.#status.clear();
        this.#attempts.clear();
        this.#saved.chats = {};
        this.#save();
        this.#emit(this.snapshot());
      }
      return;
    }
    if (e.type === 'typing' && e.on && this.#timers.has(e.chatId)) return this.#schedule(e.chatId, QUIET_MS * 2);
    if (e.type !== 'message' && e.type !== 'chat') return;
    const chat = this.#telegram.chat(e.type === 'chat' ? e.chat.id : e.chatId);
    if (!chat) return;
    // Beantwortet oder überholt: nicht weiter bezahlen
    this.#stop(chat.id);
    this.#attempts.delete(chat.id);
    if (this.#status.has(chat.id)) this.#setStatus(chat.id);
    // Mitgeschrieben wird sofort, auch ohne automatische Antworten
    if (chat.last && this.allows(chat.id)) void this.#transcriber.complete(chat.id, [chat.last]);
    if (this.#wants(chat)) this.#schedule(chat.id, this.#quiet(chat));
  }

  /** Holt Mitschriften der jüngsten Sprachnachrichten nach. */
  async #transcribe(chatId: string) {
    try {
      await this.#transcriber.complete(chatId, (await this.#telegram.history(chatId)).slice(-RECENT_SPOKEN));
    } catch (e) {
      console.error('Mitschriften nicht nachgeholt:', e instanceof Error ? e.message : e);
    }
  }

  async #catchUp() {
    try {
      await this.#telegram.chats();
      this.#sweep();
    } catch (e) {
      console.error('Entwürfe nicht nachgeholt:', e instanceof Error ? e.message : e);
    }
  }

  #sweep() {
    for (const chatId of Object.keys(this.#saved.chats)) {
      const chat = this.#telegram.chat(chatId);
      if (!chat?.last || chat.last.at < Date.now() - RECENT_MS || this.#timers.has(chatId)) continue;
      if (!this.#isBusy(chatId) && this.#wants(chat)) this.#schedule(chatId, this.#quiet(chat));
    }
  }

  #isBusy = (chatId: string) =>
    this.#queue.includes(chatId) || (this.#running?.chatId === chatId && !this.#running.controller.signal.aborted);

  #wants(chat: RemoteChat): boolean {
    const { last } = chat;
    return this.#enabled && this.allows(chat.id) && !!last && !last.mine && this.#saved.chats[chat.id].suggestion?.messageId !== last.id;
  }

  /** Wartet ab, ob noch mehr kommt, damit ein Schwung nur einen Entwurf kostet. */
  #quiet(chat: RemoteChat, pause = chat.group ? GROUP_QUIET_MS : QUIET_MS) {
    return Math.min(pause, Math.max(0, chat.last!.at + pause - Date.now()));
  }

  #schedule(chatId: string, wait: number) {
    clearTimeout(this.#timers.get(chatId));
    const timer = setTimeout(() => {
      this.#timers.delete(chatId);
      this.#queue.push(chatId);
      void this.#work();
    }, wait);
    timer.unref();
    this.#timers.set(chatId, timer);
  }

  #stop(chatId: string) {
    clearTimeout(this.#timers.get(chatId));
    this.#timers.delete(chatId);
    const queued = this.#queue.indexOf(chatId);
    if (queued >= 0) this.#queue.splice(queued, 1);
    if (this.#running?.chatId === chatId) this.#running.controller.abort();
  }

  #stopAll() {
    for (const id of [...this.#timers.keys(), ...this.#queue]) this.#stop(id);
    this.#running?.controller.abort();
  }

  async #work() {
    if (this.#running) return;
    for (let chatId = this.#queue.shift(); chatId; chatId = this.#queue.shift()) {
      const controller = new AbortController();
      this.#running = { chatId, controller };
      try {
        await this.#draft(chatId, controller.signal);
        if (this.#status.has(chatId)) this.#setStatus(chatId);
      } catch (e) {
        if (controller.signal.aborted) {
          if (this.#status.has(chatId)) this.#setStatus(chatId);
        } else this.#failed(chatId, e);
      } finally {
        this.#running = null;
      }
    }
  }

  async #draft(chatId: string, signal: AbortSignal) {
    const chat = this.#telegram.chat(chatId);
    if (!chat || !this.#wants(chat)) return;
    if (!this.#countUp()) throw new Error(`Tagesgrenze von ${this.#perDay} Entwürfen erreicht`);
    this.#setStatus(chatId, 'running');
    const history = await this.#telegram.history(chatId);
    const last = history.at(-1);
    if (signal.aborted || !last || last.mine || this.#saved.chats[chatId]?.suggestion?.messageId === last.id) return;
    const messages = [...history.slice(0, -RECENT_SPOKEN), ...(await this.#transcriber.complete(chatId, history.slice(-RECENT_SPOKEN)))];
    if (signal.aborted) return;
    const { context, company } = this.#saved.chats[chatId];
    const { tone, timeZone } = this.#saved.settings!;
    const request = buildRequest('draft', { id: chatId, name: chat.name, messages }, { tone, context, company, timeZone });
    const draft = readDraft(await this.#ask(request, signal));
    // Die Zustimmung kann inzwischen zurückgenommen sein
    if (signal.aborted || !this.allows(chatId)) return;
    const saved = this.#saved.chats[chatId];
    // Hat jemand den Kontext inzwischen selbst geändert, gilt diese Fassung
    if (saved.context === context) saved.context = draft.context || undefined;
    saved.suggestion = { messageId: last.id, text: draft.reply, sources: draft.sources };
    this.#attempts.delete(chatId);
    this.#save();
  }

  #failed(chatId: string, e: unknown) {
    console.error('Entwurf nicht erstellt:', e instanceof Error ? e.message : e);
    this.#setStatus(chatId, 'failed');
    const messageId = this.#telegram.chat(chatId)?.last?.id ?? '';
    const before = this.#attempts.get(chatId);
    const count = before?.messageId === messageId ? before.count + 1 : 1;
    this.#attempts.set(chatId, { messageId, count });
    const wait = RETRY_MS[count - 1];
    if (wait !== undefined) this.#schedule(chatId, wait);
  }

  #countUp() {
    const day = new Date().toISOString().slice(0, 10);
    if (this.#saved.day !== day) Object.assign(this.#saved, { day, count: 0 });
    if (this.#saved.count >= this.#perDay) return false;
    this.#saved.count++;
    this.#save();
    return true;
  }

  #save() {
    this.#store.save();
  }
}
