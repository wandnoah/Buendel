import { useState } from 'react';
import type { Settings, Shortcut, State } from '../types.ts';
import { IN_PREVIEW } from '../ai/client.ts';
import { BUILT_IN, normalizeName } from '../commands.ts';
import { DEMO } from '../seed.ts';
import { newId } from '../id.ts';
import { AI_RULES } from '../networks/ai-rules.ts';
import { NETWORK_IDS, NETWORKS } from '../networks/index.ts';
import { removeShortcut, resetDemo, saveShortcut, update, useServer } from '../store.ts';
import { back, open } from '../navigation.ts';
import { PushSettings } from './PushSettings.tsx';
import { openTasks } from './Tasks.tsx';
import { TelegramSheet } from './TelegramSheet.tsx';
import { VaultSettings } from './VaultSettings.tsx';
import { Badge, Icon, Sheet } from './ui.tsx';

function ShortcutSheet({ shortcut, taken, onClose }: { shortcut: Shortcut | null; taken: string[]; onClose: () => void }) {
  const [name, setName] = useState(shortcut?.name ?? '');
  const [text, setText] = useState(shortcut?.text ?? '');
  const clean = normalizeName(name);
  const clash = taken.includes(clean);
  return (
    <Sheet title={shortcut ? 'Kürzel bearbeiten' : 'Neues Kürzel'} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          saveShortcut({ id: shortcut?.id ?? newId(), name: clean, text: text.trim() });
          onClose();
        }}
      >
        <label className="field">
          Kürzel
          <input id="shortcut-name" value={name} autoCapitalize="none" autoCorrect="off" placeholder="z. B. treffpunkt" maxLength={30} onChange={(e) => setName(e.target.value)} />
        </label>
        {clash && <p className="hint">/{clean} gibt es schon.</p>}
        <label className="field">
          Text
          <textarea id="shortcut-text" rows={4} value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <p className="hint">{'{name}'} wird durch den Vornamen ersetzt.</p>
        <button className="primary" disabled={!clean || clash || !text.trim()}>
          Speichern
        </button>
        {shortcut && (
          <button type="button" className="danger" onClick={() => { removeShortcut(shortcut.id); onClose(); }}>
            Löschen
          </button>
        )}
      </form>
    </Sheet>
  );
}

const hours = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

