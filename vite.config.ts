/// <reference types="vitest/config" />
import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { attachWebSocket } from './src/server/attach.ts';
import { Hub } from './src/server/hub.ts';
import { FileStore } from './src/server/store.ts';

/** En desarrollo el servidor WebSocket vive dentro de Vite: un solo comando, un solo puerto. */
function collabServer(): Plugin {
  return {
    name: 'pizarra-collab',
    configureServer(server) {
      if (!server.httpServer) return;
      const hub = new Hub({ store: new FileStore(path.resolve('data')), saveDelayMs: 500 });
      const ws = attachWebSocket(server.httpServer as import('node:http').Server, hub);
      server.httpServer.on('close', () => {
        ws.close();
        void hub.flushAll();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), collabServer()],
  build: { outDir: 'dist/client', emptyOutDir: true },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
});
