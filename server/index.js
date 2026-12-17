import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStorage, DEFAULT_DATA_DIR } from './storage.js';
import { createRouter } from './routes.js';
import { runHttpRequest } from './http-runner.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const LOOPBACK_HOST = '127.0.0.1';
export const DEFAULT_PUBLIC_DIR = path.resolve(__dirname, '../public');
export const DEFAULT_PORT = 3000;

/**
 * Create a local APEyez HTTP server bound strictly to 127.0.0.1.
 */
export function createAppServer(options = {}) {
  const host = options.host ?? LOOPBACK_HOST;
  if (host !== LOOPBACK_HOST) {
    throw new Error(`APEyez server must bind strictly to ${LOOPBACK_HOST}, got "${host}"`);
  }

  const port = options.port ?? DEFAULT_PORT;
  const dataDir = options.dataDir ?? DEFAULT_DATA_DIR;
  const publicDir = options.publicDir ?? DEFAULT_PUBLIC_DIR;
  const storage = options.storage ?? createStorage(dataDir);
  const requestRunner = options.requestRunner ?? runHttpRequest;

  const router = createRouter({ storage, publicDir, requestRunner });
  const server = http.createServer(router);

  function start() {
    return new Promise((resolve, reject) => {
      const onError = (err) => reject(err);
      server.once('error', onError);
      server.listen(port, LOOPBACK_HOST, () => {
        server.off('error', onError);
        const addr = server.address();
        const boundPort = typeof addr === 'object' && addr ? addr.port : port;
        resolve({
          host: LOOPBACK_HOST,
          port: boundPort,
          url: `http://${LOOPBACK_HOST}:${boundPort}`,
        });
      });
    });
  }

  function close() {
    return new Promise((resolve, reject) => {
      if (!server.listening) {
        resolve();
        return;
      }
      server.closeAllConnections?.();
      server.close((err) => {
        if (err) {
          reject(err);
          return;
        }
        resolve();
      });
    });
  }

  return {
    server,
    storage,
    start,
    close,
  };
}

const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  const port = Number(process.env.PORT) || DEFAULT_PORT;
  const app = createAppServer({ port });

  app
    .start()
    .then(({ url }) => {
      console.log(`APEyez listening at ${url}`);
    })
    .catch((err) => {
      console.error('Failed to start APEyez server:', err);
      process.exitCode = 1;
    });

  const shutdown = () => {
    app.close().finally(() => process.exit(0));
  };

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}
