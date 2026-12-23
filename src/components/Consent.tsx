import { useState } from 'react';
import { aiBarrier } from '../ai/consent.ts';
import { aiBlocked } from '../networks/ai-rules.ts';
import { NETWORKS } from '../networks/index.ts';
import type { Chat, Settings } from '../types.ts';
import { allowAi, enableAi } from '../store.ts';

const COMMON =
  'Bei jeder neuen Nachricht schickt dein Server dann die letzten 30 an Claude, um deine Antwort vorzubereiten, auch wenn die App geschlossen ist. Sprachnachrichten gehen zum Umwandeln in Text an OpenAI, falls das eingerichtet ist.';

/** Räumt aus dem Weg, was der KI in einem Chat noch fehlt: erst der Schalter des Messengers, dann die Zustimmung. */
export function Consent({ chat, settings, onAccept }: { chat: Chat; settings: Settings; onAccept: () => void }) {
  const [state, setState] = useState<'idle' | 'saving' | 'failed'>('idle');
  const barrier = aiBarrier(chat, settings);
  const { label } = NETWORKS[chat.network];

  async function step(save: () => Promise<void>, done: boolean) {
    setState('saving');
    try {
      await save();
    } catch {
      return setState('failed');
    }
    setState('idle');
    if (done) onAccept();
  }

  if (barrier === 'blocked') {
    return (
      <div className="consent">
        <p>
          In {label}-Chats bleibt die KI aus. {aiBlocked(chat.network)}
        </p>
      </div>
    );
  }
  return (
    <div className="consent">
      {barrier === 'off' ? (
        <>
          <p>Die KI ist für {label} ausgeschaltet. Du kannst sie hier oder in den Einstellungen einschalten.</p>
          <button type="button" className="primary" disabled={state === 'saving'} onClick={() => void step(() => enableAi(chat.network), !chat.live || !!chat.aiConsent)}>
            Für {label} einschalten
          </button>
        </>
      ) : (
        <>
          <p>
            {chat.network === 'telegram' ? 'Telegram erlaubt KI auf Chatinhalten nur, wenn alle hier ausdrücklich zugestimmt haben.' : 'Die KI liest hier nur mit, wenn alle ausdrücklich zugestimmt haben.'} {COMMON}
          </p>
          <button type="button" className="primary" disabled={state === 'saving'} onClick={() => void step(() => allowAi(chat.id), true)}>
            Alle haben zugestimmt
          </button>
        </>
      )}
      {state === 'failed' && <p role="alert">Das wurde nicht gespeichert. Prüfe die Verbindung und versuch es noch einmal.</p>}
    </div>
  );
}
