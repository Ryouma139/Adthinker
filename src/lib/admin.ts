import { supabase } from './sync';
import { decorate, getProfiles, type FeedPost, type ReportReason } from './community';

/**
 * 管理画面のデータ。権限の確認はすべてサーバー（RLS と security definer 関数）で行う。
 * 画面側で隠しているだけではないので、管理者以外がここを呼んでも何も読めず、何も変えられない。
 * 個人のメモ・リリック集の中身を読む関数は作らない。
 */

type Row = Record<string, any>;

function check<T>(r: { data: T; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  return r.data;
}

/* ---------- 通報 ---------- */

export interface ReportGroup {
  post: FeedPost;
  reports: { id: number; reason: ReportReason; note: string | null; createdAt: string }[];
  /** 投稿者の利用停止の期限（停止中なら） */
  authorBannedUntil: string | null;
}

/** 未対応の通報（投稿ごとにまとめる）と、自動で非表示になった投稿 */
export async function fetchOpenReports(): Promise<ReportGroup[]> {
  const reports = check(
    await supabase().from('post_reports').select('id, post_id, reason, note, created_at').eq('status', 'open').order('created_at').limit(500),
  ) as Row[];
  const postIds = [...new Set(reports.map((r) => r.post_id))];
  if (postIds.length === 0) return [];
  const rows = check(
    await supabase().from('posts').select('id, user_id, lang, kind, content, word, status, like_count, created_at').in('id', postIds),
  ) as Row[];
  const posts = await decorate(rows);
  const authors = await getProfiles(posts.map((p) => p.userId));
  return posts
    .map((post) => ({
      post,
      reports: reports
        .filter((r) => r.post_id === post.id)
        .map((r) => ({ id: r.id, reason: r.reason, note: r.note, createdAt: r.created_at })),
      authorBannedUntil: authors.get(post.userId)?.bannedUntil ?? null,
    }))
    .sort((a, b) => b.reports.length - a.reports.length);
}

export async function moderatePost(postId: string, status: 'visible' | 'hidden' | 'removed', reason: string) {
  check(await supabase().rpc('moderate_post', { p_post: postId, p_status: status, p_reason: reason || null }));
}

export async function dismissReports(postId: string, note: string) {
  check(await supabase().rpc('dismiss_reports', { p_post: postId, p_note: note || null }));
}

export async function setUserBan(userId: string, days: number | null, reason: string) {
  const until = days === null ? null : new Date(Date.now() + days * 86_400_000).toISOString();
  check(await supabase().rpc('set_user_ban', { p_user: userId, p_until: until, p_reason: reason || null }));
}

/* ---------- NG ワード・今日のお題 ---------- */

export async function fetchNgWords(): Promise<string[]> {
  return (check(await supabase().from('ng_words').select('word').order('word')) as Row[]).map((r) => r.word);
}
export async function addNgWord(word: string) {
  check(await supabase().from('ng_words').insert({ word: word.trim() }));
}
export async function removeNgWord(word: string) {
  check(await supabase().from('ng_words').delete().eq('word', word));
}

export interface DailyPrompt {
  day: string;
  word: string;
  question: string;
}
export async function fetchPrompts(): Promise<DailyPrompt[]> {
  return check(await supabase().from('daily_prompts').select('day, word, question').order('day', { ascending: false }).limit(60)) as DailyPrompt[];
}
export async function savePrompt(p: DailyPrompt) {
  check(await supabase().from('daily_prompts').upsert({ day: p.day, word: p.word.trim(), question: p.question.trim() }));
}
export async function deletePrompt(day: string) {
  check(await supabase().from('daily_prompts').delete().eq('day', day));
}

/* ---------- AI の使用量と上限（管理者のみ） ---------- */

export interface AiLimits {
  enabled: boolean;
  registered_daily_requests: number;
  anonymous_daily_requests: number;
  user_daily_cost_usd: number;
  global_daily_cost_usd: number;
  updated_at?: string;
}

export interface AiSummary {
  daily: { day: string; requests: number; cost_usd: number; users: number; failures: number }[];
  top_users: { user_id: string; requests: number; cost_usd: number }[];
  by_feature: { feature: string; requests: number; cost_usd: number }[];
}

export async function fetchAiSummary(days = 14): Promise<AiSummary> {
  return check(await supabase().rpc('admin_ai_summary', { p_days: days })) as AiSummary;
}

export async function fetchAiLimits(): Promise<AiLimits> {
  const r = check(await supabase().from('ai_limits').select('*').eq('id', 1).single()) as Row;
  return { ...r, user_daily_cost_usd: Number(r.user_daily_cost_usd), global_daily_cost_usd: Number(r.global_daily_cost_usd) } as AiLimits;
}

export async function saveAiLimits(l: AiLimits) {
  const { updated_at: _u, ...rest } = l;
  const rows = check(
    await supabase().from('ai_limits').update({ ...rest, updated_at: new Date().toISOString() }).eq('id', 1).select('id'),
  ) as Row[];
  // RLS で弾かれた更新はエラーにならず 0 行になる
  if (rows.length === 0) throw new Error('変更する権限がありません');
}

/* ---------- 操作の記録 ---------- */

export interface LogEntry {
  id: number;
  actor: string;
  action: string;
  targetType: string;
  targetId: string | null;
  note: string | null;
  createdAt: string;
}

export async function fetchLog(limit = 100): Promise<LogEntry[]> {
  const rows = check(
    await supabase().from('moderation_log').select('id, actor_id, action, target_type, target_id, note, created_at').order('id', { ascending: false }).limit(limit),
  ) as Row[];
  const names = await getProfiles(rows.map((r) => r.actor_id).filter(Boolean));
  return rows.map((r) => ({
    id: r.id,
    actor: r.actor_id ? names.get(r.actor_id)?.displayName ?? r.actor_id.slice(0, 8) : 'システム',
    action: r.action,
    targetType: r.target_type,
    targetId: r.target_id,
    note: r.note,
    createdAt: r.created_at,
  }));
}
