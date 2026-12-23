import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Chat, NetworkId } from '../types.ts';
import { loadPhoto } from '../media.ts';
import { logoOf, NETWORKS } from '../networks/index.ts';

const PATHS = {
  back: 'M15 5l-7 7 7 7',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5',
  search: 'M10.5 4a6.5 6.5 0 100 13 6.5 6.5 0 000-13zM15.5 15.5L20 20',
  send: 'M12 20V5M6 11l6-6 6 6',
  spark: 'M12 3l2 6.5L20 12l-6 2.500L12 21l-2-6.500L4 12l6-2.500z',
  menu: 'M4 7h16M4 12h16M4 17h10',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  close: 'M6 6l12 12M18 6L6 18',
  star: 'M12 4l2.500 5.200 5.700.700-4.200 3.900 1.100 5.700-5.100-2.800-5.100 2.800 1.100-5.700-4.200-3.900 5.700-.700z',
  archive: 'M4 5h16v4H4zM6 9v10h12V9M10 13h4',
  clock: 'M12 4a8 8 0 100 16 8 8 0 000-16zM12 8v4l3 2',
  unread: 'M4 6h16v12H4zM4 7l8 6 8-6',
  plus: 'M12 5v14M5 12h14',
  check: 'M5 12.5l4.500 4.500L19 7.500',
  person: 'M12 4a4 4 0 100 8 4 4 0 000-8zM5 20c0-4 3-6 7-6s7 2 7 6',
  slash: 'M15 4L9 20',
  phone: 'M5 4h4l2 5-2.500 1.500a11 11 0 005 5L15 13l5 2v4a1 1 0 01-1 1A16 16 0 014 5a1 1 0 011-1z',
  play: 'M8 5.500v13l11-6.500z',
  pause: 'M8 5v14M16 5v14',
  mic: 'M12 4a3 3 0 00-3 3v5a3 3 0 006 0V7a3 3 0 00-3-3zM6 11.500a6 6 0 0012 0M12 17.500V21',
  photo: 'M4 5h16v14H4zM4 16l5-5 4 4 2.500-2.500L20 17M15 9h.01',
  file: 'M7 3h7l4 4v14H7zM14 3v4h4',
  trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13',
  reply: 'M10 6L4 12l6 6M4 12h10a6 6 0 016 6',
  copy: 'M9 9h11v11H9zM5 15V4h11',
  edit: 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3',
  share: 'M12 15V4M8 7.500L12 3.500l4 4M6 12v8h12v-8',
  mute: 'M6 17h12l-1.500-2.500V10a4.500 4.500 0 00-7-3.700M7.500 10v4.500L6 17M10.500 20h3M4 4l16 16',
  text: 'M5 7h14M5 12h14M5 17h8',
};
export type IconName = keyof typeof PATHS;

export const Icon = ({ name }: { name: IconName }) => (
  <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
    <path d={PATHS[name]} />
  </svg>
);

export const initials = (name: string) =>
  name
    .replace(/^(Dr|Prof)\.\s*/, '')
    .split(/[\s.]+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');

export function Badge({ network }: { network: NetworkId }) {
  const logo = logoOf(network);
  const { letter, color } = NETWORKS[network];
  return (
    <span className="badge" style={logo ? undefined : { background: color }} aria-hidden="true">
      {logo ? <img src={logo} alt="" draggable={false} /> : letter}
    </span>
  );
}

const PHOTO_RETRY_MS = 60_000;

/** Lädt das Profilbild erst, wenn es ins Blickfeld kommt. Bis dahin stehen dort die Initialen. */
function usePhoto(chatId: string, photo?: string) {
  const ref = useRef<HTMLSpanElement>(null);
  const [loaded, setLoaded] = useState<{ photo: string; url: string } | null>(null);
  useEffect(() => {
    if (!photo) return;
    let current = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      loadPhoto(chatId, photo).then(
        (url) => current && setLoaded({ photo, url }),
        () => {
          if (current) retry = setTimeout(load, PHOTO_RETRY_MS);
        },
      );
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      observer.disconnect();
      void load();
    });
    observer.observe(ref.current!);
    return () => {
      current = false;
      clearTimeout(retry);
      observer.disconnect();
    };
  }, [chatId, photo]);
  return { ref, url: loaded && loaded.photo === photo ? loaded.url : null };
}

export function Avatar({ chat }: { chat: Pick<Chat, 'id' | 'name' | 'network' | 'photo'> }) {
  const { ref, url } = usePhoto(chat.id, chat.photo);
  return (
    <span className="avatar" aria-hidden="true" ref={ref}>
      {url ? <img src={url} alt="" draggable={false} /> : initials(chat.name)}
      <Badge network={chat.network} />
    </span>
  );
}

/** Blatt von unten, wie auf dem iPhone üblich. Schließt per Escape, Hintergrund oder Knopf. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    if (!el.open) el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="sheet-body">
        <header>
          <h2>{title}</h2>
          <button className="round" onClick={onClose} aria-label="Schließen">
            <Icon name="close" />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
