import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

/** Die Vorschau ist eine einzelne HTML-Datei: Verweise auf Manifest und Icons entfallen dort. */
const previewHtml = (): Plugin => ({
  name: 'preview-html',
  transformIndexHtml: (html) =>
    html.replace(/^\s*<meta name="robots".*\n/gm, '').replace(/^\s*<link rel="(manifest|icon|apple-touch-icon)".*\n/gm, '').replace(
      '</title>',
      '</title>\n    <meta name="claude:search" content="Messenger prototype in German with one shared inbox for several chat networks, filled with invented demo chats. People open chats, ask for AI reply suggestions, type a slash for shortcuts and offer appointment times. Quiet white and anthracite phone layout: the chat list on top, favourite chats, search and sections in floating controls at the bottom. Also: unified inbox, all-in-one chat app.">',
    ),
});

export default defineConfig(({ mode }) => ({
  plugins: [react(), ...(mode === 'preview' ? [previewHtml(), viteSingleFile()] : [])],
  publicDir: mode === 'preview' ? false : 'public',
  server: { proxy: { '/api': 'http://127.0.0.1:8787' } },
}));
