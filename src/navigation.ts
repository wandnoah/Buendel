import { useSyncExternalStore } from 'react';

// Ansichten liegen im Hash, damit die Zurück-Wischgeste von iOS funktioniert.
const subscribe = (l: () => void) => {
  addEventListener('hashchange', l);
  return () => removeEventListener('hashchange', l);
};

export const useView = () => useSyncExternalStore(subscribe, () => location.hash.slice(1) || 'chats');

let steps = 0;

export function open(view: string) {
  steps++;
  location.hash = view;
}

/** Tabs ersetzen den Eintrag, sonst führt „Zurück“ durch alle besuchten Tabs. */
export function switchTo(view: string) {
  location.replace(`#${view}`);
}

export function back() {
  if (steps > 0) {
    steps--;
    history.back();
  } else {
    switchTo('chats');
  }
}
