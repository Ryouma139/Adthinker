import type { NoteColor } from '@/types/domain';

/**
 * 簡易モードの色（分類）判定。AI を使わず、ルールだけで決める。
 *
 * 1. 文章を「意味のまとまり」に区切る（タイトル / 改行 / 。！？）
 * 2. まとまりごとに、各分類の手がかり語の重みを足して、そのまとまりの分類を 1 つ決める
 *    （「ノートに歌詞を書いた」→ 歌詞(2) > ノート(1) で 創作）
 * 3. まとまりの判定を、重み付きで集計して全体の分類を決める（タイトルは 1.5 倍）
 * 最初に当たったものではなく、文章全体でいちばん多く語られている分類を選ぶ。
 */

type Cue = [RegExp, number, string];

/** 手がかり語。重み 2 = その分類だとほぼ言える語、1 = 傾向がある語 */
const CUES: Record<Exclude<NoteColor, 'gray'>, Cue[]> = {
  pink: [
    [/歌詞|作詞|リリック|lyric/i, 2, '歌詞'],
    [/韻|ライム|rhyme/i, 2, '韻'],
    [/フック|サビ|メロディ|作曲/, 2, '曲づくり'],
    [/ラップ|ポエム|(?<![詩])詩(?!人)/, 2, '詩・ラップ'],
    [/創作|小説|物語|イラスト/, 2, '創作'],
    // 「歌詞」「作曲」は上で数えているので、ここでは重ねて数えない
    [/(?<!作)曲|歌(?!詞)|音楽/, 1, '曲'],
  ],
  green: [
    [/勉強|学習|授業|講義|教科書|試験|テスト勉強/, 2, '勉強'],
    [/学んだ|学び|習った|教わった/, 2, '学び'],
    [/読書|本を読|論文/, 2, '読書'],
    [/知識|研究|仕組みを知/, 2, '知識'],
    [/(?<![日基資見手])本(?![当来日])/, 1, '本'],
    [/ノート|覚え|調べ/, 1, 'ノート'],
    [/脳|大脳|小脳|前頭/, 1, '脳'],
  ],
  orange: [
    [/アイデア|アイディア|ひらめ|思いつ|思い付/, 2, 'アイデア'],
    [/企画|新機能|試してみ|やってみたい/, 2, '企画'],
    [/(?<![提答図方])案(?![内件外])/, 1, '案'],
    [/ふと|面白|できたら|かもしれない|かも[。？?]/, 1, 'ふと'],
  ],
  violet: [
    [/気づ|気付/, 2, '気づき'],
    [/わかった|分かった|実感|発見|腑に落ち/, 2, 'わかった'],
    [/振り返|自己分析/, 2, '振り返り'],
    [/自分|理由|感じ/, 1, '自分'],
  ],
  blue: [
    [/計画|方針|段取り|戦略|設計|手順/, 2, '計画'],
    [/仕組み|システム|ルール化/, 2, '仕組み'],
    [/検討|比較|どうする|どうしよう/, 2, '検討'],
    [/考え|整理|まとめ/, 1, '考え'],
  ],
};

export const COLOR_LABEL: Record<NoteColor, string> = {
  gray: '未分類', blue: '考え', green: '学び', orange: 'アイデア', pink: '創作', violet: '気づき',
};

/** 意味のまとまり（タイトル・行・文）に区切る */
export function segments(title: string, body: string): { text: string; weight: number }[] {
  const out: { text: string; weight: number }[] = [];
  if (title.trim() && title !== '無題のメモ') out.push({ text: title, weight: 1.5 });
  for (const s of body.split(/[\n。！？!?]+/)) {
    const t = s.replace(/^#+\s*/, '').trim();
    if (t) out.push({ text: t, weight: 1 });
  }
  return out;
}

export interface ColorJudgement {
  color: NoteColor;
  /** 分類ごとの合計点（説明・テスト用） */
  scores: Partial<Record<NoteColor, number>>;
  /** 決め手になった手がかり語 */
  cues: string[];
  reason: string;
}

export function judgeColor(title: string, body: string): ColorJudgement {
  const total: Partial<Record<NoteColor, number>> = {};
  const cueHits = new Map<NoteColor, Map<string, number>>();

  for (const seg of segments(title, body)) {
    // このまとまりの中での各分類の点数（同じ手がかりは 1 回だけ数える）
    let best: { color: NoteColor; score: number; labels: string[] } | null = null;
    for (const [color, cues] of Object.entries(CUES) as [NoteColor, Cue[]][]) {
      let score = 0;
      const labels: string[] = [];
      for (const [re, w, label] of cues) {
        if (re.test(seg.text)) {
          score += w;
          labels.push(label);
        }
      }
      if (score > 0 && (!best || score > best.score)) best = { color, score, labels };
    }
    if (!best) continue;
    // まとまりごとに 1 つの分類に投票（点数 × まとまりの重み）
    total[best.color] = (total[best.color] ?? 0) + best.score * seg.weight;
    const m = cueHits.get(best.color) ?? new Map();
    best.labels.forEach((l) => m.set(l, (m.get(l) ?? 0) + 1));
    cueHits.set(best.color, m);
  }

  const ranked = (Object.entries(total) as [NoteColor, number][]).sort((a, b) => b[1] - a[1]);
  if (ranked.length === 0) {
    return { color: 'gray', scores: {}, cues: [], reason: '分類の手がかりになる言葉が見つからなかったため、未分類にしました（簡易モード）' };
  }
  const [color] = ranked[0];
  const cues = [...(cueHits.get(color) ?? new Map<string, number>())].sort((a, b) => b[1] - a[1]).map(([l]) => l).slice(0, 3);
  const runnerUp = ranked[1];
  const reason =
    `「${cues.join('」「')}」に関する内容がいちばん多いため「${COLOR_LABEL[color]}」にしました` +
    (runnerUp ? `（次点：${COLOR_LABEL[runnerUp[0]]}）` : '') +
    '（簡易モード）';
  return { color, scores: total, cues, reason };
}
