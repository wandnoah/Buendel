import type { MouseEvent } from 'react';
import { retryDraft, useDrafting } from '../ai/autoreply.ts';
import { aiBarrier } from '../ai/consent.ts';
import type { Chat, State } from '../types.ts';
import { discardSuggestion, send, updateChat } from '../store.ts';
import { Icon } from './ui.tsx';

/** Entwurf, der genau zur letzten Nachricht passt. Ältere sind überholt. */
export function readyDraft(chat: Chat, state: State): string {
  const s = state.suggestions[chat.id];
  const last = chat.messages.at(-1);
  return state.settings.autoReply && !aiBarrier(chat, state.settings) && s && last && !last.mine && s.messageId === last.id ? s.text : '';
}

/** Aus welchen Obsidian-Notizen Angaben stammen, damit vor dem Freigeben klar ist, was hinausgeht. */
export const Sources = ({ titles }: { titles?: string[] }) =>
  titles?.length ? <small className="sources">Aus deinen Notizen: {titles.join(', ')}</small> : null;

const keepFocus = (e: MouseEvent) => e.preventDefault();

interface Props {
  chat: Chat;
  state: State;
  onEdit: (text: string) => void;
  onOthers: () => void;
  onConsent: () => void;
}

/** Vorbereitete Antwort zum Freigeben, Ändern oder Verwerfen. */
export function DraftCard({ chat, state, onEdit, onOthers, onConsent }: Props) {
  const last = chat.messages.at(-1);
  const status = useDrafting(chat.id, last?.id);
  if (!last || last.mine || !state.settings.autoReply) return null;

  const barrier = aiBarrier(chat, state.settings);
  if (barrier) {
    // Ausgeschaltet heißt auch: nicht ungefragt dafür werben
    if (barrier !== 'consent' || chat.aiConsent === false) return null;
    return (
      <div className="draft-note">
        <button className="link" onClick={onConsent}>
          Antworten hier automatisch vorbereiten
        </button>
        <button className="round" aria-label="Nicht mehr fragen" onClick={() => updateChat(chat.id, { aiConsent: false })}>
          <Icon name="close" />
        </button>
      </div>
    );
  }

  const text = readyDraft(chat, state);
  if (text) {
    return (
      <section className="draft" aria-label="Vorbereitete Antwort">
        <p>{text}</p>
        <Sources titles={state.suggestions[chat.id].sources} />
        <div>
          <button onMouseDown={keepFocus} onClick={() => onEdit(text)}>
            Ändern
          </button>
          <button onMouseDown={keepFocus} onClick={onOthers}>
            Andere
          </button>
          <button className="round" onMouseDown={keepFocus} aria-label="Verwerfen" onClick={() => discardSuggestion(chat.id, last.id)}>
            <Icon name="close" />
          </button>
          <button className="release" onMouseDown={keepFocus} onClick={() => send(chat.id, text)}>
            Freigeben
          </button>
        </div>
      </section>
    );
  }
  if (status === 'running') {
    return (
      <p className="draft-note busy" role="status">
        <Icon name="spark" />
        Antwort wird vorbereitet
      </p>
    );
  }
  if (status === 'failed') {
    return (
      <p className="draft-note">
        Keine Antwort vorbereitet.
        <button className="link" onClick={() => retryDraft(chat.id)}>
          Erneut versuchen
        </button>
      </p>
    );
  }
  return null;
}
