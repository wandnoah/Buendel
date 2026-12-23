import { useState } from 'react';
import type { State, Task } from '../types.ts';
import { dueLabel, fromDateInput, toDateInput } from '../deadline.ts';
import { back, open } from '../navigation.ts';
import { startOfDay } from '../slots.ts';
import { removeTask, saveTask } from '../store.ts';
import { Icon, Sheet } from './ui.tsx';

export const byDue = (a: Task, b: Task) => (a.due ?? Infinity) - (b.due ?? Infinity) || a.createdAt - b.createdAt;

export function TaskSheet({ task, onClose }: { task: Task; onClose: () => void }) {
  const [text, setText] = useState(task.text);
  const [due, setDue] = useState(toDateInput(task.due));
  return (
    <Sheet title="Aufgabe" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          saveTask({ ...task, text: text.trim(), due: fromDateInput(due) });
          onClose();
        }}
      >
        <label className="field">
          Was ist zu tun?
          <textarea id="task-text" rows={2} value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <label className="field">
          Frist
          <input id="task-due" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
        </label>
        <button className="primary" disabled={!text.trim()}>
          Speichern
        </button>
        <button type="button" className="danger" onClick={() => { removeTask(task.id); onClose(); }}>
          {text.trim() ? 'Löschen' : 'Verwerfen'}
        </button>
      </form>
    </Sheet>
  );
}

export function TaskList({ tasks, onEdit, contact }: { tasks: Task[]; onEdit: (t: Task) => void; contact?: (t: Task) => string | undefined }) {
  return (
    <ul className="tasks">
      {tasks.map((t) => (
        <li key={t.id} className={t.done ? 'done' : ''}>
          <input type="checkbox" id={`task-${t.id}`} checked={t.done} aria-label={`${t.text} erledigt`} onChange={() => saveTask({ ...t, done: !t.done })} />
          <button onClick={() => onEdit(t)}>
            {t.text}
            <small className={!t.done && t.due !== undefined && t.due < startOfDay(Date.now()) ? 'late' : ''}>
              {[contact?.(t), t.due !== undefined && dueLabel(t.due)].filter(Boolean).join(' · ')}
            </small>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function TasksView({ state }: { state: State }) {
  const [editing, setEditing] = useState<Task | null>(null);
  const name = (t: Task) => state.chats.find((c) => c.id === t.chatId)?.name;
  const todo = state.tasks.filter((t) => !t.done).sort(byDue);
  const done = state.tasks.filter((t) => t.done).sort((a, b) => b.createdAt - a.createdAt);
  return (
    <section className="pane">
      <header className="bar">
        <button className="round" onClick={back} aria-label="Zurück">
          <Icon name="back" />
        </button>
        <h1>Aufgaben</h1>
      </header>
      <div className="scroll page">
        <TaskList tasks={todo} onEdit={setEditing} contact={name} />
        {!todo.length && <p className="empty">Nichts offen. Nennt jemand im Chat eine Frist, kannst du sie dort mit einem Tipp übernehmen.</p>}
        {done.length > 0 && (
          <>
            <h2>Erledigt</h2>
            <TaskList tasks={done} onEdit={setEditing} contact={name} />
          </>
        )}
      </div>
      {editing && <TaskSheet task={editing} onClose={() => setEditing(null)} />}
    </section>
  );
}

export const openTasks = () => open('aufgaben');
