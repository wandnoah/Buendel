import { chmodSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Readable } from 'node:stream';
import { InputMedia, Long, TelegramClient, tl, type ChatPhoto, type Dialog, type FileLocation, type Message as TgMessage, type Peer } from '@mtcute/node';
import { getMarkedPeerId } from '@mtcute/node/utils.js';
import type { Found, RemoteChat, ServerEvent, TelegramStatus } from '../src/protocol.ts';
import type { Media, Message, Transcript } from '../src/types.ts';
import { HttpError } from './errors.ts';

/** Der Teil des Clients, den die Brücke braucht. Tests ersetzen ihn durch eine Attrappe. */
export type TelegramLike = Pick<
  TelegramClient,
  | 'getMe' | 'sendCode' | 'signIn' | 'checkPassword' | 'logOut' | 'startUpdatesLoop' | 'iterDialogs' | 'getHistory'
  | 'readHistory' | 'sendText' | 'setOnline' | 'onNewMessage' | 'onEditMessage' | 'onDeleteMessage' | 'onHistoryRead'
  | 'onUserTyping' | 'destroy' | 'getMessages' | 'downloadAsNodeStream' | 'sendMedia' | 'editMessage' | 'deleteMessagesById'
  | 'downloadAsBuffer' | 'sendReaction' | 'searchGlobal' | 'getPeer' | 'getPeerDialogs' | 'resolvePeer' | 'resolvePhoneNumber' | 'call' | 'onRawUpdate'
>;

const MAX_CHATS = 100;
const HISTORY = 50;
/** Ein Profilbild in 160 × 160 Pixeln ist weit kleiner. Mit fester Grenze genügt je Bild eine Anfrage. */
const PHOTO_BYTES = 65_536;
const TYPING_MS = 6000;
const PREFIX = 'tg';

export function createTelegramClient(apiId: number, apiHash: string, file: string): TelegramClient {
  // Die Sitzungsdatei ist so viel wert wie das Konto selbst.
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  chmodSync(dirname(file), 0o700);
  return new TelegramClient({ apiId, apiHash, storage: file, updates: { catchUp: true } });
}

/** Was die App nicht darstellt, erscheint als Hinweis. */
const OTHER: Record<string, string> = {
  location: 'Standort', live_location: 'Standort', venue: 'Ort', contact: 'Kontakt', poll: 'Umfrage', story: 'Story',
  todo: 'Liste', dice: 'Würfel', game: 'Spiel', invoice: 'Rechnung', paid: 'Bezahlter Inhalt', sticker: 'Sticker',
};

const isOnce = (m: TgMessage) => {
  const media = m.media;
  return !!media && 'ttlSeconds' in media && !!media.ttlSeconds;
};

function mediaOf(m: TgMessage): Media | undefined {
  const media = m.media;
  if (!media || isOnce(m)) return undefined;
  if (media.type === 'photo') return { kind: 'photo', width: media.width, height: media.height, size: media.fileSize, mime: 'image/jpeg', preview: true };
  if (media.type === 'sticker') {
    return media.sourceType === 'static' ? { kind: 'sticker', width: media.width, height: media.height, mime: media.mimeType } : undefined;
  }
  if (media.type !== 'video' && media.type !== 'voice' && media.type !== 'audio' && media.type !== 'document') return undefined;
  const base = { size: media.fileSize, mime: media.mimeType, name: media.fileName ?? undefined, preview: !!smallImage(media) || undefined };
  switch (media.type) {
    case 'video':
      return {
        ...base, kind: media.isAnimation || media.isLegacyGif ? 'gif' : 'video', width: media.width, height: media.height,
        duration: media.duration, round: media.isRound || undefined,
      };
    case 'voice':
      return { ...base, kind: 'voice', duration: media.duration, waveform: media.waveform };
    case 'audio':
      return { ...base, kind: 'audio', duration: media.duration, name: [media.performer, media.title].filter(Boolean).join(' – ') || base.name };
    default:
      return { ...base, kind: 'file' };
  }
}

type WithThumbnails = Extract<TgMessage['media'], { thumbnails: unknown }>;

