import type { NetworkId } from '../types.ts';

/** `letter` und `color` bilden das Zeichen, wenn in `logos/` keine Datei für den Dienst liegt. */
export const NETWORKS: Record<NetworkId, { label: string; letter: string; color: string }> = {
  whatsapp: { label: 'WhatsApp', letter: 'W', color: '#0b7a4b' },
  signal: { label: 'Signal', letter: 'S', color: '#2f57d6' },
  telegram: { label: 'Telegram', letter: 'T', color: '#0f7299' },
  instagram: { label: 'Instagram', letter: 'I', color: '#b8327a' },
  sms: { label: 'SMS', letter: 'M', color: '#5b5563' },
};

const files = import.meta.glob<string>('./logos/*.svg', { eager: true, query: '?url', import: 'default' });
export const logoOf = (network: NetworkId): string | undefined => files[`./logos/${network}.svg`];

export const NETWORK_IDS = Object.keys(NETWORKS) as NetworkId[];

export type NetworkEvent =
  | { type: 'typing'; chatId: string; on: boolean }
  | { type: 'message'; chatId: string; text: string; author?: string };

/**
 * Verbindung der Testdaten. Echte Chats laufen über den Server, siehe `store.ts`.
 */
export interface Connection {
  subscribe(listener: (event: NetworkEvent) => void): () => void;
  /** Lehnt ab, wenn die Nachricht nicht zugestellt werden konnte. */
  send(chatId: string, text: string): Promise<void>;
}
