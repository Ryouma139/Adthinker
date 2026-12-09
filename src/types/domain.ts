/**
 * ADThinker ドメインモデル
 * 画面はすべてこの型を介してデータを扱う。バックエンド導入時もこの型を API 契約として使う。
 */

export type ID = string;
export type ISODate = string;

/** ADHD 向けに「意味」ではなく「色」で直感的に仕分けるためのラベル */
export type NoteColor = 'blue' | 'green' | 'orange' | 'pink' | 'violet' | 'gray';

/** メモがどこから来たか（OCR 取り込み・クイックキャプチャなど） */
export type NoteSource = 'typed' | 'quick' | 'ocr' | 'analyze';

export interface Note {
  id: ID;
  title: string;
  body: string;
  tags: string[];
  color: NoteColor;
  /** 未整理（インボックス）かどうか。思いついた瞬間はとにかく放り込む */
  inbox: boolean;
  pinned: boolean;
  source: NoteSource;
  createdAt: ISODate;
  updatedAt: ISODate;
}

/** リリック集（独自の単語帳）の 1 語 */
export interface LexiconEntry {
  id: ID;
  word: string;
  /** ひらがな読み。五十音インデックスと韻（母音キー）の計算に使う */
  reading: string;
  /** 読みを Claude が自動で付けた（本人がまだ確認していない）とき true */
  readingAuto?: boolean;
  /** 別の表記（言い換え）。照合ではこの語と同じ扱いになる（例: 集中 ← フォーカス, focus） */
  aliases?: string[];
  meaning: string;
  examples: string[];
  tags: string[];
  favorite: boolean;
  createdAt: ISODate;
}

export type PostKind = 'word' | 'lyric' | 'question';
/** 公開中: ja ／ 準備中: en, zh */
export type CommunityLang = 'ja' | 'en' | 'zh';

export interface CommunityPost {
  id: ID;
  author: string;
  avatarHue: number;
  lang: CommunityLang;
  kind: PostKind;
  content: string;
  /** kind === 'word' のとき紹介している単語 */
  word?: string;
  likes: number;
  liked: boolean;
  replies: number;
  createdAt: ISODate;
}

/* ---------- グラフ ---------- */

export type GraphNodeKind = 'note' | 'tag' | 'word' | 'keyword';
export type GraphEdgeKind = 'link' | 'tag' | 'word' | 'keyword';

export interface GraphNode {
  id: string;
  label: string;
  kind: GraphNodeKind;
  /** 接続数などから算出する重み。ノード半径に反映 */
  weight: number;
  color?: NoteColor;
  refId?: ID;
}

export interface GraphEdge {
  source: string;
  target: string;
  kind: GraphEdgeKind;
  /** 共通キーワードの線の強さ（TF-IDF のコサイン類似度 0〜1） */
  weight?: number;
}

export interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface Point {
  x: number;
  y: number;
}

/* ---------- 文章分析 ---------- */

export type KeywordSource = 'tag' | 'lexicon' | 'note' | 'link' | 'new';

export interface KeywordHit {
  /** 代表表記（言い換えは代表にまとめる） */
  term: string;
  count: number;
  source: KeywordSource;
  /** TF-IDF による重要度（0〜1、この文章の中での相対値） */
  score: number;
  /** 文章中に実際に出てきた、代表と異なる表記（フォーカス → 集中 など） */
  variants: string[];
}

export interface TextSegment {
  text: string;
  source?: KeywordSource;
  /** 一致した語の代表表記。text と違えば「言い換え」で一致したことを示す */
  canonical?: string;
}

export interface RelatedNote {
  note: Note;
  /** TF-IDF ベクトルのコサイン類似度（0〜1） */
  score: number;
  /** 類似に効いている共通語（重要な順） */
  shared: string[];
}

export interface AnalysisResult {
  keywords: KeywordHit[];
  segments: TextSegment[];
  related: RelatedNote[];
  stats: { chars: number; sentences: number; avgSentence: number; readingMinutes: number };
}

/* ---------- OCR ---------- */

export interface OcrResult {
  text: string;
  confidence: number;
}

/** OCR エンジンの差し替え口（tesseract.js / Cloud Vision など） */
export interface OcrProvider {
  name: string;
  recognize(image: Blob, onProgress?: (p: number) => void): Promise<OcrResult>;
}

/* ---------- タスク分解 ---------- */

export interface TaskStep {
  id: ID;
  text: string;
  /** 目安の分数（最大15分） */
  minutes: number;
  done: boolean;
}

export interface Task {
  id: ID;
  title: string;
  steps: TaskStep[];
  /** AI が出した「動き出すためのひとこと」 */
  hint?: string;
  createdAt: ISODate;
}

/* ---------- AI ---------- */

/** AI は提案だけ行い、採用するかはユーザーが決める */
export interface NoteSuggestion {
  title: string;
  tags: string[];
  color: NoteColor;
  reason: string;
}

export interface TaskBreakdown {
  steps: { text: string; minutes: number }[];
  hint: string;
}

/** AI の差し替え口。'claude'（サーバ経由）/ 'local'（簡易ルール、オフライン用） */
export interface AiProvider {
  name: 'claude' | 'local';
  suggestNote(note: Pick<Note, 'title' | 'body' | 'tags'>, existingTags: string[]): Promise<NoteSuggestion>;
  /** 複数メモをまとめて提案（1 回の呼び出しで最大 15 件。タグの表記が揃う） */
  suggestNotes(notes: Pick<Note, 'id' | 'title' | 'body' | 'tags'>[], existingTags: string[]): Promise<(NoteSuggestion & { id: ID })[]>;
  breakdownTask(task: string, context?: string): Promise<TaskBreakdown>;
  /** キーワードごとに連想される絵文字を 1 つ（最大 40 語ずつ） */
  suggestIcons(keywords: string[]): Promise<{ keyword: string; emoji: string }[]>;
  /** 漢字・英語などの読み（ひらがな）。最大 40 語ずつ */
  suggestReadings(words: string[]): Promise<{ word: string; reading: string }[]>;
}

/* ---------- ルーティング ---------- */

export type RouteKey = 'home' | 'notes' | 'graph' | 'analyze' | 'lyrics' | 'ocr' | 'community' | 'admin';