/** Größtes Vorschaubild bis 800 Pixel; „i“ und „j“ sind nur Umrisse. */
const smallImage = (media: WithThumbnails): FileLocation | undefined => {
  for (const type of ['x', 'm', 's']) {
    const thumb = media.getThumbnail(type);
    if (thumb) return thumb;
  }
  return undefined;
};

function textOf(m: TgMessage): string {
  if (m.isService) return '[Hinweis: in Telegram ansehen]';
  if (isOnce(m)) return '';
  const media = m.media;
  const label = !media || media.type === 'webpage' || mediaOf(m) ? '' : media.type === 'sticker' && media.emoji ? media.emoji : `[${OTHER[media.type] ?? 'Anhang'}: in Telegram ansehen]`;
  return [label, m.text].filter(Boolean).join('\n') || (media ? '' : '[Nicht unterstützte Nachricht]');
}

/**
 * Kanäle bleiben außen vor: Wer sie zeigt, muss laut Telegrams API-Bedingungen (3.3)
 * auch deren gesponserte Nachrichten einbauen.
 */
const supported = (p: Peer) =>
  p.type === 'user' || p.chatType === 'group' || p.chatType === 'supergroup' || p.chatType === 'gigagroup';

export const isTelegram = (chatId: string) => chatId.startsWith(PREFIX);

const chatKey = (id: number) => `${PREFIX}${id}`;

function peerId(key: string): number {
  const id = key.startsWith(PREFIX) ? Number(key.slice(PREFIX.length)) : NaN;
  if (!Number.isSafeInteger(id) || id === 0) throw new HttpError(400, 'Unbekannter Chat');
  return id;
}

const nameOf = (p: Peer) =>
  p.type === 'user' && p.isSelf ? 'Gespeichertes' : p.type === 'user' && p.isDeleted ? 'Gelöschtes Konto' : p.displayName;

function toMessage(m: TgMessage): Message {
  const reply = m.replyToMessage;
  // In Themen-Gruppen verweist jede Nachricht auf ihr Thema, das ist keine Antwort
  const replyId = reply && !(reply.isForumTopic && reply.threadId === null) ? reply.id : null;
  const reactions = m.reactions?.reactions.flatMap((r) =>
    typeof r.emoji === 'string' ? [{ emoji: r.emoji, count: r.count, mine: r.order !== null }] : [],
  );
  return {
    id: String(m.id),
    mine: m.isOutgoing,
    text: textOf(m),
    at: m.date.getTime(),
    author: !m.isOutgoing && m.chat.type === 'chat' ? m.sender.displayName : undefined,
    media: mediaOf(m),
    once: isOnce(m) || undefined,
    replyTo: replyId ? { id: String(replyId), text: reply!.quoteText || undefined } : undefined,
    reactions: reactions?.length ? reactions : undefined,
    edited: (!!m.editDate && !m.hideEditMark) || undefined,
  };
}

/** Öffnet den Chat in der Telegram-App. Ohne Nutzernamen oder Nummer geht das nur bei Personen. */
const appLink = (p: Peer) =>
  p.username
    ? `tg://resolve?domain=${p.username}`
    : p.type === 'user'
      ? p.phoneNumber
        ? `tg://resolve?phone=${p.phoneNumber}`
        : `tg://openmessage?user_id=${p.id}`
      : 'tg://';

const photoId = (photo: ChatPhoto) => String(photo.raw.photoId);

const fromPeer = (p: Peer): RemoteChat => ({
  id: chatKey(p.id),
  name: nameOf(p),
  group: p.type === 'chat',
  unread: 0,
  pinned: false,
  archived: false,
  muted: false,
  phone: p.type === 'user' && p.phoneNumber ? `+${p.phoneNumber.replace(/^\+/, '')}` : undefined,
  appLink: appLink(p),
  photo: p.photo ? photoId(p.photo) : undefined,
  last: null,
});

