import { fileURLToPath } from 'node:url';
import { createAsk } from './ai.ts';
import { createApp } from './app.ts';
import { Assistant } from './assistant.ts';
import { Push } from './push.ts';
import { createTelegramClient, TelegramBridge } from './telegram.ts';
import { openAi, Transcriber } from './transcriber.ts';
import { UserData } from './userdata.ts';
import { Vault } from './vault.ts';

const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? '127.0.0.1';
const CODE = process.env.ACCESS_CODE ?? '';
const API_ID = Number(process.env.TELEGRAM_API_ID ?? 0);
const API_HASH = process.env.TELEGRAM_API_HASH ?? '';
const DATA = process.env.DATA_DIR ?? fileURLToPath(new URL('../data', import.meta.url));

const isLocal = ['127.0.0.1', 'localhost', '::1'].includes(HOST);
const useTelegram = API_ID > 0 && API_HASH !== '';
if (CODE.length < 12 && (!isLocal || useTelegram)) {
  console.error('ACCESS_CODE fehlt oder ist kürzer als 12 Zeichen. Er schützt deine Chats und deine KI-Anfragen.');
  process.exit(1);
}

const client = useTelegram ? createTelegramClient(API_ID, API_HASH, `${DATA}/telegram.session`) : null;
const telegram = new TelegramBridge(client);

const vault = process.env.VAULT_DIR ? new Vault(process.env.VAULT_DIR, `${DATA}/vault-folders.json`) : null;

const ask = createAsk(vault);
const perDay = Number(process.env.DRAFTS_PER_DAY || 200);
const recognize = process.env.OPENAI_API_KEY ? openAi(process.env.OPENAI_API_KEY, process.env.TRANSCRIBE_MODEL || undefined) : null;
const transcriber = new Transcriber({ telegram, recognize, file: `${DATA}/transcripts.json` });
// Die Mitteilungsdienste wollen eine Adresse für Rückfragen; die der App genügt
const subject = process.env.DOMAIN ? `https://${process.env.DOMAIN}` : 'https://localhost';
const push = new Push({ telegram, file: `${DATA}/push.json`, subject });
const data = new UserData(`${DATA}/userdata.json`);
const assistant = new Assistant({ telegram, ask, transcriber, file: `${DATA}/assistant.json`, perDay });

createApp({ code: CODE, telegram, ask, assistant, transcriber, push, data, vault }).listen(PORT, HOST, () => console.log(`Bündel läuft auf http://${HOST}:${PORT}`));

telegram.start().catch((e: unknown) => {
  console.error('Telegram nicht erreichbar:', e instanceof Error ? e.message : e);
  process.exitCode = 1;
  process.exit();
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    // Erst alles sichern; Docker wartet zehn Sekunden, bevor es den Prozess beendet
    const saved = Promise.all([assistant, transcriber, push, data].map((x) => x.flush()));
    void Promise.allSettled([saved, client?.destroy()]).finally(() => process.exit());
  });
}
