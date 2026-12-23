import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

if (import.meta.env.MODE === 'production' && 'serviceWorker' in navigator) {
  // Antippen einer Mitteilung bei laufender App
  navigator.serviceWorker.addEventListener('message', ({ data }) => {
    const { type, url } = data as { type?: string; url?: string };
    if (type === 'open' && url?.includes('#')) location.hash = url.slice(url.indexOf('#'));
  });
  navigator.serviceWorker.register('/sw.js').catch((e) => console.warn('Offline-Modus nicht verfügbar', e));
}
