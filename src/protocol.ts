import type { Message, Suggestion, Tone, Transcript } from './types.ts';

/** Gemeinsame Sprache von App und Server. Der Ereignisstrom ist JSON, ein Objekt je Zeile. */

export type TelegramStatus =
  /** Dem Server fehlen API-ID und Hash. */
  | 'unconfigured'
  | 'signedOut'
  | 'code'
  | 'password'
  | 'connecting'
  | 'ready';

export interface RemoteChat {
  id: string;
  name: string;
  group: boolean;
  unread: number;
  pinned: boolean;
  archived: boolean;
  muted: boolean;
  phone?: string;
  appLink?: string;
  /** Kennung des Profilbilds; mit dem Bild ändert sie sich. */
  photo?: string;
  last: Message | null;
}

/** Was der Server zur KI in einem Chat weiß. */
export interface ChatAi {
  consent?: boolean;
  context?: string;
  company?: string;
  suggestion?: Suggestion;
  status?: 'running' | 'failed';
}

export interface ChatAiPatch {
  consent?: boolean;
  context?: string;
  company?: string;
  /** Nachricht, deren Entwurf verworfen wurde. */
  discard?: string;
}

export interface AiSettings {
  /** KI ist für Telegram eingeschaltet. */
  ai: boolean;
  autoReply: boolean;
  /** Telegram ist ausgeblendet. */
  hidden: boolean;
  tone: Tone;
  timeZone: string;
}

/** Treffer der Suche in Telegram. */
export interface Found {
  people: { id: string; name: string; group: boolean }[];
  messages: { chatId: string; chatName: string; message: Message }[];
}

export type ServerEvent =
  /** `full`: Was hier fehlt, gibt es auf dem Server nicht. `transcribe`: Spracherkennung ist eingerichtet. */
  | { type: 'ai'; full: boolean; transcribe?: boolean; settings?: AiSettings | null; chats: Record<string, ChatAi> }
  | { type: 'status'; status: TelegramStatus }
  | { type: 'chats'; chats: RemoteChat[] }
  | { type: 'chat'; chat: RemoteChat }
  /** `randomId` steht an selbst gesendeten und ersetzt in der App die noch unbestätigte Fassung. */
  | { type: 'message'; chatId: string; message: Message; unread?: number; randomId?: string }
  | { type: 'edit'; chatId: string; message: Message }
  /** Ohne chatId: Telegram nennt bei privaten Chats nur die Nachrichten-IDs. */
  | { type: 'delete'; chatId?: string; ids: string[] }
  | { type: 'transcript'; chatId: string; id: string; transcript?: Transcript }
  | { type: 'data'; full: boolean; records: Record<string, unknown> }
  | { type: 'muted'; chatId: string; muted: boolean }
  | { type: 'read'; chatId: string; unread: number }
  | { type: 'typing'; chatId: string; on: boolean }
  | { type: 'ping' };
