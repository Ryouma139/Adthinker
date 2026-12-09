import { toHiragana } from './kana';

/**
 * 表記の統一。照合の前に両側をこの形にそろえる。
 * - NFKC: 全角英数→半角、半角カナ→全角カナ、①→1 など
 * - 小文字化: ADHD / adhd / ＡＤＨＤ を同じに
 * - カタカナ→ひらがな: ノイズ / のいず を同じに
 * 表示は元の表記のまま。照合だけに使う。
 */
export function normalize(s: string): string {
  return toHiragana(s.normalize('NFKC').toLowerCase());
}

/**
 * 正規化しつつ「正規化後の位置 → 元の文字列の位置」の対応表も作る。
 * 照合は正規化後の文字列で行い、ハイライトは元の文字列に戻して描くため。
 * map[i] = 正規化後 i 文字目の元位置。map[norm.length] = 元の長さ。
 */
export function normalizeWithMap(s: string): { norm: string; map: number[] } {
  let norm = '';
  const map: number[] = [];
  let i = 0;
  for (const ch of s) {
    const n = normalize(ch);
    for (let k = 0; k < n.length; k++) map.push(i);
    norm += n;
    i += ch.length;
  }
  map.push(s.length);
  return { norm, map };
}

/** 入力されたタグが既存タグの表記ゆれなら、既存の表記を返す（#ＡＤＨＤ → ADHD） */
export function canonicalTag(input: string, existing: Iterable<string>): string {
  const t = input.replace(/^#/, '').normalize('NFKC').trim();
  const key = normalize(t);
  for (const e of existing) if (normalize(e) === key) return e;
  return t;
}