/** Übersetzt Telegram-Fehler in Meldungen, die in der App stehen dürfen. */
function translate(e: unknown): never {
  if (e instanceof HttpError) throw e;
  if (tl.RpcError.is(e)) {
    const known: Partial<Record<string, string>> = {
      PHONE_NUMBER_INVALID: 'Diese Telefonnummer kennt Telegram nicht. Gib sie mit Ländervorwahl ein, z. B. +49 …',
      PHONE_NUMBER_BANNED: 'Telegram hat diese Nummer gesperrt.',
      PHONE_CODE_INVALID: 'Der Code stimmt nicht.',
      PHONE_CODE_EMPTY: 'Der Code stimmt nicht.',
      PHONE_CODE_EXPIRED: 'Der Code ist abgelaufen. Fordere einen neuen an.',
      PASSWORD_HASH_INVALID: 'Das Passwort stimmt nicht.',
      API_ID_INVALID: 'Die API-ID oder der API-Hash auf dem Server stimmt nicht.',
      CHAT_WRITE_FORBIDDEN: 'In diesem Chat darfst du nicht schreiben.',
      USER_IS_BLOCKED: 'Diese Person hat dich blockiert.',
      MESSAGE_TOO_LONG: 'Die Nachricht ist zu lang.',
      MESSAGE_EDIT_TIME_EXPIRED: 'Diese Nachricht lässt sich nicht mehr bearbeiten.',
      MESSAGE_NOT_MODIFIED: 'Der Text ist unverändert.',
      MESSAGE_DELETE_FORBIDDEN: 'Diese Nachricht darfst du nicht löschen.',
      REACTION_INVALID: 'Diese Reaktion ist hier nicht erlaubt.',
      VOICE_MESSAGES_FORBIDDEN: 'Diese Person nimmt keine Sprachnachrichten an.',
      CHAT_SEND_MEDIA_FORBIDDEN: 'In diesem Chat darfst du keine Dateien senden.',
      PHONE_NOT_OCCUPIED: 'Unter dieser Nummer gibt es kein Telegram-Konto.',
      PEER_FLOOD: 'Telegram begrenzt gerade deine Nachrichten an neue Kontakte.',
    };
    if (known[e.text]) throw new HttpError(422, known[e.text]!);
    if (e.code === tl.RpcError.FLOOD) throw new HttpError(429, 'Telegram bittet um eine Pause. Versuch es später noch einmal.');
  }
  throw e;
}

export interface Upload {
  file: Uint8Array;
  kind: 'photo' | 'video' | 'voice' | 'file';
  name: string;
  mime: string;
  caption: string;
  duration?: number;
  waveform?: number[];
}

export interface Download {
  stream: Readable;
  mime: string;
  size?: number;
  name?: string;
}

export class TelegramBridge {
  status: TelegramStatus;
  /** Ergänzt Mitschriften, sobald es eine Spracherkennung gibt. */
  transcriptOf: (chatId: string, messageId: string) => Transcript | undefined = () => undefined;
  readonly #client: TelegramLike | null;
  readonly #listeners = new Set<(e: ServerEvent) => void>();
  readonly #observers = new Set<(e: ServerEvent) => void>();
  readonly #typing = new Map<string, NodeJS.Timeout>();
  /** Bekannte Chats; für andere Absender wird zuerst der Chat selbst gemeldet. */
  readonly #chats = new Map<string, RemoteChat>();
  /** Profilbilder: woher sie kommen und die bereits geladenen, je Chat nur das aktuelle. */
  readonly #photos = new Map<string, { photo: ChatPhoto; bytes?: Promise<Uint8Array> }>();
  #photoQueue: Promise<unknown> = Promise.resolve();
  #login: { phone: string; hash: string } | null = null;

