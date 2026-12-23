# Bündel

Messenger mit einem Posteingang für mehrere Netzwerke, KI-Antwortvorschlägen und /-Kürzeln. Gebaut als installierbare Web-App, zuerst fürs iPhone.

**Stand:** Prototyp. Telegram ist angebunden, im Alltag aber noch wenig erprobt. Ohne gültigen Zugangscode zeigt die App nur ein Eingabefeld dafür. Erfundene Chats zum Ausprobieren gibt es mit `npm run dev` und in der Vorschau (`npm run build:preview`).

Bündel ist ein inoffizielles, privates Projekt. Es nutzt die Telegram-API und ist damit Teil des Telegram-Ökosystems, wird aber von Telegram weder betrieben noch unterstützt.

## Die KI

Das Besondere an Bündel: Zu neuen Nachrichten liegt schon ein Antwortentwurf bereit. Er kennt den Verlauf des Chats und auf Wunsch passende Notizen aus deinem Obsidian-Vault. Verschickt wird nur, was du freigibst. Dazu kommen Zusammenfassungen je Kontakt, Aufgaben aus Absprachen und Sprachnachrichten als Text.

Anfangs ist die KI aus. Du schaltest sie in den Einstellungen je Messenger ein und bestätigst dann für jeden Chat, dass alle Beteiligten zugestimmt haben. Für Dienste, deren Regeln dagegen sprechen oder noch nicht geprüft sind, bleibt sie gesperrt.

## Bevor du es einrichtest

