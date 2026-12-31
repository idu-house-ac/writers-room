/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In development the browser talks to Vite only; Vite forwards /api to the server,
// so cookies are same-origin and no CORS is needed.
const apiTarget = process.env.VITE_API_PROXY_TARGET ?? 'http://localhost:3000';

export default defineConfig({
  plugins: [react()],
  // Yjs and ProseMirror must exist exactly once in the page: their checks for "is this one of ours"
  // break if the dev optimizer bundles a second copy inside another dependency.
  optimizeDeps: {
    include: ['yjs', '@hocuspocus/provider', 'y-indexeddb', '@tiptap/pm/state', '@tiptap/pm/view', '@tiptap/pm/model'],
  },
  resolve: { dedupe: ['yjs', '@tiptap/pm'] },
  server: {
    proxy: {
      '/api': { target: apiTarget, changeOrigin: false },
      '/collab': { target: apiTarget, ws: true, changeOrigin: false },
    },
  },
  build: {
    outDir: 'dist',
    // Vite writes small files into the styles. The page may only use typefaces from its own address, and not those.
    assetsInlineLimit: (file) => (/\.woff2?$/.test(file) ? false : undefined),
  },
  // Some tests play through thousands of sessions. On a busy computer that takes longer than the usual five seconds.
  test: { testTimeout: 60_000 },
});
