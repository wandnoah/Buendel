import { useEffect, useRef, useState } from 'react';
import { startAutoReply } from './ai/autoreply.ts';
import { getAccessCode } from './ai/client.ts';
import { renewPush, setBadge } from './push.ts';
import { useNotice, useServer, useStore, wakeSnoozed } from './store.ts';
import { useView } from './navigation.ts';
import { useSwipeBack } from './swipe.ts';
import { useVisibleViewport } from './viewport.ts';
import { Appointments } from './components/Appointments.tsx';
import { ChatView } from './components/ChatView.tsx';
import { Lock } from './components/Lock.tsx';
import { Inbox } from './components/Inbox.tsx';
import { TasksView } from './components/Tasks.tsx';
import { SettingsView } from './components/SettingsView.tsx';
import { Icon } from './components/ui.tsx';

/** Safari kann die Installation nicht selbst anbieten, deshalb der Hinweis. */
function InstallHint() {
  const [show, setShow] = useState(
    () =>
      import.meta.env.MODE === 'production' &&
      /iPhone/.test(navigator.userAgent) &&
      !matchMedia('(display-mode: standalone)').matches &&
      !localStorage.getItem('buendel.installHint'),
  );
  if (!show) return null;
  return (
    <div className="install">
      <p>Als App nutzen: Tippe auf „Teilen“ und dann auf „Zum Home-Bildschirm“.</p>
      <button className="round" aria-label="Hinweis schließen" onClick={() => { localStorage.setItem('buendel.installHint', '1'); setShow(false); }}>
        <Icon name="close" />
      </button>
    </div>
  );
}

export function App() {
  const { link } = useServer();
  useVisibleViewport();
  if (link === 'unauthorized') return <Lock />;
  // Erst zeigen, was hier steht, wenn klar ist, wer davor sitzt
  if (link === 'connecting' && !getAccessCode()) return null;
  return <Messenger />;
}

function Messenger() {
  const state = useStore();
  const view = useView();

  useEffect(startAutoReply, []);
  useEffect(() => {
    const tick = () => wakeSnoozed();
    tick();
    const timer = setInterval(tick, 30_000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, []);

  const { link } = useServer();
  useEffect(() => {
    if (link === 'online') renewPush().catch((e) => console.warn('Mitteilungen nicht erneuert', e));
  }, [link]);
  const unread = state.chats.filter((c) => c.live && c.unread && !c.muted && !c.archived).length;
  useEffect(() => setBadge(unread), [unread]);
  const notice = useNotice();

  const chat = view.startsWith('chat-') ? state.chats.find((c) => c.id === view.slice(5)) : undefined;
  const main = useRef<HTMLElement>(null);
  const swipe = useSwipeBack(main, chat?.id);
  const tab = view === 'termine' || view === 'einstellungen' || view === 'aufgaben' ? view : 'chats';

  return (
    <div className={`app ${chat ? 'in-chat' : ''}`}>
      <div className="side">
        {tab === 'chats' && (
          <Inbox state={state} selected={chat?.id}>
            <InstallHint />
          </Inbox>
        )}
        {tab === 'termine' && <Appointments state={state} />}
        {tab === 'aufgaben' && <TasksView state={state} />}
        {tab === 'einstellungen' && <SettingsView state={state} />}
      </div>
      <main ref={main} {...swipe.handlers}>{chat ? <ChatView key={chat.id} chat={chat} state={state} onBack={swipe.leave} /> : <p className="empty">Wähle links einen Chat aus.</p>}</main>
      {notice && <p className="notice" role="status">{notice}</p>}
    </div>
  );
}
