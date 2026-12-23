import type { AiSettings, ChatAi } from './protocol.ts';

export type NetworkId = 'whatsapp' | 'signal' | 'telegram' | 'instagram' | 'sms';

export type MediaKind = 'photo' | 'video' | 'gif' | 'voice' | 'audio' | 'file' | 'sticker';

export interface Media {
  kind: MediaKind;
  name?: string;
  /** In Bytes. */
  size?: number;
  mime?: string;
  width?: number;
  height?: number;
  /** In Sekunden. */
  duration?: number;
  /** Lautstärke im Verlauf, Werte von 0 bis 31. */
  waveform?: number[];
  /** Runde Videonachricht. */
  round?: boolean;
  /** Es gibt ein kleines Vorschaubild. */
  preview?: boolean;
}

export interface Reaction {
  emoji: string;
  count: number;
  mine: boolean;
}

/** Mitschrift einer Sprachnachricht. */
export interface Transcript {
  status: 'running' | 'done' | 'failed';
  text?: string;
}

export interface Message {
  id: string;
  mine: boolean;
  text: string;
  at: number;
  /** Nur in Gruppen: wer geschrieben hat. */
  author?: string;
  /** Fehlt, sobald die Nachricht zugestellt ist. */
  status?: 'sending' | 'failed';
  media?: Media;
  /** Zum einmaligen Ansehen geschickt: Der Inhalt bleibt in der Telegram-App. */
  once?: boolean;
  replyTo?: { id: string; text?: string };
  reactions?: Reaction[];
  edited?: boolean;
  transcript?: Transcript;
}

/** Terminvorschläge, auf die noch eine Antwort aussteht. */
export interface Offer {
  title: string;
  minutes: number;
  slots: number[];
}

export interface Chat {
  id: string;
  name: string;
  network: NetworkId;
  group?: boolean;
  /** Echter Chat vom Server statt Testdaten. */
  live?: boolean;
  /** Ohne Mitteilungen. */
  muted?: boolean;
  phone?: string;
  /** Öffnet diesen Chat in der Telegram-App. */
  appLink?: string;
  /** Kennung des Profilbilds. */
  photo?: string;
  /** Alle Beteiligten haben der KI-Nutzung zugestimmt (nur bei echten Telegram-Chats nötig). false: abgelehnt, nicht mehr fragen. */
  aiConsent?: boolean;
  messages: Message[];
  unread: number;
  pinned?: boolean;
  archived?: boolean;
  snoozedUntil?: number;
  draft: string;
  /** Nachricht, auf die gerade geantwortet wird. */
  replyTo?: string;
  /** Eigene Nachricht, die gerade bearbeitet wird. */
  editing?: string;
  offer?: Offer;
  /** In den Entwurf eingefügt, aber noch nicht gesendet. */
  offerDraft?: Offer;
}

export interface Appointment {
  id: string;
  title: string;
  start: number;
  minutes: number;
  chatId?: string;
}

export interface Shortcut {
  id: string;
  /** Ohne führenden Schrägstrich. */
  name: string;
  text: string;
}

export interface Task {
  id: string;
  text: string;
  /** Beginn des Tages, an dem die Aufgabe fällig ist. */
  due?: number;
  done: boolean;
  createdAt: number;
  chatId?: string;
  /** Nachricht, aus der die Aufgabe stammt. */
  messageId?: string;
}

/** Vorbereitete Antwort auf eine Nachricht. Leerer Text: Es braucht keine Antwort. */
export interface Suggestion {
  messageId: string;
  text: string;
  /** Titel der Obsidian-Notizen, aus denen Angaben stammen. */
  sources?: string[];
}

export interface Contact {
  /** Selbst eingetragen; geht der Nummer aus Telegram vor. */
  phone?: string;
  company?: string;
  note?: string;
  agreements?: string[];
  /** Worum es im Chat geht. Schreibt die KI fort, von Hand korrigierbar. */
  context?: string;
  /** Letzte Auswertung durch die KI. */
  updatedAt?: number;
}

export type Tone = 'locker' | 'neutral' | 'förmlich';

export interface Settings {
  tone: Tone;
  /** Antworten ungefragt vorbereiten; gesendet wird nur nach Freigabe. */
  autoReply: boolean;
  /** Netzwerke, in denen KI eingeschaltet ist. */
  ai: NetworkId[];
  dayStart: number;
  dayEnd: number;
  hidden: NetworkId[];
}

export interface State {
  chats: Chat[];
  appointments: Appointment[];
  shortcuts: Shortcut[];
  settings: Settings;
  tasks: Task[];
  /** Nach Chat-ID; getrennt von den Chats, damit Notizen eine Abmeldung überstehen. */
  contacts: Record<string, Contact>;
  /** Nach Chat-ID, höchstens eine je Chat. */
  suggestions: Record<string, Suggestion>;
  /** Letzter gemeinsamer Stand mit dem Server, nach Chat-ID. */
  synced: Record<string, ChatAi>;
  syncedSettings?: AiSettings;
  /** Letzter gemeinsamer Stand von Aufgaben, Notizen und Ähnlichem, als JSON je Eintrag. */
  syncedData?: Record<string, string>;
  /** Fassung der Testdaten. */
  demo?: number;
}
