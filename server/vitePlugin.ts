import type { Plugin } from 'vite';
import type { IncomingMessage } from 'node:http';
import { createAiHandler, isAiPath, type ServerConfig } from './handler';

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

/** 開発サーバーに /api/ai/* を生やす。中身は server/handler.ts（本番の Cloudflare Workers と同じ処理） */
export function aiApiPlugin(cfg: ServerConfig = {}): Plugin {
  return {
    name: 'adthinker-ai-api',
    configureServer(server) {
      const handle = createAiHandler(cfg);
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url ?? '/', 'http://localhost');
        if (!isAiPath(url.pathname)) return next();
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
        const method = req.method ?? 'GET';
        const body = method === 'GET' || method === 'HEAD' ? undefined : await readBody(req);
        const r = await handle(new Request(url, { method, headers, body }));
        res.statusCode = r.status;
        r.headers.forEach((v, k) => res.setHeader(k, v));
        res.end(await r.text());
      });
    },
  };
}
