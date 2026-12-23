import { useState } from 'react';
import { markRead, revokeAi, setArchived, setMuted, setOpenChat, togglePin, updateChat } from '../store.ts';
import type { Chat } from '../types.ts';
import { SnoozeSheet } from './SnoozeSheet.tsx';
import { Icon, Sheet } from './ui.tsx';

interface Props {
  chat: Chat;
  onClose: () => void;
  /** Nur im geöffneten Chat: zurück zur Liste. */
  onLeave?: () => void;
}

/** Was sich mit einem ganzen Chat tun lässt, aus der Liste wie aus dem Chat heraus. */
export function ChatMenu({ chat, onClose, onLeave }: Props) {
  const [snooze, setSnooze] = useState(false);
  if (snooze) return <SnoozeSheet chat={chat} onClose={onClose} onDone={onLeave} />;

  const act = (run: () => void, leave = false) => () => {
    onClose();
    run();
    if (leave) onLeave?.();
  };
  const markUnread = () => {
    if (onLeave) setOpenChat(null);
    updateChat(chat.id, { unread: 1 });
  };
  const away = !!(chat.archived || chat.snoozedUntil);

  return (
    <Sheet title={chat.name} onClose={onClose}>
      <div className="options">
        <button onClick={act(() => togglePin(chat))}>
          {chat.pinned ? 'Aus den Favoriten nehmen' : 'Zu den Favoriten'}
          <Icon name="star" />
        </button>
        <button onClick={() => setSnooze(true)}>
          Später erinnern
          <Icon name="clock" />
        </button>
        <button onClick={act(() => setMuted(chat.id, !chat.muted))}>
          {chat.muted ? 'Mitteilungen einschalten' : 'Stummschalten'}
          <Icon name="mute" />
        </button>
        {chat.aiConsent && (
          <button onClick={act(() => revokeAi(chat.id))}>
            KI für diesen Chat sperren
            <Icon name="spark" />
          </button>
        )}
        {chat.unread && !onLeave ? (
          <button onClick={act(() => markRead(chat.id))}>
            Als gelesen markieren
            <Icon name="check" />
          </button>
        ) : (
          <button onClick={act(markUnread, true)}>
            Als ungelesen markieren
            <Icon name="unread" />
          </button>
        )}
        <button onClick={act(() => setArchived(chat, !away), true)}>
          {away ? 'In den Posteingang holen' : 'Archivieren'}
          <Icon name="archive" />
        </button>
      </div>
    </Sheet>
  );
}
