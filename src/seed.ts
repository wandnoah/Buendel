import type { Appointment, Chat, Message, Settings, Shortcut, State, Suggestion } from './types.ts';
import { startOfDay } from './slots.ts';

const MIN = 60_000;
const H = 60 * MIN;
const D = 24 * H;

export const DEFAULT_SHORTCUTS: Shortcut[] = [
  { id: 's1', name: 'danke', text: 'Danke dir, {name}! Ich melde mich, sobald ich mehr weiß.' },
  { id: 's2', name: 'später', text: 'Hi {name}, ich bin gerade unterwegs und antworte dir heute Abend in Ruhe.' },
  { id: 's3', name: 'adresse', text: 'Meine Adresse: Musterstraße 1, 12345 Musterstadt' },
];

/** Von Hand geschriebene Entwürfe, damit in den Testchats schon beim Öffnen einer bereitliegt. */
const EXAMPLES: Record<string, { context: string; reply: Omit<Suggestion, 'messageId'> }> = {
  mara: {
    context: 'Deine Präsentation lief gut. Mara möchte diese Woche mit dir Kaffee trinken und richtet sich nach dir. Ein Termin ist noch offen.',
    reply: { text: 'Ja, sehr gern! Ich schau kurz in den Kalender und sag dir, welcher Tag passt.' },
  },
  weber: {
    context: 'Dr. Katrin Weber hat dir die Eckdaten zum Projekt geschickt. Offen ist deine Rückmeldung zum Angebot; Weber Planung möchte bis Freitag entscheiden.',
    reply: {
      text: 'Guten Tag Frau Dr. Weber, das Angebot habe ich geprüft und es passt inhaltlich. Lässt sich der Zeitplan für Bauabschnitt 2 bis Ende März halten?',
      sources: ['Neubau Hafenstraße'],
    },
  },
  wg: {
    context: 'Der Heizungsmonteur kommt morgen zwischen 8 und 12, Jonas und Pia sind nicht da. Die Spülmaschine ist wieder kaputt.',
    reply: { text: 'Ja, schreib ihm gern. Wegen morgen schaue ich, ob ich zu Hause sein kann, und sag euch Bescheid.' },
  },
  leo: {
    context: 'Leo hat Konzertkarten besorgt, Stehplätze, Einlass um 19 Uhr. Du schuldest Leo 42 Euro, es eilt nicht. Vorher wollt ihr essen gehen, die Uhrzeit ist offen.',
    reply: { text: 'Essen vorher klingt super! Treffen wir uns gegen halb sechs?' },
  },
  studio: {
    context: 'Anfrage für ein Fotoshooting. Das Studio möchte wissen, wie viele Personen kommen und wann es stattfinden soll.',
    reply: { text: 'Hallo! Wir sind 6 Personen und hätten gern einen Vormittag in der zweiten Januarhälfte. Habt ihr da etwas frei?', sources: ['Fotoshooting Team'] },
  },
  mama: {
    context: 'Essen am Sonntag um 13 Uhr, du sollst nichts mitbringen.',
    reply: { text: '13 Uhr passt, bis Sonntag! ❤️' },
  },
  // Leerer Text: Hier braucht es keine Antwort
  verein: { context: 'Vorbereitung des Sommerfests. Getränke sind bestellt, die Bierbänke werden am Samstag um neun abgeholt.', reply: { text: '' } },
  werkstatt: { context: 'Dein Fahrrad ist repariert und kann bis 18 Uhr abgeholt werden.', reply: { text: '' } },
};

/** Testchats gibt es in der Vorschau und beim Entwickeln, nie in der ausgelieferten App. */
export const DEMO = import.meta.env.MODE !== 'production';

/** KI ist zu Beginn überall aus. Nur die Testchats zeigen sie gleich. */
const SETTINGS: Settings = { tone: 'locker', autoReply: true, ai: DEMO ? ['telegram', 'signal', 'sms'] : [], dayStart: 9, dayEnd: 17, hidden: [] };

const blank = (): State => ({
  chats: [], appointments: [], shortcuts: DEFAULT_SHORTCUTS, settings: SETTINGS, tasks: [], contacts: {}, suggestions: {}, synced: {},
});

/** Anfangszustand der App. */
export const initial = (): State => (DEMO ? seed() : blank());

