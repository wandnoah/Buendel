import { useState } from 'react';
import type { Chat, Message } from '../types.ts';
import { summaryOf, wordsOf } from '../message.ts';
import { deleteMessage, newTask, react, saveTask, showNotice, updateChat } from '../store.ts';
import { Icon, Sheet } from './ui.tsx';

const EMOJIS = ['👍', '❤️', '😁', '🔥', '🎉', '🙏'];
/** So lange erlaubt Telegram das Bearbeiten. */
const EDIT_MS = 48 * 3_600_000;

/** Alles, was sich mit einer einzelnen Nachricht tun lässt. */
export function MessageSheet({ chat, message, onClose }: { chat: Chat; message: Message; onClose: () => void }) {
  const [deleting, setDeleting] = useState(false);
  const words = wordsOf(message);
  const sent = !message.status;
  const editable = sent && message.mine && !message.once && message.media?.kind !== 'voice' && message.media?.kind !== 'sticker' && Date.now() - message.at < EDIT_MS;
  const run = (fn: () => void) => () => {
    onClose();
    fn();
  };

  if (deleting) {
    return (
      <Sheet title="Nachricht löschen?" onClose={onClose}>
        <p className="quote">{summaryOf(message)}</p>
        {sent && (message.mine || !chat.group) && (
          <button className="danger" onClick={run(() => deleteMessage(chat.id, message, true))}>
            Für alle löschen
          </button>
        )}
        {(!sent || !chat.group) && (
          <button className="danger" onClick={run(() => deleteMessage(chat.id, message, false))}>
            {sent ? 'Nur für mich löschen' : 'Löschen'}
          </button>
        )}
      </Sheet>
    );
  }

  return (
    <Sheet title="Nachricht" onClose={onClose}>
      {sent && (
        <div className="emojis" role="group" aria-label="Reagieren">
          {EMOJIS.map((e) => (
            <button key={e} aria-pressed={!!message.reactions?.some((r) => r.mine && r.emoji === e)} onClick={run(() => react(chat.id, message, e))}>
              {e}
            </button>
          ))}
        </div>
      )}
      <div className="options">
        {sent && (
          <button onClick={run(() => updateChat(chat.id, { replyTo: message.id, editing: undefined }))}>
            Antworten
            <Icon name="reply" />
          </button>
        )}
        {words && (
          <button
            onClick={run(() =>
              void navigator.clipboard.writeText(words).then(
                () => showNotice('Kopiert.'),
                () => showNotice('Kopieren geht hier nicht.'),
              ),
            )}
          >
            Text kopieren
            <Icon name="copy" />
          </button>
        )}
        {words && (
          <button
            onClick={run(() => {
              saveTask(newTask(chat.id, words.replace(/\s+/g, ' ').slice(0, 200), undefined, message.id));
              showNotice('Als Aufgabe gespeichert.');
            })}
          >
            Als Aufgabe speichern
            <Icon name="check" />
          </button>
        )}
        {editable && (
          <button onClick={run(() => updateChat(chat.id, { editing: message.id, replyTo: undefined, draft: message.text }))}>
            Bearbeiten
            <Icon name="edit" />
          </button>
        )}
        {(!sent || message.mine || !chat.group) && (
          <button onClick={() => setDeleting(true)}>
            Löschen
            <Icon name="trash" />
          </button>
        )}
      </div>
    </Sheet>
  );
}
