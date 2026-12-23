import { useState } from 'react';
import { setAccessCode } from '../ai/client.ts';
import { checkCode } from '../server.ts';
import { reconnect } from '../store.ts';

/** Alles, was ohne gültigen Zugangscode zu sehen ist. */
export function Lock() {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <form
      className="lock"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError('');
        try {
          await checkCode(code.trim());
          setAccessCode(code.trim());
          reconnect();
        } catch (e) {
          setError(e instanceof Error ? e.message : 'Das hat nicht geklappt.');
          setBusy(false);
        }
      }}
    >
      <label className="field">
        Zugangscode
        <input id="access-code" type="password" autoComplete="current-password" autoCapitalize="none" value={code} onChange={(e) => setCode(e.target.value)} />
      </label>
      {error && <p role="alert">{error}</p>}
      <button className="primary" disabled={busy || !code.trim()}>
        {busy ? 'Einen Moment …' : 'Öffnen'}
      </button>
    </form>
  );
}
