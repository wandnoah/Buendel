import type { IncomingMessage } from 'node:http';
import { isIPv6 } from 'node:net';

const MAX_FAILURES = 10;
const PAUSE_MS = 60_000;
const MAX_ENTRIES = 10_000;

const isProxy = (address: string) => /^(::ffff:)?(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)|^::1$|^f[cd]/i.test(address);

/** Wer fragt. Davor sitzt ein Webserver; nur was er selbst angehängt hat, ist glaubwürdig, also der letzte Eintrag. */
export function clientOf(req: IncomingMessage): string {
  const direct = req.socket.remoteAddress ?? '';
  const forwarded = isProxy(direct) ? [req.headers['x-forwarded-for']].flat().at(-1)?.split(',').at(-1)?.trim() : undefined;
  const address = forwarded || direct;
  // Ein Anschluss hat bei IPv6 ein ganzes Netz für sich
  if (isIPv6(address) && !address.startsWith('::')) return address.split(':').slice(0, 4).join(':');
  return address;
}

/** Bremst das Raten von Zugangscodes: Nach zehn falschen innerhalb einer Minute ist eine Minute Pause. */
export class Attempts {
  readonly #failures = new Map<string, { count: number; until: number }>();

  blocked(client: string, now = Date.now()) {
    const f = this.#failures.get(client);
    return !!f && f.count >= MAX_FAILURES && f.until > now;
  }

  fail(client: string, now = Date.now()) {
    const old = this.#failures.get(client);
    const count = old && old.until > now ? old.count + 1 : 1;
    this.#failures.delete(client);
    this.#failures.set(client, { count, until: now + PAUSE_MS });
    if (this.#failures.size > MAX_ENTRIES) this.#failures.delete(this.#failures.keys().next().value!);
  }
}
