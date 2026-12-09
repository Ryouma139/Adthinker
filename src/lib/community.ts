import type { CommunityLang, PostKind } from '@/types/domain';
import { supabase } from './sync';

/**
 * コミュニティ（Supabase）。投稿は他の人と共有するデータなので、個人のメモとは別に、
 * 端末に保存せず毎回サーバーから読む。
 */

export interface FeedPost {
  id: string;
  userId: string;
  author: string;
  avatarHue: number;
  lang: CommunityLang;
  kind: PostKind;
  content: string;
  word: string | null;
  likes: number;
  liked: boolean;
  mine: boolean;
  status: 'visible' | 'hidden' | 'removed';
  createdAt: string;
}

export interface Profile {
  userId: string;
  displayName: string;
  avatarHue: number;
  bannedUntil: string | null;
}

export type ReportReason = 'spam' | 'harassment' | 'self_harm' | 'personal_info' | 'other';
export const REPORT_REASONS: Record<ReportReason, string> = {
  spam: '宣伝・スパム',
  harassment: '攻撃的・いやがらせ',
  self_harm: '自傷・つらそうな内容',
  personal_info: '個人情報が書かれている',
  other: 'その他',
};

type Row = Record<string, any>;

/** サーバーのエラーを、画面に出せる日本語にする */
function friendly(e: { message: string; code?: string } | null, anonymous = false): Error {
  const m = e?.message ?? '';
  if (/row-level security/i.test(m)) {
    return new Error(anonymous ? '投稿するには、「データと設定」でメールアドレスを登録してください' : 'この操作はできません（投稿が一時停止されている可能性があります）');
  }
  return new Error(m || '通信できませんでした。時間をおいて試してください');
}

async function me() {
  const { data } = await supabase().auth.getSession();
  return data.session?.user ?? null;
}

export async function getProfiles(ids: string[]): Promise<Map<string, Profile>> {
  const out = new Map<string, Profile>();
  if (ids.length === 0) return out;
  const { data, error } = await supabase()
    .from('profiles')
    .select('user_id, display_name, avatar_hue, banned_until')
    .in('user_id', [...new Set(ids)]);
  if (error) throw friendly(error);
  for (const r of data as Row[]) {
    out.set(r.user_id, { userId: r.user_id, displayName: r.display_name, avatarHue: r.avatar_hue, bannedUntil: r.banned_until });
  }
  return out;
}

/** 投稿の行に、名前・いいね済みかどうかを付ける */
export async function decorate(rows: Row[]): Promise<FeedPost[]> {
  const user = await me();
  const ids = rows.map((r) => r.id);
  const [profiles, likes] = await Promise.all([
    getProfiles(rows.map((r) => r.user_id)),
    ids.length && user
      ? supabase().from('post_likes').select('post_id').in('post_id', ids).eq('user_id', user.id)
      : Promise.resolve({ data: [] as Row[], error: null }),
  ]);
  if (likes.error) throw friendly(likes.error);
  const liked = new Set((likes.data as Row[]).map((r) => r.post_id));
  return rows.map((r) => {
    const p = profiles.get(r.user_id);
    return {
      id: r.id,
      userId: r.user_id,
      author: p?.displayName ?? '（退会したユーザー）',
      avatarHue: p?.avatarHue ?? 0,
      lang: r.lang,
      kind: r.kind,
      content: r.content,
      word: r.word,
      likes: r.like_count,
      liked: liked.has(r.id),
      mine: r.user_id === user?.id,
      status: r.status,
      createdAt: r.created_at,
    };
  });
}

const POST_COLS = 'id, user_id, lang, kind, content, word, status, like_count, created_at';

export async function fetchFeed(lang: CommunityLang, limit = 50): Promise<FeedPost[]> {
  const user = await me();
  // 公開中の投稿＋自分の投稿（非表示になったものも本人には見える）
  let q = supabase().from('posts').select(POST_COLS).eq('lang', lang).order('created_at', { ascending: false }).limit(limit);
  q = user ? q.or(`status.eq.visible,user_id.eq.${user.id}`) : q.eq('status', 'visible');
  const { data, error } = await q;
  if (error) throw friendly(error);
  return decorate((data as Row[]).filter((r) => r.status !== 'removed' || r.user_id === user?.id));
}

