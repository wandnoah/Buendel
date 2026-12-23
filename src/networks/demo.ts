import type { Connection, NetworkEvent } from './index.ts';
import { firstOfferedTime } from '../slots.ts';

const REPLIES: Record<string, { text: string; author?: string }[]> = {
  mara: [{ text: 'Perfekt, dann bis dann! 🙌' }, { text: 'Ich bring noch Kuchen mit.' }],
  weber: [{ text: 'Vielen Dank für die schnelle Rückmeldung.' }],
  wg: [{ text: 'Top, danke dir!', author: 'Jonas' }],
  leo: [{ text: 'Haha, alles klar 😄' }],
  studio: [{ text: 'Danke! Wir melden uns, sobald alles vorbereitet ist.' }],
  mama: [{ text: 'Schön, ich freu mich ❤️' }],
};

/** Verschickt nichts: Antworten sind vorgegeben und kommen nach kurzer Zeit. */
export function createDemoConnection(delay = 1400): Connection {
  const listeners = new Set<(event: NetworkEvent) => void>();
  const used: Record<string, number> = {};
  const emit = (event: NetworkEvent) => listeners.forEach((l) => l(event));

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async send(chatId, text) {
      const time = firstOfferedTime(text);
      let reply: { text: string; author?: string } | undefined;
      if (time) {
        reply = { text: `${time} passt mir gut!`, author: chatId === 'wg' ? 'Jonas' : undefined };
      } else {
        const n = used[chatId] ?? 0;
        reply = REPLIES[chatId]?.[n];
        used[chatId] = n + 1;
      }
      if (!reply) return;
      const answer = reply;
      setTimeout(() => emit({ type: 'typing', chatId, on: true }), delay / 2);
      setTimeout(() => {
        emit({ type: 'typing', chatId, on: false });
        emit({ type: 'message', chatId, ...answer });
      }, delay * 2);
    },
  };
}
