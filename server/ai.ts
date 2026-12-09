/**
 * Claude を呼ぶサーバ側の処理。ブラウザには API キーを渡さないため、
 * Vite の開発サーバ（vite.config.ts）や本番のサーバからこの関数を呼ぶ。
 *
 * 認証: `ant auth login`（推奨）または環境変数 ANTHROPIC_API_KEY。
 * 認証情報がなければ 503 を返し、クライアントは簡易ルール（ローカル）に切り替える。
 */
import Anthropic, { CredentialsError } from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { entriesFromResponse, reportUsage } from './usage';

const MODEL = 'claude-opus-5-5';

let client: Anthropic | null = null;
function getClient(): Anthropic {
  client ??= new Anthropic();
  return client;
}

/** API キーを明示して使う（Cloudflare Workers のシークレットなど）。呼ばなければ SDK の既定の認証情報を使う */
export function configureAi(opts: { apiKey: string }) {
  client = new Anthropic({ apiKey: opts.apiKey });
}

export class AiUnavailableError extends Error {}

const COLOR_GUIDE = `色の意味:
- blue: 考え・思考の整理
- green: 学び・知識・勉強したこと
- orange: アイデア・思いつき
- pink: 創作・歌詞・表現
- violet: 気づき・自分についての発見
- gray: どれにも当てはまらない`;

/* ---------- ① メモの整理提案 ---------- */

const NoteSuggestionSchema = z.object({
  title: z.string().describe('メモの内容がひと目で分かる短いタイトル（20文字以内）'),
  tags: z.array(z.string()).describe('タグ 1〜3 個。# は付けない'),
  color: z.enum(['blue', 'green', 'orange', 'pink', 'violet', 'gray']),
  reason: z.string().describe('なぜこの分類にしたかを 1 文で'),
});

const SUGGEST_SYSTEM = `あなたは ADHD のある人の「外部脳」メモアプリで、メモの仕分けを手伝うアシスタントです。
ユーザーは思いついたことを分類せずに放り込んでいます。あなたはタイトル・タグ・色の「候補」を出し、採用するかはユーザーが決めます。

方針:
- タグは既存タグを優先して使う。同じ意味の新しいタグを作ると、つながりが分断されてしまうため。既存タグで表せないときだけ新しいタグを作る。
- タグは 1〜3 個に絞る。多すぎると仕分けの負担が戻ってくる。
- タイトルは本文の言葉を活かして短く。元のタイトルが十分良ければそのまま返す。
- reason はやさしく短い日本語で。

${COLOR_GUIDE}`;

