/**
 * AI の使用量の記録と上限の確認（サーバー側）。
 *
 * - だれが呼んだか: ブラウザが付けてくる Supabase のアクセストークンで確かめる
 * - 上限: Supabase の ai_limits（管理画面で変更）。呼ぶ前に ai_quota_check で確かめる
 * - 記録: Claude の応答の usage（試行ごと）から費用を計算し、ai_usage に 1 行ずつ書く
 *
 * service_role キー（SUPABASE_SERVICE_ROLE_KEY）は全データを読み書きできるので、サーバーにだけ置く。
 * 未設定のときは開発用として、認証も上限もなしで動く（起動時に警告を出す）。
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/* ---------- 料金（USD / 100 万トークン）---------- */

interface Price {
  input: number;
  output: number;
  cacheRead: number;
}

const PRICES: Record<string, Price> = {
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2 },
  'claude-opus-5': { input: 5, output: 25, cacheRead: 0.5 },
  'claude-opus-4-8': { input: 5, output: 25, cacheRead: 0.5 },
  'claude-opus-4-7': { input: 5, output: 25, cacheRead: 0.5 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1 },
  'claude-sonnet-5': { input: 2, output: 10, cacheRead: 0.2 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01 },
  'claude-fable-5-2': { input: 8, output: 40, cacheRead: 0.2 },
};
/** 表にないモデル（新しいフォールバック先など）は、高めの料金で数える（安く見積もって上限を超えないように） */
const UNKNOWN_PRICE: Price = { input: 10, output: 50, cacheRead: 1 };
/** キャッシュへの書き込みは入力の 1.25 倍 */
const CACHE_WRITE_RATE = 1.25;

export interface UsageEntry {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
  fallback: boolean;
  status: 'ok' | 'refused' | 'error';
}

export function costOf(model: string, t: { input: number; output: number; cacheRead: number; cacheWrite: number }): number {
  const p = PRICES[model] ?? UNKNOWN_PRICE;
  return (t.input * p.input + t.output * p.output + t.cacheRead * p.cacheRead + t.cacheWrite * p.input * CACHE_WRITE_RATE) / 1_000_000;
}

interface UsageLike {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  iterations?: { type: string; model?: string | null; input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }[] | null;
}

/**
 * 応答の usage を、実際に動いたモデルごとの記録にする。
 * フォールバックが起きると usage.iterations に試行ごとの内訳が入る（トップの usage は最後の試行だけ）。
 */
export function entriesFromResponse(requestedModel: string, res: { model?: string; usage: UsageLike; stop_reason: string | null }): UsageEntry[] {
  const its = res.usage.iterations?.filter((i) => i.type === 'message' || i.type === 'fallback_message') ?? [];
  const parts = its.length
    ? its.map((i) => ({
        model: i.model ?? (i.type === 'fallback_message' ? res.model ?? requestedModel : requestedModel),
        input: i.input_tokens ?? 0,
        output: i.output_tokens ?? 0,
        cacheRead: i.cache_read_input_tokens ?? 0,
        cacheWrite: i.cache_creation_input_tokens ?? 0,
        fallback: i.type === 'fallback_message',
      }))
    : [{
        model: res.model ?? requestedModel,
        input: res.usage.input_tokens,
        output: res.usage.output_tokens,
        cacheRead: res.usage.cache_read_input_tokens ?? 0,
        cacheWrite: res.usage.cache_creation_input_tokens ?? 0,
        fallback: false,
      }];
  const status = res.stop_reason === 'refusal' ? 'refused' : 'ok';
  return parts.map((p) => ({
    model: p.model,
    inputTokens: p.input,
    outputTokens: p.output,
    cacheReadTokens: p.cacheRead,
    cacheWriteTokens: p.cacheWrite,
    costUsd: costOf(p.model, p),
    fallback: p.fallback,
    status,
  }));
}

/* ---------- 1 回のリクエストの間だけ、使用量を集める ---------- */

