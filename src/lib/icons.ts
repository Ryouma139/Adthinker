import type { GraphNode } from '@/types/domain';

/**
 * キーワード → 連想イメージ（絵文字）。
 * 優先順位: ユーザーが設定したもの > AI が付けたもの（どちらも state.icons に保存）> この内蔵辞書
 * 絵文字にしているのは、端末内で即表示でき、画像生成なしで「ひと目で分かる」ため。
 */
const BUILTIN: [RegExp, string][] = [
  // 上から順に判定。より具体的な言葉を先に置く（外部脳 → 🗂️ を 脳 → 🧠 より前に）
  [/外部脳|メモ|記録|ノート/, '🗂️'],
  [/ADHD|脳|思考|頭/, '🧠'],
  [/集中|フォーカス|focus/i, '🎯'],
  [/気づき|発見|ひらめ/, '💡'],
  [/アイデア|案|発想/, '✨'],
  [/仕組み|システム|仕掛け/, '⚙️'],
  [/リリック|歌詞|ラップ|歌/, '🎤'],
  [/創作|表現|アート|絵/, '🎨'],
  [/学び|勉強|学習|知識/, '📚'],
  [/英語|English|外国語|言語/i, '🔤'],
  [/静寂|静か|沈黙/, '🌙'],
  [/夜|夜明け|月/, '🌙'],
  [/正確|精密/, '📏'],
  [/性格|人柄|自分/, '🪞'],
  [/地図|マップ|全体像/, '🗺️'],
  [/ノイズ|雑音|騒/, '📻'],
  [/ドーパミン|やる気|モチベ/, '⚡'],
  [/残響|響き|鐘/, '🔔'],
  [/poise|落ち着|平静|瞑想/i, '🧘'],
  [/音|曲|音楽|メロディ|フック/, '🎵'],
  [/本|読書/, '📖'],
  [/夢|眠|睡眠/, '😴'],
  [/時間|締切|期限/, '⏰'],
  [/タスク|やること|TODO/i, '✅'],
  [/計画|予定|スケジュール/, '📅'],
  [/仕事|会社|職場/, '💼'],
  [/不安|心配/, '🌧️'],
  [/疲れ|消耗|しんど/, '🔋'],
  [/心|感情|気持ち/, '❤️'],
  [/言葉|単語|ことば/, '💬'],
  [/光|太陽|朝/, '☀️'],
  [/海|水|波/, '🌊'],
  [/花|桜|春/, '🌸'],
  [/散歩|歩/, '🚶'],
  [/片付け|掃除|整理/, '🧹'],
  [/お金|予算|家計/, '💰'],
  [/友|仲間|コミュニティ/, '🤝'],
  [/運動|ジム|走/, '🏃'],
  [/食|料理|ごはん/, '🍙'],
];

export function builtinIcon(keyword: string): string | undefined {
  return BUILTIN.find(([re]) => re.test(keyword))?.[1];
}

/** グラフノードのキーワード名（タグは # を除いた名前、リリック語は語そのもの） */
export function keywordOf(n: GraphNode): string | undefined {
  if (n.kind === 'tag') return n.id.slice('tag:'.length);
  if (n.kind === 'word' || n.kind === 'keyword') return n.label;
  return undefined;
}

export function resolveIcon(keyword: string, icons: Record<string, string>): string | undefined {
  return icons[keyword] ?? builtinIcon(keyword);
}

/** 入力が「絵文字1つ程度」かどうか（文字やURLの混入を防ぐ） */
export function isEmojiLike(s: string): boolean {
  const t = s.trim();
  return t.length > 0 && t.length <= 16 && /\p{Extended_Pictographic}/u.test(t) && !/[A-Za-z0-9぀-ヿ一-鿿]/.test(t);
}

/* ---------- 自分の画像をイメージにする ---------- */

/** state.icons の値が画像（data URL）かどうか。絵文字と同じ場所に保存し、値で見分ける */
export function isImageIcon(v: string | undefined): v is string {
  return !!v && v.startsWith('data:image/');
}

const ICON_PX = 128;
/** 1 枚あたりの上限。ブラウザの保存領域と JSON 書き出しのサイズを圧迫しないため */
export const ICON_MAX_BYTES = 60_000;

/**
 * 画像ファイルを、中央を正方形に切り抜いて 128px に縮小した data URL にする。
 * 写真をそのまま保存すると数 MB になり、ブラウザの保存領域がすぐ埋まるため。
 */
export async function fileToIconDataUrl(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('画像ファイルを選んでください');
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = ICON_PX;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('画像を読み込めませんでした');
  ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, ICON_PX, ICON_PX);
  bitmap.close();
  // WebP（小さい）→ 非対応ブラウザは PNG
  let url = canvas.toDataURL('image/webp', 0.85);
  if (!url.startsWith('data:image/webp')) url = canvas.toDataURL('image/png');
  if (url.length > ICON_MAX_BYTES) url = canvas.toDataURL('image/jpeg', 0.7);
  if (url.length > ICON_MAX_BYTES) throw new Error('画像を小さくできませんでした。別の画像を試してください');
  return url;
}
