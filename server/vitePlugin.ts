import type { Plugin } from 'vite';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { AiUnavailableError, BULK_MAX, ICON_MAX, READING_MAX, breakdownTask, suggestIcons, suggestNote, suggestNotes, suggestReadings } from './ai';
import { AuthRequiredError, QuotaExceededError, collectUsage, createUsageGuard, type UsageConfig } from './usage';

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

class BadRequest extends Error {
  constructor(public body: Record<string, unknown>) {
    super('bad_request');
  }
}

/** 入力を確かめて、AI を呼ぶ関数を返す（確かめるのは上限を数える前。不正な入力で回数を減らさないため） */
const ROUTES: Record<string, (body: any) => () => Promise<unknown>> = {
  '/suggest-note': (b) => {
    const { title = '', body: text = '', tags = [], existingTags = [] } = b;
    if (!String(text).trim() && !String(title).trim()) throw new BadRequest({ error: 'empty' });
    return () => suggestNote({ title, body: text, tags, existingTags });
  },
  '/suggest-notes': (b) => {
    const { notes = [], existingTags = [] } = b;
    if (!Array.isArray(notes) || notes.length === 0) throw new BadRequest({ error: 'empty' });
    if (notes.length > BULK_MAX) throw new BadRequest({ error: 'too_many', max: BULK_MAX });
    return async () => ({ suggestions: await suggestNotes({ notes, existingTags }) });
  },
  '/suggest-icons': (b) => {
    const { keywords = [] } = b;
    if (!Array.isArray(keywords) || keywords.length === 0) throw new BadRequest({ error: 'empty' });
    if (keywords.length > ICON_MAX) throw new BadRequest({ error: 'too_many', max: ICON_MAX });
    return async () => ({ icons: await suggestIcons({ keywords: keywords.map(String) }) });
  },
  '/suggest-readings': (b) => {
    const { words = [] } = b;
    if (!Array.isArray(words) || words.length === 0) throw new BadRequest({ error: 'empty' });
    if (words.length > READING_MAX) throw new BadRequest({ error: 'too_many', max: READING_MAX });
    return async () => ({ readings: await suggestReadings({ words: words.map(String) }) });
  },
  '/breakdown': (b) => {
    if (!String(b.task ?? '').trim()) throw new BadRequest({ error: 'empty' });
    return () => breakdownTask({ task: b.task, context: b.context });
  },
};

/** /api/ai/* を開発サーバに生やす。本番では同じ処理を Express / Hono 等から呼ぶ */
export function aiApiPlugin(cfg: UsageConfig = {}): Plugin {
  return {
    name: 'adthinker-ai-api',
    configureServer(server) {
      const guard = createUsageGuard(cfg);
      server.middlewares.use('/api/ai', async (req, res) => {
        if (req.method !== 'POST') return send(res, 405, { error: 'method_not_allowed' });
        const path = (req.url ?? '').split('?')[0];
        const route = ROUTES[path];
        if (!route) return send(res, 404, { error: 'not_found' });
        const feature = path.slice(1);
        try {
          const run = route(await readJson(req));
          const caller = await guard.authenticate(req.headers.authorization);
          await guard.checkQuota(caller);
          const { result, error, entries } = await collectUsage(run);
          // 失敗しても、Claude から応答があった分（断られた応答など）は記録する
          await guard.record(caller, feature, error ? entries.map((e) => ({ ...e, status: e.status === 'ok' ? 'error' : e.status })) : entries);
          if (error) throw error;
          return send(res, 200, result);
        } catch (e) {
          if (e instanceof BadRequest) return send(res, 400, e.body);
          if (e instanceof AuthRequiredError) return send(res, 401, { error: 'login_required', message: e.message });
          if (e instanceof QuotaExceededError) return send(res, 429, { error: 'quota_exceeded', reason: e.reason, message: e.message });
          if (e instanceof AiUnavailableError) return send(res, 503, { error: 'ai_unavailable', message: e.message });
          console.error('[ai]', e);
          return send(res, 500, { error: 'ai_failed', message: e instanceof Error ? e.message : String(e) });
        }
      });
    },
  };
}
