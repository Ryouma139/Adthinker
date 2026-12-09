/**
 * /api/ai/* の窓口。Web 標準の Request / Response だけを使うので、
 * 開発サーバー（server/vitePlugin.ts）でも Cloudflare Workers（worker/index.ts）でも同じ処理が動く。
 *
 * 1 回のリクエストの流れ: 入力を確かめる → だれか確かめる → 上限を確かめる → Claude を呼ぶ → 使った分を記録
 */
import { AiUnavailableError, BULK_MAX, ICON_MAX, READING_MAX, breakdownTask, configureAi, suggestIcons, suggestNote, suggestNotes, suggestReadings } from './ai';
import { AuthRequiredError, QuotaExceededError, collectUsage, createUsageGuard } from './usage';

export interface ServerConfig {
  supabaseUrl?: string;
  serviceRoleKey?: string;
  /** なければ SDK の既定（環境変数 ANTHROPIC_API_KEY・`ant auth login` のログイン）を使う */
  anthropicApiKey?: string;
}

const PREFIX = '/api/ai';
const MAX_BODY = 300_000; // まとめ整理（最大15件）を想定。巨大な入力は弾く

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

class BadRequest extends Error {
  constructor(public body: Record<string, unknown>, public status = 400) {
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

export function isAiPath(pathname: string) {
  return pathname === PREFIX || pathname.startsWith(`${PREFIX}/`);
}

export function createAiHandler(cfg: ServerConfig) {
  if (cfg.anthropicApiKey) configureAi({ apiKey: cfg.anthropicApiKey });
  const guard = createUsageGuard(cfg);

  return async (req: Request): Promise<Response> => {
    if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' });
    const path = new URL(req.url).pathname.slice(PREFIX.length);
    const route = ROUTES[path];
    if (!route) return json(404, { error: 'not_found' });
    const feature = path.slice(1);
    try {
      const text = await req.text();
      if (text.length > MAX_BODY) throw new BadRequest({ error: 'too_large', message: '入力が長すぎます' }, 413);
      let body: unknown;
      try {
        body = JSON.parse(text || '{}');
      } catch {
        throw new BadRequest({ error: 'invalid_json' });
      }
      const run = route(body);
      const caller = await guard.authenticate(req.headers.get('authorization') ?? undefined);
      await guard.checkQuota(caller);
      const { result, error, entries } = await collectUsage(run);
      // 失敗しても、Claude から応答があった分（断られた応答など）は記録する
      await guard.record(caller, feature, error ? entries.map((e) => ({ ...e, status: e.status === 'ok' ? ('error' as const) : e.status })) : entries);
      if (error) throw error;
      return json(200, result);
    } catch (e) {
      if (e instanceof BadRequest) return json(e.status, e.body);
      if (e instanceof AuthRequiredError) return json(401, { error: 'login_required', message: e.message });
      if (e instanceof QuotaExceededError) return json(429, { error: 'quota_exceeded', reason: e.reason, message: e.message });
      if (e instanceof AiUnavailableError) return json(503, { error: 'ai_unavailable', message: e.message });
      console.error('[ai]', e);
      // 内部のエラー文はそのまま出さない（公開時に中身が漏れないように）
      return json(500, { error: 'ai_failed', message: 'AI の処理に失敗しました。時間をおいて試してください' });
    }
  };
}
