import type { Plugin } from 'vite';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { AiUnavailableError, BULK_MAX, ICON_MAX, READING_MAX, breakdownTask, suggestIcons, suggestNote, suggestNotes, suggestReadings } from './ai';

const MAX_BODY = 300_000; // まとめ整理（最大15件）を想定。巨大な入力は弾く

function readJson(req: IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > MAX_BODY) reject(new Error('入力が長すぎます'));
    });
    req.on('end', () => {
      try { resolve(JSON.parse(data || '{}')); } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

/** /api/ai/* を開発サーバに生やす。本番では同じ関数を Express / Hono 等から呼ぶ */
export function aiApiPlugin(): Plugin {
  return {
    name: 'adthinker-ai-api',
    configureServer(server) {
      server.middlewares.use('/api/ai', async (req, res) => {
        if (req.method !== 'POST') return send(res, 405, { error: 'method_not_allowed' });
        try {
          const body = await readJson(req);
          if (req.url === '/suggest-note') {
            const { title = '', body: text = '', tags = [], existingTags = [] } = body;
            if (!String(text).trim() && !String(title).trim()) return send(res, 400, { error: 'empty' });
            return send(res, 200, await suggestNote({ title, body: text, tags, existingTags }));
          }
          if (req.url === '/suggest-notes') {
            const { notes = [], existingTags = [] } = body;
            if (!Array.isArray(notes) || notes.length === 0) return send(res, 400, { error: 'empty' });
            if (notes.length > BULK_MAX) return send(res, 400, { error: 'too_many', max: BULK_MAX });
            return send(res, 200, { suggestions: await suggestNotes({ notes, existingTags }) });
          }
          if (req.url === '/suggest-icons') {
            const { keywords = [] } = body;
            if (!Array.isArray(keywords) || keywords.length === 0) return send(res, 400, { error: 'empty' });
            if (keywords.length > ICON_MAX) return send(res, 400, { error: 'too_many', max: ICON_MAX });
            return send(res, 200, { icons: await suggestIcons({ keywords: keywords.map(String) }) });
          }
          if (req.url === '/suggest-readings') {
            const { words = [] } = body;
            if (!Array.isArray(words) || words.length === 0) return send(res, 400, { error: 'empty' });
            if (words.length > READING_MAX) return send(res, 400, { error: 'too_many', max: READING_MAX });
            return send(res, 200, { readings: await suggestReadings({ words: words.map(String) }) });
          }
          if (req.url === '/breakdown') {
            if (!String(body.task ?? '').trim()) return send(res, 400, { error: 'empty' });
            return send(res, 200, await breakdownTask({ task: body.task, context: body.context }));
          }
          return send(res, 404, { error: 'not_found' });
        } catch (e) {
          if (e instanceof AiUnavailableError) return send(res, 503, { error: 'ai_unavailable', message: e.message });
          console.error('[ai]', e);
          return send(res, 500, { error: 'ai_failed', message: e instanceof Error ? e.message : String(e) });
        }
      });
    },
  };
}
