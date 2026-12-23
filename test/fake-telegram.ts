import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { Long, tl } from '@mtcute/node';
import type { TelegramLike } from '../server/telegram.ts';

type Fn = (arg: never) => void;
const emitter = () => {
  const fns: Fn[] = [];
  return { add: (f: Fn) => void fns.push(f), emit: (v: unknown) => fns.forEach((f) => f(v as never)) };
};

export const profilePhoto = (id: number) => ({ raw: { photoId: Long.fromNumber(id) }, small: { photo: id } });
export const user = (id: number, displayName: string) => ({ type: 'user', id, displayName, phoneNumber: id === 11 ? '4917139200' : null, photo: id === 11 ? profilePhoto(1) : null });
export const group = (id: number, displayName: string, chatType = 'supergroup') => ({ type: 'chat', id, displayName, chatType, photo: null });

let nextId = 100;
export const msg = (chat: object, text: string, extra: object = {}) => ({
  id: nextId++, chat, sender: chat, text, date: new Date(), isOutgoing: false, isService: false, media: null, ...extra,
});

/** Eine Sekunde Ton als Datei; ffmpeg erkennt das Format selbst. */
export function tone(seconds = 1) {
  const rate = 8000;
  const wav = Buffer.alloc(44 + rate * 2 * seconds);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(wav.length - 44, 40);
  for (let i = 0; i < rate * seconds; i++) wav.writeInt16LE(Math.round(Math.sin(i / 3) * 12_000 * (i / rate / seconds)), 44 + i * 2);
  return wav;
}

const PHOTO = readFileSync(new URL('../public/icon-192.png', import.meta.url));
type Content = { content: Buffer };
export const photo = (extra: object = {}) => ({ type: 'photo', width: 192, height: 192, fileSize: PHOTO.length, getThumbnail: () => null, content: PHOTO, ...extra });
export const voice = (extra: object = {}) => ({
  type: 'voice', duration: 1, waveform: Array.from({ length: 100 }, (_, i) => i % 32), mimeType: 'audio/ogg', fileName: null, fileSize: tone().length,
  getThumbnail: () => null, content: tone(), ...extra,
});

