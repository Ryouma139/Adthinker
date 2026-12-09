import type {
  AnalysisResult,
  KeywordHit,
  KeywordSource,
  LexiconEntry,
  Note,
  TextSegment,
} from '@/types/domain';
import { normalize, normalizeWithMap } from './normalize';

/**
 * キーワード抽出・照合（AI なし）。
 * 1. 表記の統一 … 照合は normalize() した文字列同士で行う（全角/半角・大小・カナ/かな）
 * 2. 言い換え辞書 … リリック語の aliases と読みを、その語の「代表表記」にまとめる
 * 3. TF-IDF   … 「この文章ではよく出るが、他のメモではあまり出ない語」を重要とみなす
 * 新語候補はカタカナ/漢字/英単語の連続から拾う。kuromoji.js 等へ差し替える場合は extractCandidates を置き換える。
 */

const STOP = new Set(
  [
    'こと', 'もの', 'ため', 'よう', 'これ', 'それ', 'あれ', 'ここ', '今日', '時間', '自分', '最近', '少し', '大事',
    'the', 'and', 'for', 'you', 'with', 'that', 'this', 'what', 'when', 'how', 'your', 'are', 'was', 'can',
  ].map(normalize),
);

export const WIKILINK_RE = /\[\[([^\]]+)\]\]/g;
export const HASHTAG_RE = /#([^\s#、。,.!?！？]+)/g;

export function extractWikiLinks(text: string): string[] {
  return [...text.matchAll(WIKILINK_RE)].map((m) => m[1].trim());
}

export function extractHashtags(text: string): string[] {
  return [...text.matchAll(HASHTAG_RE)].map((m) => m[1].trim());
}