/** 人気の言葉（直近 30 日の「言葉の紹介」を、いいねの多い順に） */
export async function fetchTrending(lang: CommunityLang, limit = 5): Promise<{ id: string; word: string; likes: number }[]> {
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const { data, error } = await supabase()
    .from('posts')
    .select('id, word, like_count')
    .eq('lang', lang).eq('status', 'visible').eq('kind', 'word').not('word', 'is', null).gte('created_at', since)
    .order('like_count', { ascending: false }).limit(limit);
  if (error) throw friendly(error);
  return (data as Row[]).map((r) => ({ id: r.id, word: r.word, likes: r.like_count }));
}

export async function fetchTodayPrompt(): Promise<{ word: string; question: string } | null> {
  const { data, error } = await supabase().from('daily_prompts').select('word, question').order('day', { ascending: false }).limit(1);
  if (error) throw friendly(error);
  const r = (data as Row[])[0];
  return r ? { word: r.word, question: r.question } : null;
}

export async function getMyProfile(): Promise<Profile | null> {
  const user = await me();
  if (!user) return null;
  return (await getProfiles([user.id])).get(user.id) ?? null;
}

export async function saveMyProfile(displayName: string, avatarHue: number, exists: boolean) {
  const user = await me();
  if (!user) throw new Error('ログインしていません');
  const row = { display_name: displayName.trim(), avatar_hue: avatarHue };
  const { error } = exists
    ? await supabase().from('profiles').update(row).eq('user_id', user.id)
    : await supabase().from('profiles').insert({ ...row, user_id: user.id });
  if (error) throw friendly(error, Boolean(user.is_anonymous));
}

export async function createPost(p: { lang: CommunityLang; kind: PostKind; content: string; word?: string }) {
  const user = await me();
  if (!user) throw new Error('ログインしていません');
  const { error } = await supabase().from('posts').insert({
    user_id: user.id,
    lang: p.lang,
    kind: p.kind,
    content: p.content.trim(),
    word: p.kind === 'word' && p.word?.trim() ? p.word.trim() : null,
  });
  if (error) throw friendly(error, Boolean(user.is_anonymous));
}

export async function deletePost(id: string) {
  const { error } = await supabase().from('posts').delete().eq('id', id);
  if (error) throw friendly(error);
}

export async function setLike(postId: string, like: boolean) {
  const user = await me();
  if (!user) throw new Error('ログインしていません');
  const { error } = like
    ? await supabase().from('post_likes').insert({ post_id: postId, user_id: user.id })
    : await supabase().from('post_likes').delete().eq('post_id', postId).eq('user_id', user.id);
  // 二重押し（すでにいいね済み）は無視する
  if (error && error.code !== '23505') throw friendly(error);
}

export async function reportPost(postId: string, reason: ReportReason, note: string) {
  const user = await me();
  if (!user) throw new Error('ログインしていません');
  const { error } = await supabase().from('post_reports').insert({ post_id: postId, reporter_id: user.id, reason, note: note.trim() || null });
  if (error?.code === '23505') throw new Error('この投稿はすでに通報しています');
  if (error) throw friendly(error);
}

/** 自分のロール（管理画面のリンクを出すかどうか） */
export async function fetchMyRole(): Promise<'admin' | 'moderator' | null> {
  const user = await me();
  if (!user) return null;
  const { data } = await supabase().from('user_roles').select('role').eq('user_id', user.id).maybeSingle();
  return (data?.role as 'admin' | 'moderator' | undefined) ?? null;
}

/** 今日の AI の利用回数（設定画面に出す） */
export async function fetchMyAiQuota(): Promise<{ enabled: boolean; used: number; limit: number } | null> {
  const { data, error } = await supabase().rpc('my_ai_quota');
  if (error) return null;
  return data;
}