/** Attrappe eines Telegram-Kontos: Code 12345, Passwort „geheim“. */
export function fakeTelegram({ signedIn = false } = {}) {
  const anna = user(11, 'Anna Beispiel');
  const team = group(-1000000000022, 'Team Vertrieb');
  const history = new Map<number, ReturnType<typeof msg>[]>([
    [11, [msg(anna, 'Hallo!', { date: new Date(Date.now() - 7200_000) }), msg(anna, 'Schickst du mir bitte das Angebot bis Freitag?', { date: new Date(Date.now() - 3600_000) })]],
    [-1000000000022, [msg(team, 'Protokoll ist da', { sender: user(12, 'Ben'), media: { type: 'document', mimeType: 'application/pdf', fileName: 'Protokoll.pdf', fileSize: 1000, getThumbnail: () => null, content: Buffer.from('%PDF') }, date: new Date(Date.now() - 1800_000) })]],
  ]);
  const peers = new Map<number, ReturnType<typeof user> | ReturnType<typeof group>>([[11, anna], [team.id, team], [13, user(13, 'Clara Neu')]]);
  const find = (id: number, messageId: number) => history.get(id)?.find((m) => m.id === messageId);
  const add = (id: number, m: ReturnType<typeof msg>) => {
    history.set(id, [...(history.get(id) ?? []), m]);
    return m;
  };
  const calls: { name: string; args: unknown[] }[] = [];
  const log = (name: string, ...args: unknown[]) => void calls.push({ name, args });
  const seen = new Set<string>();
  const state = { signedIn, failSend: false, failPhoto: false };
  const fail = (code: number, text: string): never => {
    throw new tl.RpcError(code, text as never);
  };
  const events = { onNewMessage: emitter(), onEditMessage: emitter(), onDeleteMessage: emitter(), onHistoryRead: emitter(), onUserTyping: emitter(), onRawUpdate: emitter() };
  const dialog = (peer: object & { id: number }, unreadCount: number) => ({
    peer, unreadCount, isPinned: false, isArchived: false, isMuted: false, isManuallyUnread: false, lastMessage: history.get(peer.id)?.at(-1) ?? null,
  });

  const client = {
    ...events,
    getMe: async () => (state.signedIn ? user(1, 'Ich') : fail(401, 'AUTH_KEY_UNREGISTERED')),
    sendCode: async ({ phone }: { phone: string }) => (phone === '+490000000' ? fail(400, 'PHONE_NUMBER_INVALID') : { phoneCodeHash: 'hash' }),
    signIn: async ({ phoneCode }: { phoneCode: string }) => fail(...((phoneCode === '12345' ? [401, 'SESSION_PASSWORD_NEEDED'] : [400, 'PHONE_CODE_INVALID']) as [number, string])),
    checkPassword: async (p: string) => {
      if (p !== 'geheim') fail(400, 'PASSWORD_HASH_INVALID');
      state.signedIn = true;
    },
    logOut: async () => void (state.signedIn = false),
    startUpdatesLoop: async () => log('startUpdatesLoop'),
    setOnline: async (on: boolean) => log('setOnline', on),
    async *iterDialogs() {
      yield dialog(anna, 1);
      yield dialog(team, 2);
      if (history.has(13)) yield dialog(peers.get(13)!, 0);
      yield dialog(group(-1000000000033, 'News-Kanal', 'channel'), 5);
    },
    getHistory: async (id: number, { limit, offset }: { limit: number; offset?: { id: number } }) =>
      (history.get(id) ?? []).filter((m) => !offset || m.id < offset.id).reverse().slice(0, limit),
    getMessages: async (id: number, messageId: number) => [find(id, messageId) ?? null],
    downloadAsNodeStream: (file: Content) => Readable.from([file.content]),
    downloadAsBuffer: async (file: object, params: object) => {
      log('downloadAsBuffer', file, params);
      if (state.failPhoto) throw new Error('Netz weg');
      return PHOTO;
    },
    sendMedia: async (id: number, media: { type: string; file: Uint8Array; caption?: string }, params: { replyTo?: number }) => {
      log('sendMedia', id, media, params);
      const content = Buffer.from(media.file);
      const kinds: Record<string, object> = { photo: photo({ content }), voice: voice({ ...media, content }) };
      return add(id, msg(peers.get(id)!, media.caption ?? '', { isOutgoing: true, media: kinds[media.type] ?? { ...media, type: 'document', fileSize: content.length, mimeType: 'application/pdf', getThumbnail: () => null, content } }));
    },
    editMessage: async ({ chatId, message, text }: { chatId: number; message: number; text: string }) => Object.assign(find(chatId, message)!, { text, editDate: new Date() }),
    deleteMessagesById: async (id: number, ids: number[], params: object) => {
      log('delete', id, ids, params);
      history.set(id, history.get(id)!.filter((m) => !ids.includes(m.id)));
    },
    sendReaction: async ({ chatId, message, emoji }: { chatId: number; message: number; emoji: string | null }) =>
      Object.assign(find(chatId, message)!, { reactions: { reactions: emoji ? [{ emoji, count: 1, order: 0 }] : [] } }),
    call: async (request: { _: string }) => {
      log(request._, request);
      if (request._ !== 'contacts.search') return true;
      return { myResults: [], results: [{ _: 'peerUser', userId: 13 }], users: [{ _: 'user', id: 13, firstName: 'Clara', lastName: 'Neu' }], chats: [] };
    },
    searchGlobal: async ({ query }: { query: string }) => [...history.values()].flat().filter((m) => m.text.includes(query)),
    getPeerDialogs: async (id: number) => (history.has(id) ? [dialog(peers.get(id)!, 0)] : []),
    getPeer: async (id: number) => peers.get(id)!,
    resolvePeer: async (id: number) => ({ _: 'inputPeerUser', userId: id }),
    resolvePhoneNumber: async (phone: string) => (phone === '4917139201' ? 13 : fail(400, 'PHONE_NOT_OCCUPIED')),
    readHistory: async (id: number) => log('readHistory', id),
    sendText: async (id: number, text: string, { randomId, replyTo }: { randomId: { toString(): string }; replyTo?: number }) => {
      if (state.failSend) throw new Error('Netz weg');
      if (seen.has(randomId.toString())) fail(400, 'RANDOM_ID_DUPLICATE');
      seen.add(randomId.toString());
      log('sendText', id, text);
      return add(id, msg(peers.get(id)!, text, { isOutgoing: true, replyToMessage: replyTo ? { id: replyTo } : null }));
    },
    destroy: async () => {},
  };
  const receive = (chat: 'anna' | 'team', text: string, media: object | null = null) => {
    const m = chat === 'anna' ? add(11, msg(anna, text, { media })) : add(team.id, msg(team, text, { sender: user(12, 'Ben'), media }));
    events.onNewMessage.emit(m);
    return m;
  };
  return { client: client as unknown as TelegramLike, anna, events, calls, state, receive };
}
