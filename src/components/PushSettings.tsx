import { useEffect, useState } from 'react';
import { disablePush, enablePush, pushState, setPreview, showsPreview, type PushState } from '../push.ts';

const HINTS: Partial<Record<PushState, string>> = {
  install: 'Mitteilungen gibt es, sobald die App auf dem Home-Bildschirm liegt. Tippe in Safari auf „Teilen“ und dann auf „Zum Home-Bildschirm“, und öffne sie von dort.',
  unsupported: 'Dieser Browser kann keine Mitteilungen empfangen.',
  denied: 'Mitteilungen sind für diese App gesperrt. Erlaube sie in den iPhone-Einstellungen unter Mitteilungen.',
};

export function PushSettings() {
  const [state, setState] = useState<PushState>();
  const [busy, setBusy] = useState(false);
  const [preview, setShown] = useState(showsPreview);
  const [error, setError] = useState('');
  useEffect(() => void pushState().then(setState), []);
  if (!state) return null;

  async function run(fn: () => Promise<PushState | void>) {
    setBusy(true);
    setError('');
    try {
      setState((await fn()) ?? state);
    } catch (e) {
      setError(e instanceof Error && e.name === 'ServerError' ? e.message : 'Das hat nicht geklappt. Prüfe die Verbindung und versuch es noch einmal.');
    }
    setBusy(false);
  }

  return (
    <>
      <h2>Mitteilungen</h2>
      {(state === 'on' || state === 'off') && (
        <ul className="list">
          <li>
            <label>
              <strong>Bei neuen Nachrichten</strong>
              <input type="checkbox" role="switch" id="push" disabled={busy} checked={state === 'on'} onChange={(e) => void run(e.target.checked ? enablePush : disablePush)} />
            </label>
          </li>
          {state === 'on' && (
            <li>
              <label>
                <strong>Text anzeigen</strong>
                <input
                  type="checkbox"
                  role="switch"
                  id="push-preview"
                  checked={preview}
                  onChange={(e) => {
                    setShown(e.target.checked);
                    void run(() => setPreview(e.target.checked));
                  }}
                />
              </label>
            </li>
          )}
        </ul>
      )}
      {error && <p role="alert">{error}</p>}
      <p className="hint">{HINTS[state] ?? 'Sie kommen, solange die App nirgends offen ist. Stummgeschaltete Chats bleiben still.'}</p>
    </>
  );
}