export async function suggestNote(input: { title: string; body: string; tags: string[]; existingTags: string[] }) {
  const prompt = `<existing_tags>${input.existingTags.join('、') || '（まだありません）'}</existing_tags>
<note>
<title>${input.title}</title>
<current_tags>${input.tags.join('、')}</current_tags>
<body>${input.body}</body>
</note>`;

  const res = await call((c) =>
    c.beta.messages.parse({
      model: MODEL,
      max_tokens: 2000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      // 短い分類タスクなので low で十分（速さ優先）
      output_config: { effort: 'low', format: betaZodOutputFormat(NoteSuggestionSchema) },
      system: SUGGEST_SYSTEM,
      messages: [{ role: 'user', content: prompt }],
    }),
  );
  const out = res.parsed_output!;
  return { ...out, tags: [...new Set(out.tags.map((t) => t.replace(/^#/, '').trim()).filter(Boolean))].slice(0, 3) };
}

/* ---------- ①' インボックスをまとめて整理 ---------- */

const BulkSuggestionSchema = z.object({
  suggestions: z.array(NoteSuggestionSchema.extend({ id: z.string().describe('入力メモの id をそのまま返す') })),
});

const BULK_EXTRA = `
今回は複数のメモをまとめて仕分けます。
- 各メモに 1 つずつ、入力と同じ id で候補を返す。
- 同じテーマのメモには同じタグを付け、メモ同士がつながるようにする（新しいタグを作る場合も、このまとまりの中で表記を揃える）。`;

export const BULK_MAX = 15;

export async function suggestNotes(input: {
  notes: { id: string; title: string; body: string; tags: string[] }[];
  existingTags: string[];
}) {
  const notes = input.notes.slice(0, BULK_MAX);
  const prompt = `<existing_tags>${input.existingTags.join('、') || '（まだありません）'}</existing_tags>
<notes>
${notes
  .map((n) => `<note id="${n.id}">\n<title>${n.title}</title>\n<current_tags>${n.tags.join('、')}</current_tags>\n<body>${n.body}</body>\n</note>`)
  .join('\n')}
</notes>`;

  const res = await call((c) =>
    c.beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: betaZodOutputFormat(BulkSuggestionSchema) },
      system: SUGGEST_SYSTEM + BULK_EXTRA,
      messages: [{ role: 'user', content: prompt }],
    }),
  );
  const ids = new Set(notes.map((n) => n.id));
  return res.parsed_output!.suggestions
    .filter((s) => ids.has(s.id))
    .map((s) => ({ ...s, tags: [...new Set(s.tags.map((t) => t.replace(/^#/, '').trim()).filter(Boolean))].slice(0, 3) }));
}

/* ---------- ③ キーワードの連想イメージ（絵文字） ---------- */

const IconSchema = z.object({
  icons: z.array(
    z.object({
      keyword: z.string().describe('入力のキーワードをそのまま返す'),
      emoji: z.string().describe('連想される絵文字を 1 つだけ'),
    }),
  ),
});

const ICON_SYSTEM = `あなたは思考整理アプリで、キーワードをノード（アイコン）として見せるための絵文字を選びます。
ADHD のある人が、文字を読まなくても「どの言葉か」をひと目で思い出せることが目的です。

ルール:
- 各キーワードに、最も連想しやすい絵文字を 1 つだけ選ぶ（文字や記号は付けない）。
- 抽象的な言葉は、比喩的で具体的なイメージにする（例: 静寂 → 🌙、ドーパミン → ⚡）。
- 意味が違うキーワード同士には、なるべく違う絵文字を使い、見分けられるようにする。`;

export const ICON_MAX = 40;

export async function suggestIcons(input: { keywords: string[] }) {
  const keywords = [...new Set(input.keywords.map((k) => k.trim()).filter(Boolean))].slice(0, ICON_MAX);
  const res = await call((c) =>
    c.beta.messages.parse({
      model: MODEL,
      max_tokens: 4000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: betaZodOutputFormat(IconSchema) },
      system: ICON_SYSTEM,
      messages: [{ role: 'user', content: `<keywords>\n${keywords.join('\n')}\n</keywords>` }],
    }),
  );
  const wanted = new Set(keywords);
  return res.parsed_output!.icons
    .filter((i) => wanted.has(i.keyword) && /\p{Extended_Pictographic}/u.test(i.emoji))
    .map((i) => ({ keyword: i.keyword, emoji: [...new Intl.Segmenter().segment(i.emoji.trim())][0]?.segment ?? i.emoji }));
}

/* ---------- ④ 言葉の読み（ひらがな） ---------- */

const ReadingSchema = z.object({
  readings: z.array(
    z.object({
      word: z.string().describe('入力の言葉をそのまま返す'),
      reading: z.string().describe('ひらがなの読み（長音は「ー」）'),
    }),
  ),
});

const READING_SYSTEM = `あなたは単語帳アプリで、言葉の読みをひらがなで付けます。読みは韻（母音）の検索に使われます。

ルール:
- 読みはひらがなと長音「ー」だけで書く。漢字・カタカナ・英字・記号は使わない。
- 漢字の言葉は、最も一般的な読みにする。造語は自然な読み方にする（例: 外部脳 → がいぶのう）。
- 英語などの外来語は、日本語で一般的なカタカナ発音をひらがなにする（例: poise → ぽいず、noise → のいず）。
- 実際の発音に近い長音は「ー」で書く（例: dopamine → どーぱみん）。`;

export const READING_MAX = 40;

export async function suggestReadings(input: { words: string[] }) {
  const words = [...new Set(input.words.map((w) => w.trim()).filter(Boolean))].slice(0, READING_MAX);
  const res = await call((c) =>
    c.beta.messages.parse({
      model: MODEL,
      max_tokens: 4000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: betaZodOutputFormat(ReadingSchema) },
      system: READING_SYSTEM,
      messages: [{ role: 'user', content: `<words>\n${words.join('\n')}\n</words>` }],
    }),
  );
  const wanted = new Set(words);
  return res.parsed_output!.readings
    .map((r) => ({ word: r.word, reading: r.reading.normalize('NFKC').replace(/[\s・]/g, '').replace(/[ァ-ヶ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60)) }))
    .filter((r) => wanted.has(r.word) && /^[ぁ-ゖー]+$/.test(r.reading));
}

/* ---------- ② タスクを 15 分単位に分解 ---------- */

const BreakdownSchema = z.object({
  steps: z.array(
    z.object({
      text: z.string().describe('動詞で始まる具体的な行動。1 ステップ 1 行動'),
      minutes: z.number().int().describe('目安の分数（1〜15）'),
    }),
  ),
  hint: z.string().describe('最初の一歩を踏み出すための、短く前向きなひとこと'),
});

const BREAKDOWN_SYSTEM = `あなたは ADHD のある人のタスク分解を手伝うアシスタントです。
大きなタスクは見るだけで疲れてしまい、着手できなくなります。そこで、すぐ動ける小さなステップに分けます。

ルール:
- 各ステップは 15 分以内で終わる、具体的で目に見える行動にする（「考える」「頑張る」ではなく「〇〇を開いて見出しを3つ書く」）。
- 最初のステップは 2〜5 分でできるとても小さなものにする。着手のハードルを下げることがいちばん大事。
- ステップ数は 3〜8 個。これ以上必要なら、最後に「続きを分解する」ステップを置く。
- 判断や迷いが必要な箇所は、選択肢を絞った形で書く。
- hint は責めない、やさしい日本語で 1 文。`;

export async function breakdownTask(input: { task: string; context?: string }) {
  const prompt = `<task>${input.task}</task>${input.context ? `\n<context>${input.context}</context>` : ''}`;
  const res = await call((c) =>
    c.beta.messages.parse({
      model: MODEL,
      max_tokens: 4000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: betaZodOutputFormat(BreakdownSchema) },
      system: BREAKDOWN_SYSTEM,
      messages: [{ role: 'user', content: prompt }],
    }),
  );
  const out = res.parsed_output!;
  return {
    hint: out.hint,
    steps: out.steps.slice(0, 10).map((s) => ({ text: s.text, minutes: Math.min(15, Math.max(1, Math.round(s.minutes))) })),
  };
}

/* ---------- 共通 ---------- */

type Parsed = Parameters<typeof entriesFromResponse>[1] & { parsed_output: unknown };

async function call<T extends Parsed>(fn: (c: Anthropic) => Promise<T>): Promise<T> {
  let res: T;
  try {
    res = await fn(getClient());
  } catch (e) {
    if (e instanceof CredentialsError || e instanceof Anthropic.AuthenticationError) {
      throw new AiUnavailableError('Claude の認証情報がありません（ant auth login または ANTHROPIC_API_KEY）');
    }
    throw e;
  }
  // 断られた応答も課金されることがあるので、結果を確かめる前に使用量を記録に回す
  reportUsage(entriesFromResponse(MODEL, res));
  if (res.stop_reason === 'refusal') throw new Error('この内容には AI 提案を出せませんでした');
  if (res.parsed_output == null) throw new Error('AI の応答を読み取れませんでした');
  return res;
}
