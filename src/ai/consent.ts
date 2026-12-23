import { aiBlocked } from '../networks/ai-rules.ts';
import type { Chat, Settings } from '../types.ts';

/** Was der KI in diesem Chat im Weg steht; null, wenn sie ihn lesen darf. Der Server prüft dasselbe noch einmal. */
export function aiBarrier(chat: Chat, settings: Settings): 'blocked' | 'off' | 'consent' | null {
  if (aiBlocked(chat.network)) return 'blocked';
  if (!settings.ai.includes(chat.network)) return 'off';
  return chat.live && !chat.aiConsent ? 'consent' : null;
}
