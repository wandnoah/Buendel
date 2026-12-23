// App mit simuliertem Telegram-Konto, zum Ausprobieren ohne Zugangsdaten: node test/fake-server.ts
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createAsk } from '../server/ai.ts';
import { createApp } from '../server/app.ts';
import { Assistant } from '../server/assistant.ts';
import { Push } from '../server/push.ts';
import { TelegramBridge } from '../server/telegram.ts';
import { openAi, Transcriber } from '../server/transcriber.ts';
import { UserData } from '../server/userdata.ts';
import { Vault } from '../server/vault.ts';
import type { AiRequest } from '../src/ai/prompts.ts';
import type { Excerpt } from '../src/ai/vault.ts';
import { fakeTelegram, photo, voice } from './fake-telegram.ts';

const fake = fakeTelegram();
const telegram = new TelegramBridge(fake.client);
await telegram.start();
let calls = 0;
const vaultDir = mkdtempSync(join(tmpdir(), 'buendel-vault-'));
const NOTES = {
  'Kunden/Anna Beispiel.md': 'Projekt: [[Umbau Lager]]',
  'Projekte/Umbau Lager.md': 'Das Angebot geht am Donnerstag raus.',
  'Privat/Anna Beispiel privat.md': 'Geheim: Anna Beispiel, Angebot, Freitag.',
};
for (const [path, text] of Object.entries(NOTES)) {
  mkdirSync(dirname(join(vaultDir, path)), { recursive: true });
  writeFileSync(join(vaultDir, path), text);
}
const vault = new Vault(vaultDir, join(vaultDir, '.freigaben.json'));

const ai = async ({ task, messages, context }: AiRequest, notes: Excerpt[]) => {
  await new Promise((r) => setTimeout(r, 700));
  console.log(`KI ${++calls} ${task} ${messages.length} ${JSON.stringify(context)} [${notes.map((n) => n.title).join(', ')}]`);
  const sources = [...notes.map((n) => n.title), 'Erfundene Quelle'];
  const last = messages.at(-1)!.text;
  if (task === 'draft') return { reply: last === 'Danke!' ? '' : `Entwurf zu: ${last}`, context: `Anna wartet auf das Angebot. (${calls})`, sources };
  if (task === 'notes') return { company: '', agreements: [], tasks: [] };
  return { suggestions: ['Eins', 'Zwei', 'Drei'], sources, summary: 'Kurz gesagt.' };
};
const ask = createAsk(vault, ai);
// Mit eigenem Schlüssel lässt sich die echte Erkennung ausprobieren
const recognize = process.env.OPENAI_API_KEY ? openAi(process.env.OPENAI_API_KEY) : async () => (await new Promise((r) => setTimeout(r, 500)), 'Ich schaffe es am Montag um zehn. Passt dir das?');
const transcriber = new Transcriber({ telegram, recognize, file: join(vaultDir, '.mitschriften.json') });
const push = new Push({ telegram, file: join(vaultDir, '.push.json'), subject: 'https://localhost' });
const data = new UserData(join(vaultDir, '.daten.json'));
const assistant = new Assistant({ telegram, transcriber, ask, file: join(vaultDir, '.assistent.json') });
createApp({ code: 'demo-zugangscode', telegram, ask, assistant, transcriber, push, data, vault }).listen(8788, '127.0.0.1', () =>
  console.log('http://127.0.0.1:8788, Zugangscode demo-zugangscode, Code 12345, Passwort geheim'),
);

process.stdin.on('data', (line) => {
  const text = line.toString().trim();
  if (text === 'kaputt') fake.state.failSend = true;
  else if (text === 'heil') fake.state.failSend = false;
  else if (text === 'foto') fake.receive('anna', 'Schau mal', photo());
  else if (text === 'einmal') fake.receive('anna', '', photo({ ttlSeconds: 2147483647 }));
  else if (text === 'sprache') fake.receive('anna', '', voice());
  else if (text) fake.receive('anna', text);
});