/** 辞書にない語の候補（カタカナ2文字以上 / 漢字2文字以上 / 英単語3文字以上）。キーは元の表記 */
export function extractCandidates(text: string): Map<string, number> {
  const re = /[\p{Script=Katakana}ー]{2,}|[\p{Script=Han}]{2,}|[A-Za-z][A-Za-z'-]{2,}/gu;
  const counts = new Map<string, number>();
  for (const m of text.normalize('NFKC').matchAll(re)) {
    const w = m[0];
    if (STOP.has(normalize(w))) continue;
    counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  return counts;
}

/* ---------- 辞書 ---------- */

export interface Dictionary {
  /** 正規化した表記 → 代表表記 */
  surfaces: Map<string, string>;
  /** 代表表記 → 種類（ハイライトの色） */
  sources: Map<string, KeywordSource>;
  /** 代表表記 → リリック語 id（グラフで使う） */
  lexiconIds: Map<string, string>;
  /** 代表表記 → 別表記（表示用） */
  variants: Map<string, Set<string>>;
  re: RegExp | null;
}

const MIN_LEN = 2;

/**
 * 既知語辞書。代表表記を先に登録した順に決める:
 *   リリック語（+ 言い換え・読み）→ タグ → メモのタイトル
 * 言い換えがタグ名と同じなら、そのタグもリリック語の代表表記にまとまる（例: #フォーカス → 集中）。
 */
export function buildDictionary(notes: Note[], lexicon: LexiconEntry[]): Dictionary {
  const surfaces = new Map<string, string>();
  const sources = new Map<string, KeywordSource>();
  const lexiconIds = new Map<string, string>();
  const variants = new Map<string, Set<string>>();
  const tagNames = new Set(notes.flatMap((n) => n.tags));

  const add = (surface: string, canonical: string) => {
    const norm = normalize(surface.trim());
    if (norm.length < MIN_LEN || surfaces.has(norm)) return;
    surfaces.set(norm, canonical);
    if (surface !== canonical) {
      const v = variants.get(canonical) ?? new Set();
      v.add(surface);
      variants.set(canonical, v);
    }
  };

  for (const w of lexicon) {
    const c = w.word.trim();
    if (normalize(c).length < MIN_LEN || surfaces.has(normalize(c))) continue;
    add(c, c);
    lexiconIds.set(c, w.id);
    sources.set(c, tagNames.has(c) ? 'tag' : 'lexicon');
    (w.aliases ?? []).forEach((a) => add(a, c));
    // 読みは 3 文字以上のときだけ（「ほん」が「にほん」に当たるような誤一致を防ぐ）
    if (normalize(w.reading).length >= 3) add(w.reading, c);
  }
  for (const t of tagNames) {
    const norm = normalize(t);
    if (surfaces.has(norm)) {
      // 言い換えでリリック語にまとまったタグは、タグ色で表示
      const c = surfaces.get(norm)!;
      if (sources.get(c) === 'lexicon') sources.set(c, 'tag');
      continue;
    }
    add(t, t);
    sources.set(t, 'tag');
  }
  for (const n of notes) {
    const norm = normalize(n.title);
    if (surfaces.has(norm) || norm.length < MIN_LEN) continue;
    add(n.title, n.title);
    sources.set(n.title, 'note');
  }

  const list = [...surfaces.keys()].sort((a, b) => b.length - a.length);
  const re = list.length ? new RegExp(list.map(escapeRe).join('|'), 'g') : null;
  return { surfaces, sources, lexiconIds, variants, re };
}

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 代表表記を返す（辞書にない語は undefined） */
export function canonicalOf(term: string, dict: Dictionary): string | undefined {
  return dict.surfaces.get(normalize(term));
}

interface Match {
  start: number;
  end: number;
  canonical: string;
}

/** 正規化した文字列で照合し、元の文字列の位置で返す（最長一致優先） */
export function matchTerms(text: string, dict: Dictionary): Match[] {
  if (!dict.re || !text) return [];
  const { norm, map } = normalizeWithMap(text);
  const out: Match[] = [];
  dict.re.lastIndex = 0;
  for (const m of norm.matchAll(dict.re)) {
    const i = m.index ?? 0;
    out.push({ start: map[i], end: map[i + m[0].length], canonical: dict.surfaces.get(m[0])! });
  }
  return out;
}

/** テキストを既知語でハイライト用セグメントに分割する */
export function segmentText(text: string, dict: Dictionary): TextSegment[] {
  const matches = matchTerms(text, dict);
  if (matches.length === 0) return [{ text }];
  const out: TextSegment[] = [];
  let last = 0;
  for (const m of matches) {
    if (m.start > last) out.push({ text: text.slice(last, m.start) });
    out.push({ text: text.slice(m.start, m.end), source: dict.sources.get(m.canonical), canonical: m.canonical });
    last = m.end;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

/* ---------- 語の数え上げ ---------- */

export interface TermCounts {
  /** 語（既知語は代表表記、新語は元の表記）→ 回数 */
  counts: Map<string, number>;
  known: Set<string>;
  /** 既知語ごとに実際に出てきた表記 */
  seen: Map<string, Set<string>>;
}

/**
 * 文章中の語を数える。既知語を先に数え、その部分を伏せてから新語候補を拾う
 * （「集中」が既知なら「集中」を新語として二重に数えない）。
 */
export function countTerms(text: string, dict: Dictionary, opts: { tags?: string[]; exclude?: string } = {}): TermCounts {
  const counts = new Map<string, number>();
  const known = new Set<string>();
  const seen = new Map<string, Set<string>>();
  const inc = (k: string, n = 1) => counts.set(k, (counts.get(k) ?? 0) + n);

  const matches = matchTerms(text, dict);
  let masked = '';
  let last = 0;
  for (const m of matches) {
    masked += text.slice(last, m.start) + ' ';
    last = m.end;
    if (m.canonical === opts.exclude) continue;
    inc(m.canonical);
    known.add(m.canonical);
    const s = seen.get(m.canonical) ?? new Set();
    s.add(text.slice(m.start, m.end));
    seen.set(m.canonical, s);
  }
  masked += text.slice(last);

  // 付いているタグ・[[リンク]] は本文に出てこなくても、その文章の語として数える
  for (const t of opts.tags ?? []) {
    const c = canonicalOf(t, dict) ?? t;
    if (c === opts.exclude) continue;
    inc(c);
    known.add(c);
  }
  for (const l of extractWikiLinks(text)) {
    const c = canonicalOf(l, dict);
    if (c && c !== opts.exclude && !known.has(c)) { inc(c); known.add(c); }
  }

  for (const [w, c] of extractCandidates(masked)) inc(w, c);
  return { counts, known, seen };
}

/* ---------- TF-IDF ---------- */

export type Vector = Map<string, number>;

export interface Corpus {
  dict: Dictionary;
  /** 語 → その語を含むメモの数 */
  df: Map<string, number>;
  n: number;
  vectors: Map<string, Vector>;
  terms: Map<string, TermCounts>;
}

export function idf(term: string, c: Pick<Corpus, 'df' | 'n'>): number {
  return Math.log((c.n + 1) / ((c.df.get(term) ?? 0) + 1)) + 1;
}

/** tf（回数 / 総語数）× idf を L2 正規化したベクトル */
export function vectorize(tc: TermCounts, c: Pick<Corpus, 'df' | 'n'>): Vector {
  const total = [...tc.counts.values()].reduce((a, b) => a + b, 0) || 1;
  const v: Vector = new Map();
  let sq = 0;
  for (const [t, n] of tc.counts) {
    // 既知語（自分で登録した言葉）は少し重く見る
    const w = (n / total) * idf(t, c) * (tc.known.has(t) ? 1.5 : 1);
    v.set(t, w);
    sq += w * w;
  }
  const norm = Math.sqrt(sq) || 1;
  for (const [t, w] of v) v.set(t, w / norm);
  return v;
}

export function cosine(a: Vector, b: Vector): number {
  const [s, l] = a.size < b.size ? [a, b] : [b, a];
  let dot = 0;
  for (const [t, w] of s) dot += w * (l.get(t) ?? 0);
  return dot;
}

/** 2 つのベクトルの類似に効いている語（寄与の大きい順） */
export function sharedTerms(a: Vector, b: Vector, limit = 5): string[] {
  return [...a]
    .filter(([t]) => b.has(t))
    .map(([t, w]) => [t, w * b.get(t)!] as const)
    .sort((x, y) => y[1] - x[1])
    .slice(0, limit)
    .map(([t]) => t);
}

function noteText(n: Note) {
  return `${n.title}\n${n.body}`;
}

export function buildCorpus(notes: Note[], lexicon: LexiconEntry[]): Corpus {
  const dict = buildDictionary(notes, lexicon);
  const terms = new Map<string, TermCounts>();
  const df = new Map<string, number>();
  for (const n of notes) {
    // 自分のタイトルは自分の語に数えない（タイトル一致だけで似ていると判定しないため）
    const tc = countTerms(noteText(n), dict, { tags: n.tags, exclude: canonicalOf(n.title, dict) === n.title ? n.title : undefined });
    terms.set(n.id, tc);
    for (const t of tc.counts.keys()) df.set(t, (df.get(t) ?? 0) + 1);
  }
  const base = { df, n: notes.length };
  const vectors = new Map([...terms].map(([id, tc]) => [id, vectorize(tc, base)]));
  return { dict, df, n: notes.length, vectors, terms };
}

/** メモの重要語（TF-IDF の大きい順）。既知語を優先 */
export function noteKeywords(noteId: string, corpus: Corpus, limit = 10): { term: string; weight: number; known: boolean }[] {
  const v = corpus.vectors.get(noteId);
  const tc = corpus.terms.get(noteId);
  if (!v || !tc) return [];
  return [...v]
    .map(([term, weight]) => ({ term, weight, known: tc.known.has(term) }))
    .sort((a, b) => Number(b.known) - Number(a.known) || b.weight - a.weight)
    .slice(0, limit);
}

/* ---------- 書き出し分析 ---------- */

const NEW_LIMIT = 12;

export function analyzeText(text: string, notes: Note[], lexicon: LexiconEntry[]): AnalysisResult {
  const corpus = buildCorpus(notes, lexicon);
  const { dict } = corpus;
  const segments = segmentText(text, dict);
  const tc = countTerms(text, dict);
  const vec = vectorize(tc, corpus);
  const maxW = Math.max(1e-9, ...vec.values());

  const keywords: KeywordHit[] = [...tc.counts].map(([term, count]) => {
    const isKnown = tc.known.has(term);
    const linked = extractWikiLinks(text).some((l) => canonicalOf(l, dict) === term);
    return {
      term,
      count,
      source: isKnown ? (linked ? 'link' : dict.sources.get(term) ?? 'note') : 'new',
      score: (vec.get(term) ?? 0) / maxW,
      variants: [...(tc.seen.get(term) ?? [])].filter((s) => normalize(s) !== normalize(term)),
    };
  });
  keywords.sort((a, b) => Number(a.source === 'new') - Number(b.source === 'new') || b.score - a.score);
  // 新語候補は重要度の高いものだけ（ありふれた語を出しすぎない）
  let newCount = 0;
  const trimmed = keywords.filter((k) => k.source !== 'new' || newCount++ < NEW_LIMIT);

  const related = notes
    .map((note) => {
      const nv = corpus.vectors.get(note.id)!;
      return { note, score: cosine(vec, nv), shared: sharedTerms(vec, nv, 4) };
    })
    .filter((r) => r.score > 0.05 && r.shared.length > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 6);

  const sentences = text.split(/[。．.!?！？\n]+/).filter((s) => s.trim()).length;
  const chars = text.replace(/\s/g, '').length;
  return {
    keywords: trimmed,
    segments,
    related,
    stats: {
      chars,
      sentences,
      avgSentence: sentences ? Math.round(chars / sentences) : 0,
      readingMinutes: Math.max(1, Math.round(chars / 500)),
    },
  };
}
