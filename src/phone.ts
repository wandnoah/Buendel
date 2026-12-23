import type { Chat, State } from './types.ts';

/** Selbst eingetragene Nummer, sonst die aus Telegram. */
export const phoneOf = (chat: Chat, state: State) => state.contacts[chat.id]?.phone?.trim() || chat.phone || '';

/** Link für die Telefon-App. Leer, wenn keine wählbare Nummer dasteht. */
export function telLink(phone: string): string {
  const digits = phone.replace(/\(0\)/g, '').replace(/[^\d+*#]/g, '').replace(/(?!^)\+/g, '');
  return digits.replace(/\D/g, '').length >= 3 ? `tel:${digits.replace(/#/g, '%23')}` : '';
}