/** Erfundene Testdaten, relativ zu `now`, damit die Demo immer aktuell wirkt. */
export function seed(now = Date.now()): State {
  let n = 0;
  const msg = (ago: number, text: string, from?: string | true, extra: Partial<Message> = {}): Message => ({
    ...extra,
    id: `m${n++}`,
    mine: from === true,
    text,
    at: now - ago,
    author: typeof from === 'string' ? from : undefined,
  });
  const chat = (c: Pick<Chat, 'id' | 'name' | 'network' | 'messages'> & Partial<Chat>): Chat => ({
    unread: 0,
    photo: 'demo',
    draft: '',
    ...c,
  });

  const at = (day: number, hour: number, minute = 0) => {
    const d = new Date(startOfDay(now, day));
    // Wochenenden überspringen, damit die Demo-Termine in der Arbeitszeit liegen
    while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
    d.setHours(hour, minute);
    return d.getTime();
  };
  const appointments: Appointment[] = [
    { id: 'a1', title: 'Teamrunde', start: at(1, 9, 30), minutes: 60 },
    { id: 'a2', title: 'Zahnarzt', start: at(2, 14), minutes: 90 },
    { id: 'a3', title: 'Mittagessen mit Leo', start: at(3, 12), minutes: 60, chatId: 'leo' },
  ];

  const chats = [
      chat({
        id: 'mara',
        name: 'Mara Lindner',
        network: 'whatsapp',
        pinned: true,
        unread: 2,
        messages: [
          msg(D + 3 * H, 'Hey! Wie lief die Präsentation?'),
          msg(D + 2 * H, 'Richtig gut, die wollen weitermachen 🎉', true),
          msg(D + 2 * H - 4 * MIN, 'Wusste ich doch!'),
          msg(14 * MIN, 'Sag mal, wollen wir uns diese Woche noch auf einen Kaffee treffen?'),
          msg(12 * MIN, 'Ich könnte an den meisten Tagen, sag einfach, was dir passt.'),
        ],
      }),
      chat({
        id: 'weber',
        pinned: true,
        name: 'Dr. Katrin Weber',
        network: 'signal',
        unread: 1,
        messages: [
          msg(2 * D, 'Guten Tag, anbei wie besprochen die Eckdaten zum Projekt.'),
          msg(2 * D - 30 * MIN, 'Vielen Dank, ich schaue es mir an.', true),
          msg(48 * MIN, 'Konnten Sie das Angebot schon prüfen? Wir würden gern bis Freitag eine Entscheidung treffen.'),
        ],
      }),
      chat({
        id: 'wg',
        name: 'WG Lindenhof',
        pinned: true,
        network: 'whatsapp',
        group: true,
        unread: 3,
        messages: [
          msg(5 * H, 'Der Heizungsmonteur kommt morgen zwischen 8 und 12.', 'Jonas'),
          msg(4.6 * H, 'Ich bin leider ab 9 weg', 'Pia'),
          msg(4.5 * H, 'Ich auch 🙈 Kann jemand anders aufmachen?', 'Jonas'),
          msg(2 * H, 'Außerdem ist die Spülmaschine wieder kaputt. Soll ich den Vermieter anschreiben?', 'Pia'),
        ],
      }),
      chat({
        id: 'leo',
        name: 'Leo Brandt',
        network: 'telegram',
        messages: [
          msg(7 * H, 'Ich hab die Karten fürs Konzert 🤘'),
          msg(6.8 * H, 'Stark! Was bekommst du von mir?', true),
          msg(6.7 * H, '42 Euro, hat aber Zeit', undefined, { reactions: [{ emoji: '👍', count: 1, mine: true }] }),
          msg(5.2 * H, '', undefined, { media: { kind: 'photo', name: 'karten.svg', width: 1200, height: 800, preview: true } }),
          msg(5.1 * H, '', undefined, {
            media: { kind: 'voice', name: 'demo.wav', duration: 14, waveform: Array.from({ length: 100 }, (_, i) => Math.round(8 + 11 * Math.abs(Math.sin(i / 4) * Math.cos(i / 11)) + (i % 5) * 2)) },
            transcript: { status: 'done', text: 'Hey, ich bin gerade noch unterwegs. Also, das sind Stehplätze, Einlass ist um 19 Uhr. Lass uns vorher noch etwas essen gehen. Wann würde es dir denn passen?' },
          }),
        ],
      }),
      chat({
        id: 'studio',
        name: 'studio.nordlicht',
        network: 'instagram',
        unread: 1,
        messages: [
          msg(27 * H, 'Hallo! Wir haben deine Anfrage zum Fotoshooting gesehen. Wie viele Personen seid ihr und wann soll es stattfinden?'),
        ],
      }),
      chat({
        id: 'mama',
        name: 'Mama',
        pinned: true,
        network: 'sms',
        messages: [
          msg(2 * D + 4 * H, 'Kommst du am Sonntag zum Essen?'),
          msg(2 * D + 3 * H, 'Ja, gern! Soll ich was mitbringen?', true),
          msg(2 * D + 2 * H, 'Nur gute Laune. 13 Uhr?'),
        ],
      }),
      chat({ id: 'verein', name: 'Orga Sommerfest', network: 'whatsapp', group: true, muted: true, messages: [msg(30 * H, 'Die Getränke sind bestellt, die Bierbänke holen wir am Samstag um neun ab.', 'Tim')] }),
      chat({ id: 'nele', name: 'Nele Arendt', network: 'signal', messages: [msg(2 * D, 'Alles klar, dann bis Donnerstag!', true)] }),
      chat({ id: 'ole', name: 'Ole Petersen', network: 'telegram', messages: [msg(3 * D, 'Ich hab dir die Bilder vom Umbau hochgeladen. Sag Bescheid, falls der Link nicht geht.', true)] }),
      chat({ id: 'werkstatt', name: 'Werkstatt Brenner', network: 'sms', messages: [msg(4 * D, 'Ihr Fahrrad ist fertig und kann abgeholt werden. Wir haben bis 18 Uhr geöffnet.')] }),
      chat({ id: 'jana', name: 'Jana Vogt', network: 'whatsapp', messages: [msg(6 * D, 'Danke dir, das hat super geklappt!', true)] }),
  ];

  return {
    chats,
    appointments,
    shortcuts: DEFAULT_SHORTCUTS,
    settings: SETTINGS,
    tasks: [
      { id: 't1', text: 'Leo 42 Euro für die Konzertkarte geben', done: false, createdAt: now - 6 * H, chatId: 'leo' },
    ],
    demo: 4,
    synced: {},
    suggestions: Object.fromEntries(
      chats.flatMap((c) => (EXAMPLES[c.id] ? [[c.id, { ...EXAMPLES[c.id].reply, messageId: c.messages.at(-1)!.id }]] : [])),
    ),
    contacts: Object.fromEntries(
      Object.entries(EXAMPLES).map(([id, { context }]) => [id, { context, company: id === 'weber' ? 'Weber Planung GmbH' : undefined, phone: id === 'weber' ? '+49 171 3920012' : undefined }]),
    ),
  };
}
