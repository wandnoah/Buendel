import { useEffect, useState } from 'react';
import type { Folder } from '../ai/vault.ts';
import { useServer } from '../store.ts';
import { allowFolder, loadVault } from '../vault.ts';

/** Welche Obsidian-Ordner die KI für Antworten lesen darf. */
export function VaultSettings() {
  const { link } = useServer();
  const [folders, setFolders] = useState<Folder[] | null>();
  const [error, setError] = useState('');

  useEffect(() => {
    let current = true;
    loadVault().then(
      (v) => current && setFolders(v.folders),
      () => current && setFolders(undefined),
    );
    return () => void (current = false);
  }, [link]);

  async function change(folder: string, allowed: boolean) {
    setError('');
    try {
      setFolders((await allowFolder(folder, allowed)).folders);
    } catch {
      setError('Das wurde nicht gespeichert. Versuch es noch einmal.');
    }
  }

  if (folders === undefined) return null;
  return (
    <>
      <h2>Obsidian</h2>
      {folders?.length ? (
        <>
          <ul className="list">
            {folders.map((f) => (
              <li key={f.name}>
                <label>
                  <strong>{f.name || 'Ohne Ordner'}</strong>
                  <span className="value">{f.notes}</span>
                  <input type="checkbox" role="switch" checked={f.allowed} onChange={(e) => void change(f.name, e.target.checked)} />
                </label>
              </li>
            ))}
          </ul>
          {error && <p className="hint" role="alert">{error}</p>}
          <p className="hint">
            Aus eingeschalteten Ordnern sucht die App passende Notizen und die damit verknüpften. Höchstens fünf Auszüge gehen je Antwort an Claude. Deine Notizen werden nie verändert.
          </p>
        </>
      ) : (
        <p className="hint">{folders ? 'Im Vault liegen noch keine Notizen.' : 'Noch kein Vault eingerichtet. Wie das geht, steht in der README.'}</p>
      )}
    </>
  );
}