export function SettingsView({ state }: { state: State }) {
  const { settings, shortcuts } = state;
  const [editing, setEditing] = useState<Shortcut | 'new' | null>(null);
  const [resetting, setResetting] = useState(false);
  const [telegram, setTelegram] = useState(false);
  const server = useServer();
  const live = server.link === 'online' && server.telegram === 'ready';
  const set = (patch: Partial<Settings>) => update({ settings: { ...settings, ...patch } });

  return (
    <section className="pane">
      <header className="bar">
        <button className="round" onClick={back} aria-label="Zurück">
          <Icon name="back" />
        </button>
        <h1>Einstellungen</h1>
      </header>
      <div className="scroll page">
        <h2>Kürzel</h2>
        <ul className="list">
          {shortcuts.map((s) => (
            <li key={s.id}>
              <button onClick={() => setEditing(s)}>
                <span>
                  <strong>/{s.name}</strong>
                  <small>{s.text}</small>
                </span>
              </button>
            </li>
          ))}
          <li>
            <button onClick={() => setEditing('new')}>
              <strong>Neues Kürzel</strong>
              <Icon name="plus" />
            </button>
          </li>
        </ul>

        <h2>Netzwerke</h2>
        <ul className="list">
          {NETWORK_IDS.map((n) => (
            <li key={n}>
              <label>
                <Badge network={n} />
                <strong>{NETWORKS[n].label}</strong>
                <input
                  type="checkbox"
                  role="switch"
                  id={`network-${n}`}
                  checked={!settings.hidden.includes(n)}
                  onChange={(e) =>
                    set({ hidden: e.target.checked ? settings.hidden.filter((x) => x !== n) : [...settings.hidden, n] })
                  }
                />
              </label>
            </li>
          ))}
        </ul>
        <button className="primary connect" onClick={() => setTelegram(true)}>
          {live ? 'Telegram verwalten' : 'Telegram verbinden'}
        </button>
        {DEMO && !state.chats.some((c) => c.live) && <p className="hint">Alle Chats sind erfunden und es wird nichts verschickt.</p>}

        {!IN_PREVIEW && <PushSettings />}

        <h2>Aufgaben und Termine</h2>
        <ul className="list">
          <li>
            <button onClick={openTasks}>
              <strong>Offene Aufgaben</strong>
              <span className="value">{state.tasks.filter((t) => !t.done).length}</span>
            </button>
          </li>
          <li>
            <button onClick={() => open('termine')}>
              <strong>Eingetragene Termine</strong>
              <span className="value">{state.appointments.length}</span>
            </button>
          </li>
          <li>
            <label>
              <strong>Freie Zeiten ab</strong>
              <select id="day-start" value={settings.dayStart} onChange={(e) => set({ dayStart: +e.target.value })}>
                {hours(6, settings.dayEnd - 2).map((h) => <option key={h} value={h}>{h}:00</option>)}
              </select>
            </label>
          </li>
          <li>
            <label>
              <strong>Freie Zeiten bis</strong>
              <select id="day-end" value={settings.dayEnd} onChange={(e) => set({ dayEnd: +e.target.value })}>
                {hours(settings.dayStart + 2, 22).map((h) => <option key={h} value={h}>{h}:00</option>)}
              </select>
            </label>
          </li>
        </ul>

        <h2>KI</h2>
        <ul className="list ai-rules">
          {NETWORK_IDS.map((n) => {
            const rule = AI_RULES[n];
            const blocked = 'blocked' in rule;
            // Ein Schalter ohne Wirkung würde etwas vortäuschen
            const missing = !DEMO && n !== 'telegram';
            return (
              <li key={n}>
                <label>
                  <Badge network={n} />
                  <span>
                    <strong>{NETWORKS[n].label}</strong>
                    <small>{blocked ? rule.blocked : missing ? 'Noch nicht angebunden.' : rule.note}</small>
                  </span>
                  <input
                    type="checkbox"
                    role="switch"
                    id={`ai-${n}`}
                    disabled={blocked || missing}
                    checked={!blocked && !missing && settings.ai.includes(n)}
                    onChange={(e) => set({ ai: e.target.checked ? [...settings.ai, n] : settings.ai.filter((x) => x !== n) })}
                  />
                </label>
              </li>
            );
          })}
          <li>
            <label>
              <strong>Antworten automatisch vorbereiten</strong>
              <input type="checkbox" role="switch" id="auto-reply" checked={settings.autoReply} onChange={(e) => set({ autoReply: e.target.checked })} />
            </label>
          </li>
        </ul>
        <p className="hint">
          Die KI ist je Messenger zunächst aus. Eingeschaltet gehen bei neuen Nachrichten die letzten 30 des Chats und der Kontext an Claude. Das gilt auch, wenn du Vorschläge, eine Zusammenfassung oder Absprachen anforderst. Gesendet wird erst, was du freigibst.
        </p>

        <VaultSettings />

        <button className="danger" onClick={() => setResetting(true)}>
          Zurücksetzen
        </button>
      </div>

      {editing && (
        <ShortcutSheet
          shortcut={editing === 'new' ? null : editing}
          taken={[...BUILT_IN, ...shortcuts.filter((s) => s !== editing)].map((c) => c.name)}
          onClose={() => setEditing(null)}
        />
      )}
      {telegram && <TelegramSheet onClose={() => setTelegram(false)} />}
      {resetting && (
        <Sheet title="Zurücksetzen?" onClose={() => setResetting(false)}>
          <p>
            {!DEMO || state.chats.some((c) => c.live)
              ? 'Kürzel, Termine und Einstellungen gehen auf den Anfangszustand zurück. Chats, Aufgaben und Notizen bleiben.'
              : 'Alles, auch Aufgaben und Notizen, geht auf den Anfangszustand der Demo zurück.'}
          </p>
          <button className="primary" onClick={() => { resetDemo(); setResetting(false); }}>
            Zurücksetzen
          </button>
        </Sheet>
      )}
    </section>
  );
}