- **Eine Installation je Person.** Es gibt keine Benutzerkonten: Wer den Zugangscode kennt, liest und schreibt in deinen Chats.
- **Eigene Schlüssel.** Du brauchst eigene Zugangsdaten von Telegram und, wenn du die KI nutzen willst, eigene kostenpflichtige Schlüssel von Anthropic und OpenAI.
- **Unverschlüsselt gespeichert.** Zugangsdaten, Telegram-Sitzung und Sicherungen liegen im Klartext auf deinem Server. Wer dort Zugriff hat, hat Zugriff auf dein Telegram-Konto.
- **KI und Telegram.** Telegram [untersagt KI auf Chatdaten](https://core.telegram.org/api/terms). Ausnahmen [„können gewährt werden“](https://telegram.org/tos/content-licensing), wenn alle Beteiligten ausdrücklich zustimmen, zugesichert sind sie nicht. Ob die Zustimmungsabfrage der App dafür genügt, ist ungeklärt. Wer die KI für Telegram einschaltet, tut das auf eigenes Risiko.

## Starten

Benötigt Node 22.18 oder neuer und für Sprachnachrichten `ffmpeg`.

```sh
npm install
npm run build
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
npm start        # http://127.0.0.1:8787
```

Ohne Anmeldung läuft alles außer der KI. Der Server gibt nur Telegram-Chats an die KI; in den Testchats erscheinen statt eigener Vorschläge gekennzeichnete Beispiele. Beim Entwickeln `npm start` und `npm run dev` parallel laufen lassen.

| Variable | Bedeutung |
|---|---|
| `ACCESS_CODE` | Zugangscode für Chats und KI, mindestens 12 Zeichen, beim ersten Öffnen einzugeben. Nach zehn falschen Codes ist für die Adresse eine Minute Pause. Pflicht mit Telegram und sobald `HOST` nicht lokal ist. |
| `TELEGRAM_API_ID`, `TELEGRAM_API_HASH` | Eigene Zugangsdaten von [my.telegram.org](https://my.telegram.org) |
| `OPENAI_API_KEY` | Schlüssel von platform.openai.com für die Umwandlung von Sprachnachrichten in Text, optional |
| `TRANSCRIBE_MODEL` | Modell dafür, Standard `gpt-transcribe` |
| `DOMAIN` | Adresse der App; sie steht als Absender in Mitteilungen |
| `DATA_DIR` | Ordner für Telegram-Sitzung, KI-Stand, Mitschriften, Aufgaben und Notizen, Standard `data`. Wer die Datei hat, hat Zugriff auf das Konto. |
| `VAULT_DIR` | Ordner mit dem Obsidian-Vault, optional. Die App liest nur. |
| `DRAFTS_PER_DAY` | Höchstzahl automatischer Entwürfe je Tag, Standard 200. Schützt vor unbemerkten Kosten. |
| `HOST`, `PORT` | Standard `127.0.0.1` und `8787` |

Zum Installieren auf dem iPhone muss der Server über HTTPS erreichbar sein. Dann in Safari „Teilen“ und „Zum Home-Bildschirm“ wählen. Vorausgesetzt wird iOS 17.5.

## Auf einem Server betreiben

Gedacht für einen VPS mit Ubuntu 24.04. Gebraucht werden beim Einrichten 1,2 GB freier Arbeitsspeicher und 6 GB Platte, im Betrieb höchstens 768 MB. Als root:

```sh
apt-get update && apt-get install -y git
git clone https://github.com/wandnoah/Buendel.git /opt/buendel
/opt/buendel/deploy/install.sh --pruefen   # zeigt nur, was es vorfindet
/opt/buendel/deploy/install.sh
```

Das Skript fragt Domain und Zugangsdaten ab, startet die App und nennt am Ende Adresse und Zugangscode. Es passt sich dem Server an:

- Läuft schon ein Traefik in Docker, hängt sich die App über Labels dahinter und übernimmt dessen Eingang und Zertifikate. Sie öffnet keine Ports und ändert weder Traefik noch Firewall.
- Läuft ein anderer Webserver, lauscht die App nur auf `127.0.0.1`, und das Skript zeigt den nötigen Eintrag dafür.
- Sind die Ports 80 und 443 frei, bringt sie Caddy als eigenen Webserver mit. Docker wird nur installiert, wenn es fehlt.

Wieder entfernen: `deploy/uninstall.sh`, mit `--zeigen` nur als Vorschau.
Zugangsdaten liegen in `deploy/.env`, die Telegram-Sitzung im Docker-Volume `buendel_data`. Neue Version einspielen: `/opt/buendel/deploy/update.sh`.

Jede Nacht legt `deploy/backup.sh` eine Sicherung in `/var/backups/buendel` ab und behält die letzten 14. Sie enthält die Zugangsdaten. Gegen den Ausfall des Servers hilft sie nur, wenn man sie auch woandershin kopiert. Einspielen: `deploy/backup.sh zurueck DATEI`.

Ein Schlüssel lässt sich nachtragen: Zeile in `deploy/.env` ergänzen und `deploy/install.sh` noch einmal ausführen.

## Telegram

Nach dem Eintragen der Zugangsdaten in der App unter Einstellungen „Telegram verbinden“ wählen und mit Telefonnummer, Code und gegebenenfalls Passwort anmelden.

- Kanäle fehlen, weil Clients dort laut [API-Bedingungen](https://core.telegram.org/api/terms) gesponserte Nachrichten zeigen müssen.
- Dieselben Bedingungen beschränken KI auf Chatdaten. Die KI ist deshalb anfangs aus, wird in den Einstellungen je Messenger eingeschaltet und liest einen Chat erst, wenn man bestätigt, dass alle Beteiligten zugestimmt haben. Der Server setzt beides durch. Was für welchen Dienst gilt, steht mit Quellen in `src/networks/ai-rules.ts`; gesperrte Dienste lassen sich nicht einschalten.
- Lese- und Online-Status werden ehrlich gemeldet. Anpinnen, Archivieren und Zurückstellen gelten nur in dieser App.
- Inhalte zum einmaligen Ansehen bleiben in Telegram: Der Server lädt sie nicht, und weder KI noch Spracherkennung bekommen sie. Die App zeigt einen Hinweis mit Link dorthin.
- Standorte, Umfragen und Ähnliches erscheinen als Hinweis. Dateien sind beim Senden auf 50 MB begrenzt.

`node test/fake-server.ts` startet die gebaute App mit einem simulierten Konto.

## Obsidian

Der Vault liegt als Ordner auf dem Server, die App sieht ihn nur lesend. `deploy/obsidian.sh` richtet das ein:

- `obsidian.sh sync` mit Obsidian Sync, über das offizielle [obsidian-headless](https://www.npmjs.com/package/obsidian-headless). Es lädt nur herunter.
- `obsidian.sh kdrive` aus Infomaniak kDrive, über WebDAV mit rclone alle fünf Minuten. Aus dem kDrive wird nur gelesen. Es braucht ein [Anwendungspasswort](https://www.infomaniak.com/en/support/faq/2636/kdrive-synchronize-files-with-a-vps-via-webdav-and-rclone) und einen Tarif mit WebDAV; bei kSuite Free, kSuite Standard und my kSuite fehlt es.
- `obsidian.sh git URL` aus einem Git-Repository, alle fünf Minuten.
- `obsidian.sh ordner PFAD` für einen Ordner, der schon anders auf den Server kommt, etwa mit Syncthing. Die Dateien müssen für andere Nutzer lesbar sein.

Welche Ordner die KI verwenden darf, wird danach in der App unter Einstellungen festgelegt. Mit einem echten Vault ist noch keiner dieser Wege erprobt.

## Aufbau

- `server/telegram.ts`: Brücke zu Telegram. `src/protocol.ts` beschreibt, was Server und App austauschen, `src/sync.ts` gleicht den Stand ab.
- `src/networks/demo.ts`: Testdaten.
- `src/deadline.ts`: erkennt Fristen wie „bis Freitag“ ohne KI.
- `src/ai/prompts.ts`: Prompts und Prüfung der Antworten, von App-Vorschau und Server gemeinsam benutzt.
- `server/assistant.ts`: Entwürfe für echte Chats. `src/ai/sync.ts` gleicht Zustimmung, Kontext und Einstellungen mit der App ab. `src/ai/autoreply.ts`: Entwürfe in den Testchats.
- `src/ai/vault.ts`: findet Notizen zum Gespräch und die damit verknüpften. `server/vault.ts` liest den Vault.
- `server/transcriber.ts`: Sprachnachrichten in Text. `server/push.ts`: Mitteilungen. `server/audio.ts`: Tonformate für iPhone und Telegram.
- `server/userdata.ts` und `src/datasync.ts`: Aufgaben, Notizen und Kürzel auf allen Geräten.
- `src/commands.ts`, `src/slots.ts`: /-Menü und freie Termine.
- `server/app.ts`: liefert die App aus und fragt Claude. Der API-Schlüssel bleibt auf dem Server.
- `npm run build:preview`: alles in einer HTML-Datei, für die Vorschau als Claude-Artifact.

## Daten

Aufgaben, Notizen, Termine, Kürzel und eine Kopie der letzten Nachrichten liegen im Browser (`localStorage`). Aufgaben, Notizen, Termine und Kürzel speichert mit verbundenem Telegram zusätzlich der eigene Server. An Claude gehen die letzten 30 Nachrichten eines Chats und dessen Kontext: bei jeder neuen Nachricht, um eine Antwort vorzubereiten, und wenn jemand Vorschläge, eine Zusammenfassung oder Absprachen anfordert. Das Vorbereiten lässt sich in den Einstellungen abschalten. Gesendet wird nur, was jemand freigibt.

Sprachnachrichten gehen in Chats mit Zustimmung gleich nach dem Eintreffen an OpenAI und kommen als Text zurück, höchstens fünf Stunden Ton am Tag und von selbst nur bis 15 Minuten Länge. Der Text wird behandelt wie eine geschriebene Nachricht. Wird die Zustimmung zurückgenommen, löscht der Server ihn.

Mitteilungen laufen verschlüsselt über den Dienst des Browserherstellers, beim iPhone Apple. Ob der Text der Nachricht darin steht, ist je Gerät einstellbar.

Aus dem Obsidian-Vault gehen je Antwort höchstens fünf Auszüge mit zusammen höchstens 7.500 Zeichen an Claude, und nur aus Ordnern, die in den Einstellungen freigegeben sind. Neue Ordner sind gesperrt. Unter dem Entwurf steht, aus welchen Notizen die KI nach eigener Angabe geschöpft hat.

Für echte Chats erstellt der Server die Entwürfe, auch bei geschlossener App: in Einzelchats nach vier Sekunden Ruhe, in Gruppen nach einer Minute oder beim Öffnen. Einstellungen, Zustimmungen, Kontexte und Entwürfe liegen dafür in `DATA_DIR/assistant.json` und werden beim Abmelden von Telegram gelöscht. Ist die KI für Telegram aus oder fehlt die Zustimmung, lehnt der Server jede KI-Anfrage ab. In den Testchats liegen handgeschriebene Entwürfe.

## Noch offen

Weitere Netzwerke und Abgleich mit dem iPhone-Kalender. Echte Konten bei Telegram, OpenAI und Obsidian sowie Mitteilungen auf einem echten iPhone sind noch nicht erprobt.

## Lizenz und Marken

Bündel steht unter der [GNU Affero General Public License, Version 3](LICENSE). Wer eine veränderte Fassung weitergibt oder anderen über das Netz anbietet, muss ihnen den Quelltext dazu geben.

Die Schrift Hanken Grotesk steht unter einer eigenen Lizenz, siehe [src/fonts/LICENSE](src/fonts/LICENSE).

Namen und Logos von Telegram, WhatsApp, Signal, Instagram und anderen Diensten gehören ihren Inhabern. Bündel steht mit ihnen in keiner Verbindung.
