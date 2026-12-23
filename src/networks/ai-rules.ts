import type { NetworkId } from '../types.ts';

/**
 * Was die Regeln der Dienste zu KI auf Chatinhalten hergeben, geprüft im Dezember 2026.
 * `blocked` hält den Schalter zu und nennt den Grund; `note` steht beim eingeschalteten oder
 * einschaltbaren Dienst. In jedem verbundenen Chat müssen zusätzlich alle zugestimmt haben.
 *
 * Telegram: https://core.telegram.org/api/terms (1.5) verbietet KI auf Chatdaten,
 *   https://telegram.org/tos/content-licensing stellt Ausnahmen in Aussicht, wenn alle ausdrücklich zustimmen.
 * WhatsApp: https://www.whatsapp.com/legal/terms-of-service-eea untersagt unerlaubten Zugriff, auch automatisierten,
 *   https://faq.whatsapp.com/1217634902127718 inoffizielle Apps. KI ist dort nicht eigens geregelt,
 *   eine Ausnahme bei Zustimmung nennt WhatsApp nicht.
 * Signal: https://signal.org/legal/ sagt nichts zu KI, untersagt aber automatisches Versenden. Die offizielle
 *   App hält seit November 2026 KI-Assistenten vom Bildschirm fern.
 * Instagram: noch nicht geprüft.
 */
export const AI_RULES: Record<NetworkId, { blocked: string } | { note: string }> = {
  telegram: { note: 'Nur in Chats, in denen alle zugestimmt haben.' },
  whatsapp: { blocked: 'WhatsApp untersagt inoffizielle Apps und nicht erlaubte automatisierte Zugriffe.' },
  signal: { note: 'Signals Regeln nennen KI nicht. Signal will Chats aber vor KI schützen.' },
  instagram: { blocked: 'Die Regeln von Instagram sind noch nicht geprüft.' },
  sms: { note: 'Nur in Chats, in denen alle zugestimmt haben.' },
};

export const aiBlocked = (network: NetworkId): string | undefined => {
  const rule = AI_RULES[network];
  return 'blocked' in rule ? rule.blocked : undefined;
};
