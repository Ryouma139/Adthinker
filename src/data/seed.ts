import type { CommunityPost, LexiconEntry, Note } from '@/types/domain';

const d = (daysAgo: number, h = 10): string => {
  const t = new Date();
  t.setDate(t.getDate() - daysAgo);
  t.setHours(h, 0, 0, 0);
  return t.toISOString();
};

export const seedNotes: Note[] = [
  {
    id: 'n1',
    title: '頭の中が散らかる理由',
    body:
      '# 気づき\n考えが同時に3つ以上走ると、どれも終わらない。\n書き出すと[[外部脳]]に預けられて楽になる。\n\n# 次の一歩\n- 朝5分のブレインダンプ\n- #集中 を邪魔するものをリスト化',
    tags: ['ADHD', '集中', '気づき'],
    color: 'violet',
    inbox: false,
    pinned: true,
    source: 'typed',
    createdAt: d(6),
    updatedAt: d(0, 9),
  },
  {
    id: 'n2',
    title: '外部脳',
    body:
      '記憶に頼らず、すべてを外に置く仕組み。\nメモ・グラフ・リリック集をつなげて[[頭の中が散らかる理由]]を解決する。\nキーワードでつながると、思考が地図になる。',
    tags: ['仕組み', '気づき'],
    color: 'blue',
    inbox: false,
    pinned: false,
    source: 'typed',
    createdAt: d(5),
    updatedAt: d(1),
  },
  {
    id: 'n3',
    title: '新曲のフック案',
    body:
      '夜明け前の静寂、ノイズを抱きしめて\n散らかった言葉が 地図になる\n#リリック の韻：静寂 / 正確 / 性格',
    tags: ['リリック', '創作'],
    color: 'pink',
    inbox: false,
    pinned: true,
    source: 'typed',
    createdAt: d(3),
    updatedAt: d(0, 11),
  },
  {
    id: 'n4',
    title: 'ノートの写し：脳の構造',
    body:
      '大脳・小脳・脳幹がそれぞれ役割を持つ。\n前頭前野は集中と計画を担当。ドーパミンが少ないと動き出しが遅くなる。',
    tags: ['学び', 'ADHD'],
    color: 'green',
    inbox: false,
    pinned: false,
    source: 'ocr',
    createdAt: d(2),
    updatedAt: d(2),
  },
  {
    id: 'n5',
    title: 'ふと思ったこと',
    body: '散歩中に浮かんだ：言葉のストックを韻でソートできたら面白い。リリック集に機能追加？',
    tags: ['アイデア'],
    color: 'orange',
    inbox: true,
    pinned: false,
    source: 'quick',
    createdAt: d(0, 8),
    updatedAt: d(0, 8),
  },
  {
    id: 'n6',
    title: 'タスクを小さくする',
    body:
      '大きいタスクは見るだけで疲れる。15分で終わる単位まで分ける。\nドーパミンを小さく何度も出す。#集中',
    tags: ['集中', '仕組み'],
    color: 'green',
    inbox: false,
    pinned: false,
    source: 'typed',
    createdAt: d(4),
    updatedAt: d(3),
  },
  {
    id: 'n7',
    title: '英語フレーズ collect',
    body: 'stream of consciousness — 意識の流れ。\nnoise / poise / choice で韻が踏める。#リリック',
    tags: ['英語', 'リリック'],
    color: 'pink',
    inbox: true,
    pinned: false,
    source: 'quick',
    createdAt: d(1, 21),
    updatedAt: d(1, 21),
  },
];

export const seedLexicon: LexiconEntry[] = [
  { id: 'w1', word: '静寂', reading: 'せいじゃく', meaning: '物音ひとつなく静まりかえっていること。', examples: ['夜明け前の静寂'], tags: ['情景'], favorite: true, createdAt: d(3) },
  { id: 'w2', word: '正確', reading: 'せいかく', meaning: '正しく確かなこと。', examples: [], tags: ['韻候補'], favorite: false, createdAt: d(3) },
  { id: 'w3', word: '性格', reading: 'せいかく', meaning: 'その人に特有の感情や意志の傾向。', examples: [], tags: ['韻候補'], favorite: false, createdAt: d(3) },
  { id: 'w4', word: '地図', reading: 'ちず', meaning: '土地の様子を縮尺して表したもの。比喩で「全体像」。', examples: ['思考が地図になる'], tags: ['比喩'], favorite: true, createdAt: d(5) },
  { id: 'w5', word: 'ノイズ', reading: 'のいず', aliases: ['雑音', 'noise'], meaning: '雑音。不要な情報。', examples: ['ノイズを抱きしめて'], tags: ['情景'], favorite: false, createdAt: d(2) },
  { id: 'w6', word: '外部脳', reading: 'がいぶのう', aliases: ['セカンドブレイン', '第二の脳'], meaning: '記憶や思考を外部ツールに預けること（造語）。', examples: [], tags: ['造語'], favorite: true, createdAt: d(5) },
  { id: 'w7', word: 'ドーパミン', reading: 'どーぱみん', aliases: ['dopamine'], meaning: 'やる気や快感に関わる神経伝達物質。', examples: [], tags: ['学び'], favorite: false, createdAt: d(2) },
  { id: 'w8', word: '残響', reading: 'ざんきょう', meaning: '音が鳴り止んだ後も響き残ること。', examples: ['言葉の残響'], tags: ['情景'], favorite: false, createdAt: d(1) },
  { id: 'w9', word: '集中', reading: 'しゅうちゅう', aliases: ['フォーカス', 'focus'], meaning: '一つのことに意識を集めること。', examples: [], tags: ['ADHD'], favorite: false, createdAt: d(6) },
  { id: 'w10', word: 'poise', reading: 'ぽいず', meaning: '落ち着き、平静。', examples: ['find my poise in the noise'], tags: ['英語'], favorite: false, createdAt: d(1) },
];

export const seedPosts: CommunityPost[] = [
  { id: 'p1', author: 'mika', avatarHue: 330, lang: 'ja', kind: 'word', word: '木漏れ日', content: '英語に一語で訳せない言葉。光の粒が落ちてくる感じが好き。', likes: 42, liked: false, replies: 8, createdAt: d(0, 7) },
  { id: 'p2', author: 'ren_k', avatarHue: 200, lang: 'ja', kind: 'lyric', content: '散らかった部屋も 散らかった頭も\nひとつずつ名前をつければ 地図になる', likes: 27, liked: true, replies: 3, createdAt: d(0, 6) },
  { id: 'p3', author: 'yui', avatarHue: 140, lang: 'ja', kind: 'question', content: '気が散りやすくても新しい言葉を覚えるコツってありますか？ 私は色と気分でタグ付けしてます。', likes: 15, liked: false, replies: 12, createdAt: d(1) },
  { id: 'p4', author: 'sora', avatarHue: 40, lang: 'ja', kind: 'word', word: '面映ゆい', content: '照れくさくて相手の顔をまっすぐ見られない感じ。響きがやわらかくて好き。', likes: 33, liked: false, replies: 5, createdAt: d(1, 15) },
  { id: 'p5', author: 'taro', avatarHue: 260, lang: 'ja', kind: 'question', content: '韻を踏むとき母音で探してます。「あいう」系のおすすめ単語ありますか？', likes: 9, liked: false, replies: 6, createdAt: d(2) },
];
