/**
 * Cloudflare Workers の入口。
 * - /api/ai/* → server/handler.ts（開発サーバーと同じ処理）
 * - それ以外  → ビルドした画面（dist/）をそのまま配る
 *
 * キー類は `wrangler secret put` で登録する（wrangler.jsonc やリポジトリには書かない）。
 */
import { createAiHandler, isAiPath } from '../server/handler';

interface Env {
  ASSETS: { fetch(req: Request): Promise<Response> };
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  ANTHROPIC_API_KEY?: string;
}

let handle: ((req: Request) => Promise<Response>) | null = null;

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (isAiPath(new URL(req.url).pathname)) {
      // 本番では Claude のキーと上限の確認が必須。欠けていたら AI を止める（費用の事故・無制限の利用を防ぐ）
      if (!env.ANTHROPIC_API_KEY || !env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
        return new Response(JSON.stringify({ error: 'ai_unavailable', message: 'AI はまだ設定されていません' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        });
      }
      handle ??= createAiHandler({
        supabaseUrl: env.SUPABASE_URL,
        serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
        anthropicApiKey: env.ANTHROPIC_API_KEY,
      });
      return handle(req);
    }
    return env.ASSETS.fetch(req);
  },
};
