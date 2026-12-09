/** かな処理：五十音インデックスと韻（母音キー）の算出 */

const VOWEL_GROUPS: Record<string, string> = {
  a: 'あかさたなはまやらわがざだばぱぁゃゎ',
  i: 'いきしちにひみりぎじぢびぴぃ',
  u: 'うくすつぬふむゆるぐずづぶぷぅゅゔ',
  e: 'えけせてねへめれげぜでべぺぇ',
  o: 'おこそとのほもよろをごぞどぼぽぉょ',
};

const VOWEL_OF = new Map<string, string>();
for (const [v, chars] of Object.entries(VOWEL_GROUPS)) for (const c of chars) VOWEL_OF.set(c, v);

const SMALL_YOON = new Set(['ゃ', 'ゅ', 'ょ', 'ぁ', 'ぃ', 'ぅ', 'ぇ', 'ぉ']);

export function toHiragana(s: string): string {
  return s.replace(/[ァ-ヶ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60));
}

/**
 * 読みを母音列に変換する。韻検索のキー。
 * 例: せいじゃく → eiau / せいかく → eiau
 */
export function vowelKey(reading: string): string {
  const h = toHiragana(reading.toLowerCase());
  let out = '';
  for (const ch of h) {
    if (/[a-z]/.test(ch)) {
      if ('aiueo'.includes(ch)) out += ch;
      continue;
    }
    if (ch === 'ん') { out += 'n'; continue; }
    if (ch === 'っ') continue;
    if (ch === 'ー') { out += out.slice(-1); continue; }
    const v = VOWEL_OF.get(ch);
    if (!v) continue;
    // 拗音（きゃ等）は直前の母音を置き換える
    if (SMALL_YOON.has(ch) && out.length > 0) out = out.slice(0, -1) + v;
    else out += v;
  }
  return out;
}

/** 末尾 n 母音が一致すれば韻を踏んでいるとみなす */
export function rhymes(a: string, b: string, tail = 2): boolean {
  const ka = vowelKey(a);
  const kb = vowelKey(b);
  if (ka.length < tail || kb.length < tail) return false;
  return ka.slice(-tail) === kb.slice(-tail);
}

export const KANA_ROWS = ['あ', 'か', 'さ', 'た', 'な', 'は', 'ま', 'や', 'ら', 'わ'] as const;
export type KanaRow = (typeof KANA_ROWS)[number];

const ROW_CHARS: Record<KanaRow, string> = {
  あ: 'あいうえおぁぃぅぇぉゔ',
  か: 'かきくけこがぎぐげご',
  さ: 'さしすせそざじずぜぞ',
  た: 'たちつてとだぢづでどっ',
  な: 'なにぬねの',
  は: 'はひふへほばびぶべぼぱぴぷぺぽ',
  ま: 'まみむめも',
  や: 'やゆよゃゅょ',
  ら: 'らりるれろ',
  わ: 'わをんゎ',
};

/** 読みの頭文字から行（あ/か/さ…）を返す。英字なら A–Z の大文字 */
export function indexKey(reading: string, word: string): string {
  const first = word.trim()[0] ?? '';
  if (/[a-z]/i.test(first)) return first.toUpperCase();
  const h = toHiragana(reading.trim())[0] ?? '';
  for (const row of KANA_ROWS) if (ROW_CHARS[row].includes(h)) return row;
  return '#';
}

/**
 * アプリ内で確実に決められる読み。ひらがな・カタカナ（と長音・空白）だけの言葉ならひらがなに直して返す。
 * 漢字や英字を含む場合は undefined（Claude に任せる）。
 */
export function localReading(word: string): string | undefined {
  const w = word.normalize('NFKC').trim();
  if (!w || !/^[ぁ-ゖァ-ヺー・\s]+$/.test(w)) return undefined;
  return toHiragana(w).replace(/[・\s]/g, '');
}

/** 読みとして使える文字列か（ひらがなと長音のみ） */
export function isHiraganaReading(s: string): boolean {
  return /^[ぁ-ゖー]+$/.test(s);
}
