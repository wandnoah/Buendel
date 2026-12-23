/** Gezeichnete Profilbilder der Testchats. Sie zeigen keine echten Personen. */

interface Look {
  sky: string;
  wall: string;
  skin: string;
  hair: string;
  shirt: string;
  /** Hinter dem Kopf. */
  back?: string;
  /** Vor dem Kopf: Pony, Bart, Brille. */
  front: string;
}

const LONG = 'M29 50C25 14 75 14 71 50L75 78H25Z';
const BOB = 'M30 58C24 14 76 14 70 58Z';
const CURLS = 'M21 38a29 29 0 1 1 58 0a29 29 0 1 1-58 0Z';
const FRINGE = 'M33 44C31 20 69 20 67 44C62 33 52 31 46 32C40 33 36 37 33 44Z';
const SIDE = 'M33 43C29 18 66 15 68 41C64 35 58 34 52 29C46 34 38 34 33 43Z';
const BEARD = 'M33 48C33 74 67 74 67 48C64 57 59 57 50 57C41 57 36 57 33 48Z';
const path = (d: string, fill: string) => `<path d="${d}" fill="${fill}"/>`;
const GLASSES = '<g fill="none" stroke="#2a2f33" stroke-width="1.7"><circle cx="42.5" cy="47" r="5.5"/><circle cx="57.5" cy="47" r="5.5"/><path d="M48 47h4"/></g>';

const portrait = ({ sky, wall, skin, hair, shirt, back, front }: Look) => `
  <rect width="100" height="100" fill="${sky}"/><circle cx="78" cy="24" r="30" fill="${wall}"/>
  ${back ? path(back, hair) : ''}
  <path d="M12 104C13 78 32 75 50 75S87 78 88 104Z" fill="${shirt}"/>
  <path d="M42 60h16v14c0 9-16 9-16 0Z" fill="${skin}"/><path d="M42 64c5 6 11 6 16 0v4c-5 5-11 5-16 0Z" fill="#000" opacity=".12"/>
  <ellipse cx="50" cy="46" rx="17" ry="20" fill="${skin}"/>
  ${front}
  <g fill="#2a2f33"><circle cx="42.5" cy="47" r="1.7"/><circle cx="57.5" cy="47" r="1.7"/></g>
  <path d="M44 56c3 3.5 9 3.5 12 0" fill="none" stroke="#7a3b32" stroke-width="1.8" stroke-linecap="round"/>`;

const PHOTOS: Record<string, string> = {
  mara: portrait({ sky: '#f2c6a0', wall: '#f8dcc0', skin: '#e9b48f', hair: '#7b3f24', shirt: '#2f6f73', back: LONG, front: path(FRINGE, '#7b3f24') }),
  weber: portrait({ sky: '#c9d6de', wall: '#dfe8ed', skin: '#f0c9ab', hair: '#b9b4ae', shirt: '#27364a', back: BOB, front: path(SIDE, '#b9b4ae') + GLASSES }),
  leo: portrait({ sky: '#8fb7a4', wall: '#abcbbc', skin: '#c98f66', hair: '#2b211d', shirt: '#e0a63a', front: path(BEARD, '#2b211d') + path(SIDE, '#2b211d') }),
  mama: portrait({ sky: '#e7b9b4', wall: '#f1d3cf', skin: '#efc4a4', hair: '#8f5b3a', shirt: '#8c3f52', back: BOB, front: path(FRINGE, '#8f5b3a') }),
  nele: portrait({ sky: '#b9c6ea', wall: '#d3dcf4', skin: '#f3cfb3', hair: '#e2b65c', shirt: '#4a5aa8', back: LONG, front: path(SIDE, '#e2b65c') }),
  ole: portrait({ sky: '#cfd2b4', wall: '#e1e3cd', skin: '#eebf9c', hair: '#b5562c', shirt: '#46584a', front: path(BEARD, '#b5562c') + path(FRINGE, '#b5562c') + GLASSES }),
  jana: portrait({ sky: '#e9cf8a', wall: '#f3e1b3', skin: '#8d5a3c', hair: '#1f1714', shirt: '#c4553d', back: CURLS, front: path(FRINGE, '#1f1714') }),
  wg: `<rect width="100" height="100" fill="#a9d0e0"/><circle cx="80" cy="20" r="9" fill="#fbe7a1"/><rect y="82" width="100" height="18" fill="#6f9a5b"/>
    <path d="M26 42h48v42H26z" fill="#d9775a"/><path d="M20 44L50 20l30 24z" fill="#5a3a36"/><g fill="#fdf0c8"><path d="M33 49h12v11H33zM55 49h12v11H55zM33 66h12v11H33z"/></g><path d="M55 66h12v18H55z" fill="#3c4a55"/>
    <path d="M12 60h5v24h-5z" fill="#6b4a35"/><circle cx="14" cy="55" r="13" fill="#4f8a55"/>`,
  studio: `<rect width="100" height="100" fill="#14243d"/><path d="M0 58C22 20 34 62 54 32S84 40 100 12V44C84 66 72 50 56 62S20 58 0 84Z" fill="#4fd1a5" opacity=".75"/><path d="M0 72C26 44 44 72 64 50S90 52 100 38V58C82 72 60 70 40 80S12 80 0 92Z" fill="#7f7be0" opacity=".6"/>
    <path d="M0 100V84L22 68 40 84 62 62 84 82 100 74V100Z" fill="#0a1424"/><g fill="#fff"><circle cx="18" cy="16" r="1.2"/><circle cx="44" cy="12" r="1"/><circle cx="70" cy="20" r="1.2"/></g>`,
  verein: `<rect width="100" height="100" fill="#f3b562"/><circle cx="50" cy="104" r="46" fill="#6d9f71"/><path d="M4 20C30 40 70 40 96 20" fill="none" stroke="#5b4636" stroke-width="1.5"/>
    <path d="M14 26l12 5-9 12z" fill="#d4504c"/><path d="M34 33l12 2-7 13z" fill="#fff4dc"/><path d="M55 35l12-2-4 14z" fill="#3f7ca8"/><path d="M76 31l11-6-1 15z" fill="#d4504c"/><path d="M34 68h32v5H34zM38 73h4v15h-4zM58 73h4v15h-4z" fill="#7b4f35"/>`,
  werkstatt: `<rect width="100" height="100" fill="#dfe3e0"/><g fill="none" stroke="#2f3b40" stroke-width="4"><circle cx="28" cy="62" r="16"/><circle cx="72" cy="62" r="16"/></g><path d="M28 62l14-26h22l8 26M42 36l8 26H28M50 62l14-26M36 34h12M62 28h10" fill="none" stroke="#d4602f" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`,
};

export function demoPhoto(chatId: string): Blob {
  return new Blob([`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="200" height="200">${PHOTOS[chatId] ?? ''}</svg>`], { type: 'image/svg+xml' });
}