  constructor(client: TelegramLike | null) {
    this.#client = client;
    this.status = client ? 'connecting' : 'unconfigured';
    if (!client) return;
    client.onNewMessage.add((m) => this.#onMessage(m));
    client.onEditMessage.add((m) => {
      if (supported(m.chat)) this.#emit({ type: 'edit', chatId: chatKey(m.chat.id), message: this.#message(m) });
    });
    client.onRawUpdate.add(({ update }) => this.#onRawUpdate(update));
    client.onDeleteMessage.add((u) =>
      this.#emit({
        type: 'delete',
        chatId: u.channelId === null ? undefined : chatKey(u.channelId),
        ids: u.messageIds.map(String),
      }),
    );
    client.onHistoryRead.add((u) => {
      const chat = this.#chats.get(chatKey(u.chatId));
      if (u.isOutbox || u.isDiscussion || u.isMonoForum || !chat) return;
      chat.unread = u.unreadCount;
      this.#emit({ type: 'read', chatId: chat.id, unread: u.unreadCount });
    });
    client.onUserTyping.add((u) => {
      const id = chatKey(u.chatId);
      if (this.#chats.has(id)) this.#setTyping(id, u.status === 'typing');
    });
  }

  /** Nimmt eine gespeicherte Sitzung wieder auf. */
  async start() {
    if (!this.#client) return;
    try {
      await this.#client.getMe();
    } catch (e) {
      if (tl.RpcError.is(e) && e.code === tl.RpcError.UNAUTHORIZED) return this.#setStatus('signedOut');
      throw e;
    }
    await this.#signedIn();
  }

  subscribe(listener: (e: ServerEvent) => void) {
    this.#listeners.add(listener);
    if (this.#listeners.size === 1) this.#presence(true);
    return () => {
      this.#listeners.delete(listener);
      if (!this.#listeners.size) this.#presence(false);
    };
  }

  /** Wie `subscribe`, aber ohne den Eindruck zu erwecken, jemand hätte die App offen. */
  observe(listener: (e: ServerEvent) => void) {
    this.#observers.add(listener);
  }

  /** Hat gerade jemand die App offen? */
  get inUse() {
    return this.#listeners.size > 0;
  }

  get unreadChats() {
    return [...this.#chats.values()].filter((c) => c.unread && !c.muted && !c.archived).length;
  }

  chat = (chatId: string): RemoteChat | undefined => this.#chats.get(chatId);

  async requestCode(phone: string) {
    const client = this.#require('signedOut', 'code', 'password');
    const sent = await client.sendCode({ phone }).catch(translate);
    if (!('phoneCodeHash' in sent)) return this.#signedIn();
    this.#login = { phone, hash: sent.phoneCodeHash };
    this.#setStatus('code');
  }

  async submitCode(phoneCode: string) {
    const client = this.#require('code');
    if (!this.#login) throw new HttpError(409, 'Fordere zuerst einen Code an.');
    try {
      await client.signIn({ phone: this.#login.phone, phoneCodeHash: this.#login.hash, phoneCode });
    } catch (e) {
      if (tl.RpcError.is(e, 'SESSION_PASSWORD_NEEDED')) return this.#setStatus('password');
      return translate(e);
    }
    await this.#signedIn();
  }

  async submitPassword(password: string) {
    await this.#require('password').checkPassword(password).catch(translate);
    await this.#signedIn();
  }

  cancelLogin() {
    this.#require('code', 'password', 'signedOut');
    this.#login = null;
    this.#setStatus('signedOut');
  }

  async logOut() {
    await this.#require('ready').logOut();
    this.#chats.clear();
    this.#photos.clear();
    this.#setStatus('signedOut');
  }

  async chats(): Promise<RemoteChat[]> {
    const client = this.#require('ready');
    const chats: RemoteChat[] = [];
    for await (const d of client.iterDialogs({ limit: MAX_CHATS, archived: 'keep' })) {
      if (supported(d.peer)) chats.push(this.#fromDialog(d));
    }
    for (const c of chats) this.#chats.set(c.id, c);
    return chats;
  }

  /** Die letzten Nachrichten, oder ältere vor `before`. */
  async history(chatId: string, before?: number): Promise<Message[]> {
    const offset = before ? { id: before, date: 0 } : undefined;
    const list = await this.#require('ready').getHistory(this.#known(chatId), { limit: HISTORY, offset }).catch(translate);
    return list.map((m) => this.#message(m)).reverse();
  }

  /** `randomId` kommt aus der App, damit ein wiederholter Versuch nichts doppelt sendet. */
  send = (chatId: string, text: string, randomId: string, replyTo?: number) =>
    this.#deliver(chatId, randomId, (client, id) => client.sendText(id, text, { randomId: Long.fromString(randomId), replyTo }));

  sendFile(chatId: string, { file, kind, name, mime, caption, duration, waveform }: Upload, randomId: string, replyTo?: number) {
    const common = { fileName: name, fileMime: mime, caption };
    const media =
      kind === 'photo'
        ? InputMedia.photo(file, common)
        : kind === 'video'
          ? InputMedia.video(file, { ...common, duration, supportsStreaming: true })
          : kind === 'voice'
            ? InputMedia.voice(file, { ...common, duration, waveform })
            : InputMedia.document(file, common);
    return this.#deliver(chatId, randomId, (client, id) => client.sendMedia(id, media, { randomId: Long.fromString(randomId), replyTo }));
  }

  async #deliver(chatId: string, randomId: string, run: (client: TelegramLike, id: number) => Promise<TgMessage>): Promise<Message | null> {
    try {
      const message = this.#message(await run(this.#require('ready'), this.#known(chatId)));
      const chat = this.#chats.get(chatId)!;
      chat.unread = 0;
      chat.last = message;
      // Eigene Nachrichten meldet der Client nicht; andere geöffnete Geräte brauchen sie trotzdem
      this.#emit({ type: 'message', chatId, message, unread: 0, randomId });
      return message;
    } catch (e) {
      if (tl.RpcError.is(e, 'RANDOM_ID_DUPLICATE')) return null;
      return translate(e);
    }
  }

  async message(chatId: string, messageId: number): Promise<Message | null> {
    const [m] = await this.#require('ready').getMessages(this.#known(chatId), messageId).catch(translate);
    return m && this.#message(m);
  }

  /** Lädt einen Anhang. Inhalte zum einmaligen Ansehen bleiben in der Telegram-App. */
  async media(chatId: string, messageId: number, preview = false): Promise<Download> {
    const client = this.#require('ready');
    // Immer frisch holen: Verweise auf Dateien laufen bei Telegram ab
    const [m] = await client.getMessages(this.#known(chatId), messageId).catch(translate);
    const info = m && mediaOf(m);
    if (!info) throw new HttpError(404, 'Kein Anhang');
    const media = m.media as WithThumbnails;
    const small = preview ? smallImage(media) : undefined;
    if (preview && !small && info.kind !== 'photo') throw new HttpError(404, 'Kein Vorschaubild');
    const file: FileLocation = small ?? media;
    return {
      stream: client.downloadAsNodeStream(file),
      mime: small ? 'image/jpeg' : (info.mime ?? 'application/octet-stream'),
      size: file.fileSize,
      name: info.name,
    };
  }

  /** Lädt ein Profilbild einmal. Immer nur eins zugleich: Bittet Telegram um eine Pause, warten alle. */
  photo(chatId: string, id: string): Promise<Uint8Array> {
    const client = this.#require('ready');
    const entry = this.#photos.get(chatId);
    if (!entry || photoId(entry.photo) !== id) throw new HttpError(404, 'Kein Profilbild');
    if (!entry.bytes) {
      const bytes = this.#photoQueue.then(() => client.downloadAsBuffer(entry.photo.small, { limit: PHOTO_BYTES }));
      entry.bytes = bytes;
      this.#photoQueue = bytes.catch(() => (entry.bytes = undefined));
    }
    return entry.bytes;
  }

  async edit(chatId: string, messageId: number, text: string) {
    const m = await this.#require('ready').editMessage({ chatId: this.#known(chatId), message: messageId, text }).catch(translate);
    this.#emit({ type: 'edit', chatId, message: this.#message(m) });
  }

  async remove(chatId: string, messageId: number, forAll: boolean) {
    await this.#require('ready').deleteMessagesById(this.#known(chatId), [messageId], { revoke: forAll }).catch(translate);
    this.#emit({ type: 'delete', chatId, ids: [String(messageId)] });
  }

  async react(chatId: string, messageId: number, emoji: string | null) {
    const id = this.#known(chatId);
    await this.#require('ready').sendReaction({ chatId: id, message: messageId, emoji }).catch(translate);
    await this.#refresh(chatId, messageId);
  }

  async mute(chatId: string, muted: boolean) {
    const client = this.#require('ready');
    const peer = await client.resolvePeer(this.#known(chatId)).catch(translate);
    await client
      .call({
        _: 'account.updateNotifySettings',
        peer: { _: 'inputNotifyPeer', peer },
        settings: { _: 'inputPeerNotifySettings', muteUntil: muted ? 2 ** 31 - 1 : 0 },
      })
      .catch(translate);
    this.#setMuted(chatId, muted);
  }

  /** Sucht Personen, Gruppen und Nachrichten. Eine Telefonnummer findet genau eine Person. */
  async search(query: string): Promise<Found> {
    const client = this.#require('ready');
    const phone = /^\+[\d\s/()-]{7,}$/.test(query) ? query.replace(/\D/g, '') : null;
    if (phone) {
      const peer = await client.getPeer(await client.resolvePhoneNumber(phone).catch(translate)).catch(translate);
      return { people: [{ id: chatKey(peer.id), name: nameOf(peer), group: false }], messages: [] };
    }
    const [found, messages] = await Promise.all([
      client.call({ _: 'contacts.search', q: query, limit: 20 }),
      client.searchGlobal({ query, limit: 30 }),
    ]).catch(translate);
    const names = new Map<string, { name: string; group: boolean }>();
    for (const u of found.users) {
      if (u._ === 'user' && !u.deleted) names.set(chatKey(u.id), { name: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username || 'Unbekannt', group: false });
    }
    for (const c of found.chats) {
      if (c._ === 'chat') names.set(chatKey(-c.id), { name: c.title, group: true });
      if (c._ === 'channel' && c.megagroup) names.set(chatKey(getMarkedPeerId(c.id, 'channel')), { name: c.title, group: true });
    }
    const ids = new Set([...found.myResults, ...found.results].map((p) => chatKey(getMarkedPeerId(p))));
    return {
      people: [...ids].flatMap((id) => (names.has(id) ? [{ id, ...names.get(id)! }] : [])),
      messages: messages.filter((m) => supported(m.chat)).map((m) => ({ chatId: chatKey(m.chat.id), chatName: nameOf(m.chat), message: this.#message(m) })),
    };
  }

  /** Nimmt einen gefundenen Chat in die Liste auf, damit man ihn öffnen und darin schreiben kann. */
  async open(chatId: string) {
    const client = this.#require('ready');
    if (this.#chats.has(chatId)) return;
    const id = peerId(chatId);
    const [dialog] = await client.getPeerDialogs(id).catch(translate);
    const peer = dialog?.peer ?? (await client.getPeer(id).catch(translate));
    if (!supported(peer)) throw new HttpError(422, 'Kanäle werden hier nicht angezeigt.');
    const chat = dialog ? this.#fromDialog(dialog) : this.#fromPeer(peer);
    this.#chats.set(chatId, chat);
    this.#emit({ type: 'chat', chat });
  }

  async read(chatId: string) {
    const id = this.#known(chatId);
    await this.#require('ready').readHistory(id).catch(translate);
    this.#chats.get(chatId)!.unread = 0;
  }

  /** Merkt sich nebenbei, woher das Profilbild kommt. */
  #fromPeer(p: Peer): RemoteChat {
    const chat = fromPeer(p);
    if (!p.photo) this.#photos.delete(chat.id);
    else if (this.#photos.get(chat.id)?.photo.raw.photoId.eq(p.photo.raw.photoId) !== true) this.#photos.set(chat.id, { photo: p.photo });
    return chat;
  }

  #message(m: TgMessage): Message {
    const message = toMessage(m);
    return { ...message, transcript: this.transcriptOf(chatKey(m.chat.id), message.id) };
  }

  #fromDialog = (d: Dialog): RemoteChat => ({
    ...this.#fromPeer(d.peer),
    unread: d.unreadCount || (d.isManuallyUnread ? 1 : 0),
    pinned: d.isPinned,
    archived: d.isArchived,
    muted: !!d.isMuted,
    last: d.lastMessage && this.#message(d.lastMessage),
  });

  async #refresh(chatId: string, messageId: number) {
    const [m] = await this.#client!.getMessages(peerId(chatId), messageId);
    if (m) this.#emit({ type: 'edit', chatId, message: this.#message(m) });
  }

  #setMuted(chatId: string, muted: boolean) {
    const chat = this.#chats.get(chatId);
    if (!chat || chat.muted === muted) return;
    chat.muted = muted;
    this.#emit({ type: 'muted', chatId, muted });
  }

  /** Reaktionen und Stummschaltung meldet der Client nur in Telegrams Rohform. */
  #onRawUpdate(update: tl.TypeUpdate) {
    if (update._ === 'updateNotifySettings' && update.peer._ === 'notifyPeer') {
      this.#setMuted(chatKey(getMarkedPeerId(update.peer.peer)), (update.notifySettings.muteUntil ?? 0) * 1000 > Date.now());
    }
    if (update._ !== 'updateMessageReactions') return;
    const chatId = chatKey(getMarkedPeerId(update.peer));
    if (!this.#chats.has(chatId)) return;
    this.#refresh(chatId, update.msgId).catch((e: unknown) => console.warn('Reaktion nicht geladen:', e instanceof Error ? e.message : e));
  }

  #known(chatId: string) {
    const id = peerId(chatId);
    if (!this.#chats.has(chatId)) throw new HttpError(404, 'Unbekannter Chat');
    return id;
  }

  #require(...allowed: TelegramStatus[]): TelegramLike {
    if (!this.#client) throw new HttpError(409, 'Telegram ist auf dem Server nicht eingerichtet.');
    if (!allowed.includes(this.status)) throw new HttpError(409, 'Das geht im Moment nicht.');
    return this.#client;
  }

  async #signedIn() {
    this.#login = null;
    // Erst melden, wenn neue Nachrichten wirklich ankommen
    await this.#client!.startUpdatesLoop();
    this.#setStatus('ready');
    if (this.#listeners.size) {
      this.#presence(true);
      this.#emit({ type: 'chats', chats: await this.chats() });
    }
  }

  #setStatus(status: TelegramStatus) {
    this.status = status;
    this.#emit({ type: 'status', status });
  }

  #emit(e: ServerEvent) {
    for (const l of [...this.#observers, ...this.#listeners]) l(e);
  }

  /** Der Online-Status folgt der geöffneten App; Telegram verlangt eine ehrliche Anzeige. */
  #presence(online: boolean) {
    if (this.status !== 'ready') return;
    this.#client!.setOnline(online).catch((e: unknown) => console.warn('Online-Status nicht gesetzt:', e));
  }

  #onMessage(m: TgMessage) {
    if (!supported(m.chat)) return;
    const id = chatKey(m.chat.id);
    const message = this.#message(m);
    let chat = this.#chats.get(id);
    if (!chat) {
      chat = { ...this.#fromPeer(m.chat), unread: m.isOutgoing ? 0 : 1, last: message };
      this.#chats.set(id, chat);
      this.#emit({ type: 'chat', chat });
      return;
    }
    chat.unread = m.isOutgoing ? 0 : chat.unread + 1;
    chat.last = message;
    this.#setTyping(id, false);
    this.#emit({ type: 'message', chatId: id, message, unread: chat.unread });
  }

  #setTyping(chatId: string, on: boolean) {
    const timer = this.#typing.get(chatId);
    if (!on && !timer) return;
    clearTimeout(timer);
    this.#typing.delete(chatId);
    // Telegram meldet das Ende nicht zuverlässig, deshalb läuft die Anzeige ab
    if (on) this.#typing.set(chatId, setTimeout(() => this.#setTyping(chatId, false), TYPING_MS));
    if (on !== !!timer) this.#emit({ type: 'typing', chatId, on });
  }
}
