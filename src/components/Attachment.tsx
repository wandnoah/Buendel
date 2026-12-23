import { useEffect, useRef, useState } from 'react';
import type { Chat, Message } from '../types.ts';
import { aiBarrier } from '../ai/consent.ts';
import { loadMedia, saveFile } from '../media.ts';
import { isSpoken, mediaLabel } from '../message.ts';
import { nextRate, seek, toggle, usePlayback } from '../player.ts';
import { showNotice, transcribe, useServer, useStore } from '../store.ts';
import { Consent } from './Consent.tsx';
import { Icon, Sheet } from './ui.tsx';

/** Darüber hinaus wird nicht im Speicher des iPhones geladen. */
const MAX_LOAD = 100_000_000;

const clock = (seconds = 0) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`;
const sizeOf = (bytes = 0) =>
  bytes >= 1e6 ? `${(bytes / 1e6).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`;

interface Props {
  chat: Chat;
  message: Message;
}

/** Objekt-Adresse eines Anhangs, geladen sobald er in die Nähe des Sichtbaren kommt. */
function useMedia({ chat, message }: Props, preview: boolean, enabled = true) {
  const ref = useRef<HTMLElement>(null);
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let made = '';
    let current = true;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        loadMedia(chat, message, preview).then(
          (blob) => {
            if (!current) return;
            made = URL.createObjectURL(blob);
            setUrl(made);
          },
          () => current && setFailed(true),
        );
      },
      { rootMargin: '400px' },
    );
    observer.observe(ref.current!);
    return () => {
      current = false;
      observer.disconnect();
      if (made) URL.revokeObjectURL(made);
    };
    // Der Anhang einer Nachricht ändert sich nicht, nur ihre ID nach dem Senden
  }, [chat.id, message.id, preview, enabled]);
  return { ref, url, failed };
}

const boxOf = ({ width = 4, height = 3 }: { width?: number; height?: number }) => {
  // Sehr hohe oder breite Bilder werden beschnitten statt den Chat zu sprengen
  const ratio = Math.min(2, Math.max(0.6, width / height));
  return { aspectRatio: String(ratio), width: Math.round(Math.min(270, 320 * ratio)) };
};

/** Bild oder Video bildschirmfüllend, mit Sichern über das Teilen-Blatt. */
function Viewer({ chat, message, onClose }: Props & { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [blob, setBlob] = useState<Blob>();
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  const media = message.media!;
  useEffect(() => {
    let made = '';
    let current = true;
    dialog.current!.showModal();
    loadMedia(chat, message).then(
      (b) => {
        if (!current) return;
        setBlob(b);
        setUrl((made = URL.createObjectURL(b)));
      },
      () => current && setFailed(true),
    );
    return () => {
      current = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, []);
  const name = media.name ?? `${mediaLabel(media)}.${media.kind === 'photo' ? 'jpg' : 'mp4'}`;
  return (
    <dialog ref={dialog} className="viewer" aria-label={mediaLabel(media)} onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <div className="viewer-bar">
        <button className="round" aria-label="Schließen" onClick={onClose}>
          <Icon name="close" />
        </button>
        <button className="round" aria-label="Sichern oder teilen" disabled={!blob} onClick={() => blob && void saveFile(blob, name)}>
          <Icon name="share" />
        </button>
      </div>
      <div className="viewer-body" onClick={(e) => e.target === e.currentTarget && onClose()}>
        {failed ? (
          <p>Der Anhang ließ sich nicht laden.</p>
        ) : !url ? (
          <p role="status">Wird geladen …</p>
        ) : media.kind === 'photo' ? (
          <img src={url} alt={message.text || 'Foto'} />
        ) : (
          <video src={url} controls autoPlay playsInline />
        )}
      </div>
    </dialog>
  );
}

function Picture({ chat, message }: Props) {
  const media = message.media!;
  const [open, setOpen] = useState(false);
  const own = !!message.status || !chat.live;
  const { ref, url, failed } = useMedia({ chat, message }, !own, media.kind === 'photo' || !!media.preview);
  const show = () => {
    if ((media.size ?? 0) > MAX_LOAD) return showNotice('Das Video ist zu groß für diese App. Sieh es dir in Telegram an.');
    setOpen(true);
  };
  return (
    <>
      <button className={`picture ${media.round ? 'round-video' : ''}`} style={boxOf(media)} onClick={show} aria-label={`${mediaLabel(media)} ansehen`} ref={ref as React.RefObject<HTMLButtonElement>}>
        {url && media.kind === 'photo' && <img src={url} alt={message.text || 'Foto'} />}
        {url && media.kind !== 'photo' && !own && <img src={url} alt="" />}
        {failed && <span>Nicht geladen</span>}
        {media.kind !== 'photo' && (
          <span className="play">
            <Icon name="play" />
            {media.kind === 'gif' ? 'GIF' : clock(media.duration)}
          </span>
        )}
      </button>
      {open && <Viewer chat={chat} message={message} onClose={() => setOpen(false)} />}
    </>
  );
}

function Sticker(props: Props) {
  const { ref, url } = useMedia(props, false);
  return <span className="sticker" ref={ref}>{url && <img src={url} alt="Sticker" />}</span>;
}

const BARS = 34;

function Voice({ chat, message }: Props) {
  const media = message.media!;
  const all = usePlayback();
  const mine = all.id === message.id ? all : null;
  const wave = media.waveform?.length ? media.waveform : [6];
  const bars = Array.from({ length: BARS }, (_, i) => wave[Math.floor((i * wave.length) / BARS)]);
  const start = () => void toggle(message.id, media.duration ?? 1, () => loadMedia(chat, message));
  return (
    <div className="voice">
      <button className="round" onClick={start} aria-label={mine?.playing ? 'Anhalten' : 'Sprachnachricht abspielen'}>
        <Icon name={mine?.playing ? 'pause' : 'play'} />
      </button>
      <span
        className={`wave ${mine?.loading ? 'busy' : ''}`}
        aria-hidden="true"
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          if (mine) seek((e.clientX - box.left) / box.width);
          else start();
        }}
      >
        {bars.map((b, i) => (
          <i key={i} className={mine && i / BARS < mine.progress ? 'done' : ''} style={{ height: `${12 + (b / 31) * 88}%` }} />
        ))}
      </span>
      {mine && (mine.playing || mine.progress > 0) ? (
        <button className="rate" onClick={nextRate} aria-label="Geschwindigkeit">
          {String(all.rate).replace('.', ',')}×
        </button>
      ) : (
        <span className="rate">{clock(media.duration)}</span>
      )}
      {mine?.failed && <small role="alert">Ließ sich nicht abspielen.</small>}
    </div>
  );
}

/** Mitschrift unter der Sprachnachricht. In Chats ohne Zustimmung fragt der Knopf erst danach. */
function Transcript({ chat, message }: Props) {
  const { transcribe: available } = useServer();
  const { settings } = useStore();
  const [asking, setAsking] = useState(false);
  const t = message.transcript;
  if (t?.text) return <p className="transcript">{t.text}</p>;
  if (t?.status === 'done') return <small className="transcript">Keine Sprache erkannt.</small>;
  if (t?.status === 'running') return <small className="transcript" role="status">Wird in Text umgewandelt …</small>;
  if (!chat.live || !available || message.status) return null;
  return (
    <>
      <button className="link transcript" onClick={() => (aiBarrier(chat, settings) ? setAsking(true) : transcribe(chat.id, message))}>
        {t?.status === 'failed' ? 'Hat nicht geklappt. Erneut versuchen' : 'In Text umwandeln'}
      </button>
      {asking && (
        <Sheet title="KI in diesem Chat" onClose={() => setAsking(false)}>
          <Consent
            chat={chat}
            settings={settings}
            onAccept={() => {
              setAsking(false);
              transcribe(chat.id, message);
            }}
          />
        </Sheet>
      )}
    </>
  );
}

function FileCard({ chat, message }: Props) {
  const media = message.media!;
  const [loading, setLoading] = useState(false);
  async function save() {
    if ((media.size ?? 0) > MAX_LOAD) return showNotice('Die Datei ist zu groß für diese App. Öffne sie in Telegram.');
    setLoading(true);
    try {
      await saveFile(await loadMedia(chat, message), media.name ?? 'Datei');
    } catch {
      showNotice('Die Datei ließ sich nicht laden.');
    }
    setLoading(false);
  }
  return (
    <button className="file" onClick={() => void save()} disabled={loading}>
      <Icon name="file" />
      <span>
        <strong>{media.name ?? 'Datei'}</strong>
        <small>{loading ? 'Wird geladen …' : [media.duration && clock(media.duration), sizeOf(media.size)].filter(Boolean).join(' · ')}</small>
      </span>
    </button>
  );
}

export function Attachment({ chat, message }: Props) {
  const media = message.media;
  if (message.once) {
    return (
      <div className="once">
        <p>{message.mine ? 'Zum einmaligen Ansehen gesendet.' : 'Zum einmaligen Ansehen. Das geht nur in Telegram.'}</p>
        {!message.mine && chat.appLink && <a className="link" href={chat.appLink}>In Telegram öffnen</a>}
      </div>
    );
  }
  if (!media) return null;
  return (
    <>
      {media.kind === 'photo' || media.kind === 'video' || media.kind === 'gif' ? (
        <Picture chat={chat} message={message} />
      ) : media.kind === 'sticker' ? (
        <Sticker chat={chat} message={message} />
      ) : media.kind === 'voice' ? (
        <Voice chat={chat} message={message} />
      ) : (
        <FileCard chat={chat} message={message} />
      )}
      {isSpoken(message) && <Transcript chat={chat} message={message} />}
    </>
  );
}
