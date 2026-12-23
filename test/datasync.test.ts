import { describe, expect, it } from 'vitest';
import { applyRecords, pendingRecords, toRecords } from '../src/datasync.ts';
import { seed } from '../src/seed.ts';
import type { State, Task } from '../src/types.ts';

const task = (id: string, text = id): Task => ({ id, text, done: false, createdAt: 1 });
const start = (tasks: Task[] = []): State => ({ ...seed(), tasks });
/** Spielt den Server: übernimmt, was das Gerät meldet. */
const push = (server: Record<string, unknown>, s: State) => {
  for (const [k, v] of Object.entries(pendingRecords(s))) if (v === null) delete server[k]; else server[k] = v;
  return applyRecords(s, server, true);
};

describe('Aufgaben und Notizen auf mehreren Geräten', () => {
  it('meldet Testkontakte nicht an den Server', () => {
    expect(Object.keys(toRecords(start())).filter((k) => /^(contact|flags):/.test(k))).toEqual([]);
  });
  it('führt Änderungen beider Seiten zusammen und löscht überall', () => {
    const server: Record<string, unknown> = {};
    let a = push(server, start([task('eins'), task('zwei')]));
    expect(pendingRecords(a)).toEqual({});
    let b = applyRecords(start(), server, true);
    expect(b.tasks.map((t) => t.id)).toEqual(['eins', 'zwei']);
    a = push(server, { ...a, tasks: a.tasks.filter((t) => t.id !== 'eins') });
    b = applyRecords({ ...b, tasks: [...b.tasks, task('drei')] }, server, true);
    expect(b.tasks.map((t) => t.id)).toEqual(['zwei', 'drei']);
    b = push(server, b);
    expect(applyRecords(a, server, true).tasks.map((t) => t.id)).toEqual(['zwei', 'drei']);
  });
  it('behält die eigene Änderung, wenn beide Seiten dasselbe geändert haben', () => {
    const server: Record<string, unknown> = {};
    const a = push(server, start([task('eins')]));
    server['task:eins'] = task('eins', 'vom Server');
    const merged = applyRecords({ ...a, tasks: [task('eins', 'von hier')] }, server, true);
    expect(merged.tasks[0].text).toBe('von hier');
    expect(pendingRecords(merged)).toHaveProperty('task:eins.text', 'von hier');
  });
  it('füllt einen neu aufgesetzten Server wieder auf', () => {
    const a = push({}, start([task('eins')]));
    const again = applyRecords(a, {}, true);
    expect(again.tasks).toHaveLength(1);
    expect(pendingRecords(again)).toHaveProperty('task:eins');
  });
});
