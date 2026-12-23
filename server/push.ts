import { generateVAPIDKeys, sendNotification } from 'web-push';
import { summaryOf } from '../src/message.ts';
import type { ServerEvent } from '../src/protocol.ts';
import { JsonFile } from './files.ts';
import type { TelegramBridge } from './telegram.ts';

export interface Subscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  /** Steht der Text der Nachricht in der Mitteilung? */
  preview: boolean;
}

interface Saved {
  keys: { publicKey: string; privateKey: string } | null;
  subscriptions: Subscription[];
}

export type SendPush = (s: Subscription, payload: string, keys: { publicKey: string; privateKey: string }) => Promise<unknown>;

const viaWebPush = (subject: string): SendPush => (s, payload, keys) =>
  sendNotification(s, payload, { vapidDetails: { subject, ...keys }, TTL: 24 * 3600, urgency: 'high' });

/** Mitteilungen aufs iPhone, solange die App nirgends offen ist. */
export class Push {
  readonly #telegram: TelegramBridge;
  readonly #store: JsonFile<Saved>;
  readonly #send: SendPush;

  constructor({ telegram, file, subject, send = viaWebPush(subject) }: { telegram: TelegramBridge; file: string; subject: string; send?: SendPush }) {
    this.#telegram = telegram;
    this.#send = send;
    this.#store = new JsonFile<Saved>(file, { keys: null, subscriptions: [] });
    if (!this.#store.value.keys) {
      this.#store.value.keys = generateVAPIDKeys();
      this.#store.save();
    }
    telegram.observe((e) => this.#onTelegram(e));
  }

  get publicKey() {
    return this.#store.value.keys!.publicKey;
  }

  subscribe(s: Subscription) {
    const others = this.#store.value.subscriptions.filter((x) => x.endpoint !== s.endpoint);
    this.#store.value.subscriptions = [...others, s].slice(-10);
    this.#store.save();
  }

  unsubscribe(endpoint: string) {
    this.#store.value.subscriptions = this.#store.value.subscriptions.filter((s) => s.endpoint !== endpoint);
    this.#store.save();
  }

  async test(endpoint: string) {
    const s = this.#store.value.subscriptions.find((x) => x.endpoint === endpoint);
    if (s) await this.#deliver(s, { title: 'Bündel', body: 'Mitteilungen funktionieren.', url: '/' });
  }

  flush = () => this.#store.flush();

  #onTelegram(e: ServerEvent) {
    if (e.type === 'status' && e.status === 'signedOut') {
      this.#store.value.subscriptions = [];
      this.#store.save();
    }
    const id = e.type === 'message' ? e.chatId : e.type === 'chat' ? e.chat.id : null;
    const chat = id && this.#telegram.chat(id);
    const message = e.type === 'message' ? e.message : e.type === 'chat' ? e.chat.last : null;
    if (!chat || !message || message.mine || chat.muted || chat.archived || this.#telegram.inUse) return;
    // Nach einem Neustart holt der Server Verpasstes nach; Altes soll nicht klingeln
    if (message.at < Date.now() - 3600_000) return;
    const text = [message.author, summaryOf(message)].filter(Boolean).join(': ').slice(0, 300);
    for (const s of this.#store.value.subscriptions) {
      void this.#deliver(s, { title: chat.name, body: s.preview ? text : 'Neue Nachricht', url: `/#chat-${chat.id}`, tag: chat.id, badge: this.#telegram.unreadChats });
    }
  }

  async #deliver(s: Subscription, payload: object) {
    try {
      await this.#send(s, JSON.stringify(payload), this.#store.value.keys!);
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode;
      // Mitteilungen wurden auf dem Gerät abgeschaltet oder die App gelöscht
      if (status === 404 || status === 410) this.unsubscribe(s.endpoint);
      else console.error('Mitteilung nicht zugestellt:', status ?? '', e instanceof Error ? e.message : e);
    }
  }
}