const collector = new AsyncLocalStorage<UsageEntry[]>();

/** server/ai.ts の call() から呼ぶ。リクエストの外（テストなど）では何もしない */
export function reportUsage(entries: UsageEntry[]) {
  collector.getStore()?.push(...entries);
}

export async function collectUsage<T>(fn: () => Promise<T>): Promise<{ result?: T; error?: unknown; entries: UsageEntry[] }> {
  const entries: UsageEntry[] = [];
  return collector.run(entries, async () => {
    try {
      return { result: await fn(), entries };
    } catch (error) {
      return { error, entries };
    }
  });
}

/* ---------- Supabase（service_role）---------- */

export interface UsageConfig {
  supabaseUrl?: string;
  serviceRoleKey?: string;
}

export class AuthRequiredError extends Error {}
export class QuotaExceededError extends Error {
  constructor(public reason: string) {
    super(QUOTA_MESSAGE[reason] ?? '今日の AI の利用上限に達しました');
  }
}

const QUOTA_MESSAGE: Record<string, string> = {
  disabled: 'いまは AI 機能を止めています（簡易モードで続けられます）',
  global_cost: '今日は AI の利用が多いため、明日まで AI 機能を止めています（簡易モードで続けられます）',
  user_requests: '今日の AI の利用回数の上限に達しました。明日また使えます（簡易モードで続けられます）',
  user_cost: '今日の AI の利用上限に達しました。明日また使えます（簡易モードで続けられます）',
};

export interface Caller {
  userId: string;
  anonymous: boolean;
}

export function createUsageGuard(cfg: UsageConfig) {
  const enabled = Boolean(cfg.supabaseUrl && cfg.serviceRoleKey);
  if (!enabled) {
    console.warn('[ai] SUPABASE_SERVICE_ROLE_KEY が未設定のため、AI の使用量の記録と上限の確認をしていません（開発用）');
  }
  const db: SupabaseClient | null = enabled
    ? createClient(cfg.supabaseUrl!, cfg.serviceRoleKey!, { auth: { persistSession: false, autoRefreshToken: false } })
    : null;

  return {
    enabled,

    /** アクセストークンから呼んだ人を確かめる */
    async authenticate(authorization: string | undefined): Promise<Caller | null> {
      if (!db) return null;
      const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
      if (!token) throw new AuthRequiredError('ログインが必要です');
      const { data, error } = await db.auth.getUser(token);
      if (error || !data.user) throw new AuthRequiredError('ログインの有効期限が切れました。ページを再読み込みしてください');
      return { userId: data.user.id, anonymous: Boolean(data.user.is_anonymous) };
    },

    /** 呼ぶ前に上限を確かめる。超えていたら QuotaExceededError */
    async checkQuota(caller: Caller | null) {
      if (!db || !caller) return;
      const { data, error } = await db.rpc('ai_quota_check', { p_user: caller.userId, p_anonymous: caller.anonymous });
      // 確かめられないときは止める（費用の事故を防ぐほうを優先）
      if (error) throw new QuotaExceededError('disabled');
      if (!data?.allowed) throw new QuotaExceededError(data?.reason ?? 'disabled');
    },

    /** 使った分を記録する（失敗しても AI の結果は返す） */
    async record(caller: Caller | null, feature: string, entries: UsageEntry[]) {
      if (!db || !caller || entries.length === 0) return;
      const { error } = await db.from('ai_usage').insert(
        entries.map((e) => ({
          user_id: caller.userId,
          feature,
          model: e.model,
          input_tokens: e.inputTokens,
          output_tokens: e.outputTokens,
          cache_read_tokens: e.cacheReadTokens,
          cache_write_tokens: e.cacheWriteTokens,
          cost_usd: Number(e.costUsd.toFixed(6)),
          fallback: e.fallback,
          status: e.status,
        })),
      );
      if (error) console.error('[ai] 使用量を記録できませんでした', error.message);
    },
  };
}
