import { useState, type FormEvent, type ReactNode } from 'react';
import { IN_PREVIEW } from '../ai/client.ts';
import { post } from '../server.ts';
import { useServer } from '../store.ts';
import { Sheet } from './ui.tsx';

export function TelegramSheet({ onClose }: { onClose: () => void }) {
  const { link, telegram } = useServer();
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function call(path: string, body?: unknown) {
    setBusy(true);
    setError('');
    try {
      await post(`/api/telegram/${path}`, body);
      setValue('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Das hat nicht geklappt.');
    }
    setBusy(false);
  }

  const step = (path: string, body: () => unknown, field: ReactNode, action: string) => (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void call(path, body());
      }}
    >
      {field}
      {error && <p role="alert">{error}</p>}
      <button className="primary" disabled={busy || !value.trim()}>
        {busy ? 'Einen Moment …' : action}
      </button>
    </form>
  );
  const input = { value, disabled: busy, onChange: (e: { target: { value: string } }) => setValue(e.target.value) };
  const restart = (
    <button className="danger" disabled={busy} onClick={() => void call('cancel')}>
      Von vorn beginnen
    </button>
  );

  let body: ReactNode;
  if (IN_PREVIEW || link === 'none') {
    body = <p>Telegram braucht deinen eigenen Server. In dieser Vorschau gibt es nur erfundene Chats.</p>;
  } else if (link !== 'online' || telegram === 'connecting') {
    body = <p>Verbindung wird aufgebaut …</p>;
  } else if (telegram === 'unconfigured') {
    body = <p>Auf dem Server fehlen noch die API-ID und der API-Hash von my.telegram.org.</p>;
  } else if (telegram === 'signedOut') {
    body = step(
      'phone',
      () => ({ phone: value }),
      <label className="field">
        Telefonnummer deines Telegram-Kontos
        <input id="tg-phone" type="tel" autoComplete="tel" placeholder="+49 …" {...input} />
      </label>,
      'Code anfordern',
    );
  } else if (telegram === 'code') {
    body = (
      <>
        {step(
          'code',
          () => ({ code: value }),
          <label className="field">
            Code aus deiner Telegram-App
            <input id="tg-code" inputMode="numeric" autoComplete="one-time-code" {...input} />
          </label>,
          'Weiter',
        )}
        {restart}
      </>
    );
  } else if (telegram === 'password') {
    body = (
      <>
        {step(
          'password',
          () => ({ password: value }),
          <label className="field">
            Passwort der Zwei-Faktor-Anmeldung
            <input id="tg-password" type="password" autoComplete="off" {...input} />
          </label>,
          'Anmelden',
        )}
        {restart}
      </>
    );
  } else {
    body = (
      <>
        <p>Telegram ist verbunden. Du siehst private Chats und Gruppen, aber keine Kanäle.</p>
        {error && <p role="alert">{error}</p>}
        <button className="danger" disabled={busy} onClick={() => void call('logout')}>
          Abmelden
        </button>
      </>
    );
  }
  return (
    <Sheet title="Telegram" onClose={onClose}>
      {body}
    </Sheet>
  );
}
