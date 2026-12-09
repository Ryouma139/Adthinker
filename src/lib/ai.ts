import type { AiProvider, LexiconEntry, Note, NoteSuggestion, TaskBreakdown } from '@/types/domain';
import { buildDictionary, canonicalOf, extractHashtags, matchTerms } from './keywords';
import { builtinIcon } from './icons';
import { localReading } from './kana';
import { canonicalTag } from './normalize';
import { judgeColor } from './colorRules';
import { cloudConfigured, supabase } from './sync';

/**
 * AI の窓口。各画面は ai.suggestNote / ai.breakdownTask だけを呼ぶ。
 * サーバ（/api/ai）で Claude が使えればそれを、使えなければ簡易ルールで代わりの提案を返す。
 */

/** サーバーが使用量を数えるため、クラウド同期のログイン情報（アクセストークン）を付けて送る */
async function authHeader(): Promise<Record<string, string>> {
  if (!cloudConfigured) return {};
  const { data } = await supabase().auth.getSession();
  return data.session ? { Authorization: `Bearer ${data.session.access_token}` } : {};
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const r = await fetch(`/api/ai${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
    body: JSON.stringify(body),
  });
  const json = await r.json().catch(() => ({}));
  if (r.status === 503) throw new UnavailableError(json.message ?? 'AI unavailable');
  if (r.status === 429 || r.status === 401) throw new LimitedError(json.message ?? 'AI を使えませんでした');
  if (!r.ok) throw new Error(json.message ?? `AI error ${r.status}`);
  return json as T;
}

class UnavailableError extends Error {}
/** 利用上限・ログイン切れ。この回は簡易モードで続け、理由を知らせる（次の呼び出しではまた試す） */
class LimitedError extends Error {}

/* ---------- お知らせ（上限に達したときなど。画面の下に短く出す） ---------- */

const noticeListeners = new Set<(message: string) => void>();
export function onAiNotice(fn: (message: string) => void) {
  noticeListeners.add(fn);
  return () => noticeListeners.delete(fn);
}
function notify(message: string) {
  for (const fn of noticeListeners) fn(message);
}

export const claudeProvider: AiProvider = {
  name: 'claude',
  suggestNote: (note, existingTags) => post<NoteSuggestion>('/suggest-note', { ...note, existingTags }),
  suggestNotes: async (notes, existingTags) =>
    (await post<{ suggestions: (NoteSuggestion & { id: string })[] }>('/suggest-notes', { notes, existingTags })).suggestions,
  breakdownTask: (task, context) => post<TaskBreakdown>('/breakdown', { task, context }),
  suggestIcons: async (keywords) => (await post<{ icons: { keyword: string; emoji: string }[] }>('/suggest-icons', { keywords })).icons,
  suggestReadings: async (words) => (await post<{ readings: { word: string; reading: string }[] }>('/suggest-readings', { words })).readings,
};

/* ---------- 簡易ルール（オフライン / 認証なし用） ---------- */

/**
 * 簡易モードが使う手元の情報（リリック集の言い換え辞書）。
 * store から AiConsentDialog 経由で同期する。外部には送らない。
 */
let localLexicon: LexiconEntry[] = [];
export function syncLocalContext(ctx: { lexicon: LexiconEntry[] }) {
  localLexicon = ctx.lexicon;
}

/**
 * 既存タグのうち、本文に出てくるもの（表記の統一 + 言い換え辞書を通す）。
 * 例: 本文「フォーカス」→ 言い換えで「集中」→ 既存タグ #集中
 */
function matchExistingTags(text: string, existingTags: string[]): string[] {
  const pseudo = { id: '', title: '', body: '', tags: existingTags } as unknown as Note;
  const dict = buildDictionary([pseudo], localLexicon);
  // 代表表記 → 既存タグの表記（代表と同じ名前のタグがあればそれを優先）
  const tagOf = new Map<string, string>();
  for (const t of existingTags) {
    const c = canonicalOf(t, dict) ?? t;
    if (!tagOf.has(c) || t === c) tagOf.set(c, t);
  }
  const out: string[] = [];
  for (const m of matchTerms(text, dict)) {
    const t = tagOf.get(m.canonical);
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

export const localProvider: AiProvider = {
  name: 'local',
  async suggestNote(note, existingTags) {
    const text = `${note.title}\n${note.body}`;
    // タグ: ①本文の #タグ（既存の表記ゆれはそろえる）②本文に出てくる既存タグ（言い換え込み）③今のタグ
    const tags = [
      ...new Set([
        ...extractHashtags(text).map((t) => canonicalTag(t, existingTags)),
        ...matchExistingTags(text, existingTags),
        ...note.tags,
      ]),
    ].slice(0, 3);
    // 色: 文章を意味のまとまりに区切って集計（最初に当たったものではなく、いちばん多く語られている分類）
    const judged = judgeColor(note.title, note.body);
    const firstLine = note.body.split('\n').find((l) => l.trim())?.replace(/^#+\s*/, '').replace(/#\S+/g, '').trim() ?? '';
    return {
      title: (note.title && note.title !== '無題のメモ' ? note.title : firstLine).slice(0, 20) || '無題のメモ',
      tags,
      color: judged.color,
      reason: judged.reason,
    };
  },
  async suggestNotes(notes, existingTags) {
    return Promise.all(notes.map(async (n) => ({ id: n.id, ...(await localProvider.suggestNote(n, existingTags)) })));
  },
  async suggestIcons(keywords) {
    // 簡易モードは内蔵辞書のみ。辞書にない言葉は付けない（無理に当てはめない）
    return keywords.flatMap((k) => {
      const emoji = builtinIcon(k);
      return emoji ? [{ keyword: k, emoji }] : [];
    });
  },
  async suggestReadings(words) {
    // 簡易モードはかな語のみ（漢字・英語の読みはルールでは決められない）
    return words.flatMap((w) => {
      const reading = localReading(w);
      return reading ? [{ word: w, reading }] : [];
    });
  },
  async breakdownTask(task) {
    const parts = task.split(/[、。\n]|して|してから|そして/).map((s) => s.trim()).filter((s) => s.length > 1);
    const steps =
      parts.length >= 2
        ? [{ text: '必要なファイルや道具を開いて並べるだけ', minutes: 3 }, ...parts.map((p) => ({ text: p, minutes: 15 }))]
        : [
            { text: `「${task}」に必要なファイルや道具を開くだけ`, minutes: 3 },
            { text: '最初の部分を 5 分だけやってみる', minutes: 5 },
            { text: '続きを 15 分タイマーで進める', minutes: 15 },
            { text: 'できたところまでを見直してメモに残す', minutes: 5 },
          ];
    return { steps, hint: 'まずは開くだけで OK。それだけで一歩前進です。' };
  },
};

/* ---------- 窓口 ---------- */

export type AiResult<T> = { data: T; via: AiProvider['name'] };

let claudeAvailable = true;

/** サーバ側の上限（server/ai.ts の BULK_MAX）と合わせる */
const BULK_CHUNK = 15;

/* ---------- AI 利用の同意 ---------- */

/**
 * 'unset'   : まだ聞いていない（AI ボタンを初めて押したときに確認画面を出す）
 * 'granted' : Claude に送ってよい
 * 'denied'  : 送らない（簡易モードのみ）
 * 同意するまで、メモや言葉の内容は外部に一切送らない。
 */
export type AiConsent = 'unset' | 'granted' | 'denied';

let consent: AiConsent = 'unset';
let requestConsent: (() => Promise<boolean>) | null = null;

/** store の同意状態をこのモジュールに反映する（AiConsentDialog から呼ぶ） */
export function syncAiConsent(c: AiConsent) {
  consent = c;
}

/** 確認画面を開いて結果を返す関数を登録する（AiConsentDialog から呼ぶ） */
export function registerConsentRequester(fn: (() => Promise<boolean>) | null) {
  requestConsent = fn;
}

export interface AiCallOptions {
  /**
   * 本人がボタンを押していない、裏で動く呼び出し（読みの自動入力など）。
   * 同意前は確認画面を出さず、簡易モードで済ませる。
   */
  background?: boolean;
}

async function claudeAllowed(opts: AiCallOptions): Promise<boolean> {
  if (consent === 'granted') return true;
  if (consent === 'denied' || opts.background || !requestConsent) return false;
  return requestConsent();
}

async function withFallback<T>(fn: (p: AiProvider) => Promise<T>, opts: AiCallOptions = {}): Promise<AiResult<T>> {
  if (claudeAvailable && (await claudeAllowed(opts))) {
    try {
      return { data: await fn(claudeProvider), via: 'claude' };
    } catch (e) {
      // 認証なし・サーバなし（静的ホスティング等）のときは、以後ローカルに切り替える
      if (e instanceof UnavailableError || e instanceof TypeError || e instanceof SyntaxError) {
        claudeAvailable = false;
        // 黙って切り替えると「AI が効いていない」理由が分からないので、1 回だけ知らせる
        if (!opts.background) notify('AI（Claude）につながらないため、簡易モードで動いています。サーバーの設定を確認してください');
      } else if (e instanceof LimitedError) {
        // 裏で動く処理（読みの自動入力など）では知らせない
        if (!opts.background) notify(e.message);
      } else throw e;
    }
  }
  return { data: await fn(localProvider), via: 'local' };
}

export const ai = {
  suggestNote: (note: Parameters<AiProvider['suggestNote']>[0], existingTags: string[]) =>
    withFallback((p) => p.suggestNote(note, existingTags)),
  breakdownTask: (task: string, context?: string) => withFallback((p) => p.breakdownTask(task, context)),
  async suggestIcons(keywords: string[], opts: AiCallOptions = {}) {
    const out: { keyword: string; emoji: string }[] = [];
    let via: AiProvider['name'] = 'claude';
    for (let i = 0; i < keywords.length; i += 40) {
      const r = await withFallback((p) => p.suggestIcons(keywords.slice(i, i + 40)), opts);
      out.push(...r.data);
      if (r.via === 'local') via = 'local';
    }
    return { data: out, via };
  },
  /**
   * 読みを補う。かな語はアプリ内で変換し、残り（漢字・英語）だけを Claude に送る。
   * via は Claude を使ったかどうか（かな語だけなら 'local'）。
   */
  async suggestReadings(words: string[], opts: AiCallOptions = {}) {
    const out: { word: string; reading: string; auto: boolean }[] = [];
    const rest: string[] = [];
    for (const w of new Set(words)) {
      const r = localReading(w);
      if (r) out.push({ word: w, reading: r, auto: false });
      else rest.push(w);
    }
    let via: AiProvider['name'] = 'local';
    for (let i = 0; i < rest.length; i += 40) {
      const r = await withFallback((p) => p.suggestReadings(rest.slice(i, i + 40)), opts);
      if (r.via === 'claude') via = 'claude';
      out.push(...r.data.map((d) => ({ ...d, auto: r.via === 'claude' })));
    }
    return { data: out, via };
  },
  /** 件数が多いときは BULK_CHUNK 件ずつに分けて順に呼び、進み具合を返す */
  async suggestNotes(
    notes: Parameters<AiProvider['suggestNotes']>[0],
    existingTags: string[],
    onProgress?: (done: number, total: number) => void,
  ) {
    const out: Awaited<ReturnType<AiProvider['suggestNotes']>> = [];
    let via: AiProvider['name'] = 'claude';
    for (let i = 0; i < notes.length; i += BULK_CHUNK) {
      const chunk = notes.slice(i, i + BULK_CHUNK);
      // 前のまとまりで生まれた新しいタグも既存タグとして渡し、表記を揃える
      const known = [...new Set([...existingTags, ...out.flatMap((s) => s.tags)])];
      const r = await withFallback((p) => p.suggestNotes(chunk, known));
      out.push(...r.data);
      if (r.via === 'local') via = 'local';
      onProgress?.(Math.min(notes.length, i + chunk.length), notes.length);
    }
    return { data: out, via };
  },
};
