import type { Graph, GraphEdge, GraphEdgeKind, GraphNode, LexiconEntry, Note, Point } from '@/types/domain';
import { buildCorpus, canonicalOf, cosine, extractWikiLinks, type Corpus } from './keywords';
import { normalize } from './normalize';

export interface GraphOptions {
  edges: Record<GraphEdgeKind, boolean>;
  /** 指定するとそのメモから hops 以内のノードだけを返す（ローカルグラフ） */
  focusNoteId?: string;
  hops?: number;
}

export const DEFAULT_GRAPH_OPTIONS: GraphOptions = {
  edges: { link: true, tag: true, word: true, keyword: false },
};

/** 共通キーワードの線を引く類似度の下限と、1 メモあたりの最大本数 */
const SIM_MIN = 0.15;
const SIM_TOP_K = 3;

/**
 * メモ・タグ・リリック語からグラフを構築する。照合はすべて表記統一 + 言い換え辞書を通す。
 * - link    : [[メモ名]] によるメモ間リンク（表記ゆれを許容）
 * - tag     : メモ → タグ（#フォーカス と #集中 のような言い換えは 1 つのタグにまとまる）
 * - word    : メモにリリック集の語（またはその言い換え・読み）が登場
 * - keyword : 2 つのメモの TF-IDF ベクトルのコサイン類似度が高い（ありふれた語の共有では線を引かない）
 */
export function buildGraph(notes: Note[], lexicon: LexiconEntry[], opt: GraphOptions, corpus?: Corpus): Graph {
  const c = corpus ?? buildCorpus(notes, lexicon);
  const { dict } = c;
  const nodes = new Map<string, GraphNode>();
  const edges: GraphEdge[] = [];
  const add = (n: GraphNode) => { if (!nodes.has(n.id)) nodes.set(n.id, n); };
  const byTitle = new Map(notes.map((n) => [normalize(n.title), n]));
  const lexById = new Map(lexicon.map((w) => [w.id, w]));

  for (const n of notes) add({ id: `note:${n.id}`, label: n.title, kind: 'note', weight: 1, color: n.color, refId: n.id });

  for (const n of notes) {
    const from = `note:${n.id}`;
    if (opt.edges.link) {
      const seen = new Set<string>();
      for (const l of extractWikiLinks(n.body)) {
        const t = byTitle.get(normalize(l));
        if (t && t.id !== n.id && !seen.has(t.id)) {
          seen.add(t.id);
          edges.push({ source: from, target: `note:${t.id}`, kind: 'link' });
        }
      }
    }
    if (opt.edges.tag) {
      for (const t of new Set(n.tags.map((t) => canonicalOf(t, dict) ?? t))) {
        add({ id: `tag:${t}`, label: `#${t}`, kind: 'tag', weight: 1 });
        edges.push({ source: from, target: `tag:${t}`, kind: 'tag' });
      }
    }
    if (opt.edges.word) {
      for (const term of c.terms.get(n.id)?.known ?? []) {
        const wid = dict.lexiconIds.get(term);
        const w = wid ? lexById.get(wid) : undefined;
        if (!w) continue;
        add({ id: `word:${w.id}`, label: w.word, kind: 'word', weight: 1, refId: w.id });
        edges.push({ source: from, target: `word:${w.id}`, kind: 'word' });
      }
    }
  }

  if (opt.edges.keyword) {
    const sims: { i: number; j: number; s: number }[] = [];
    for (let i = 0; i < notes.length; i++)
      for (let j = i + 1; j < notes.length; j++) {
        const s = cosine(c.vectors.get(notes[i].id)!, c.vectors.get(notes[j].id)!);
        if (s >= SIM_MIN) sims.push({ i, j, s });
      }
    // 各メモについて似ている上位 K 件だけ残す（線が増えすぎて読めなくなるのを防ぐ）
    const top = new Map<number, Set<number>>();
    for (let i = 0; i < notes.length; i++) {
      const mine = sims.filter((x) => x.i === i || x.j === i).sort((a, b) => b.s - a.s).slice(0, SIM_TOP_K);
      top.set(i, new Set(mine.map((x) => (x.i === i ? x.j : x.i))));
    }
    for (const { i, j, s } of sims) {
      if (top.get(i)!.has(j) || top.get(j)!.has(i))
        edges.push({ source: `note:${notes[i].id}`, target: `note:${notes[j].id}`, kind: 'keyword', weight: s });
    }
  }

  // 重み = 次数
  for (const e of edges) {
    nodes.get(e.source)!.weight++;
    nodes.get(e.target)!.weight++;
  }

  let result: Graph = { nodes: [...nodes.values()], edges };
  if (opt.focusNoteId) result = neighborhood(result, `note:${opt.focusNoteId}`, opt.hops ?? 2);
  return result;
}

export function neighborhood(g: Graph, center: string, hops: number): Graph {
  const keep = new Set([center]);
  let frontier = new Set([center]);
  for (let h = 0; h < hops; h++) {
    const next = new Set<string>();
    for (const e of g.edges) {
      if (frontier.has(e.source) && !keep.has(e.target)) next.add(e.target);
      if (frontier.has(e.target) && !keep.has(e.source)) next.add(e.source);
    }
    next.forEach((n) => keep.add(n));
    frontier = next;
  }
  return {
    nodes: g.nodes.filter((n) => keep.has(n.id)),
    edges: g.edges.filter((e) => keep.has(e.source) && keep.has(e.target)),
  };
}

export function neighborsOf(g: Graph, id: string): Set<string> {
  const s = new Set<string>([id]);
  for (const e of g.edges) {
    if (e.source === id) s.add(e.target);
    if (e.target === id) s.add(e.source);
  }
  return s;
}

/* ---------- レイアウト ---------- */

export type LayoutKind = 'force' | 'circle' | 'radial';

/** 決定的な疑似乱数（再描画のたびに配置が変わらないように） */
function seeded(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10000) / 10000;
}

export function layoutGraph(g: Graph, kind: LayoutKind, w: number, h: number): Map<string, Point> {
  if (kind === 'circle') return circle(g, w, h);
  if (kind === 'radial') return radial(g, w, h);
  return force(g, w, h);
}

/** メモ以外のノード → つながっているメモの角度（メモを円周に均等に並べたとき）の円平均 */
function anchorAngles(g: Graph, noteAngle: Map<string, number>): Map<string, number> {
  const acc = new Map<string, { x: number; y: number }>();
  for (const e of g.edges) {
    for (const [a, b] of [[e.source, e.target], [e.target, e.source]] as const) {
      const ang = noteAngle.get(a);
      if (ang === undefined || noteAngle.has(b)) continue;
      const v = acc.get(b) ?? { x: 0, y: 0 };
      v.x += Math.cos(ang); v.y += Math.sin(ang);
      acc.set(b, v);
    }
  }
  const out = new Map<string, number>();
  for (const [id, v] of acc) out.set(id, Math.atan2(v.y, v.x));
  return out;
}

const TAU = Math.PI * 2;
const norm = (a: number) => ((a % TAU) + TAU) % TAU;

/**
 * 円周上の並び順：メモを均等に置いたときの角度を基準に、タグやリリック語を
 * つながっているメモのすぐ隣へ並べる（線が短くなる）。
 */
function circleOrder(g: Graph): GraphNode[] {
  const notes = g.nodes.filter((n) => n.kind === 'note');
  const others = g.nodes.filter((n) => n.kind !== 'note');
  if (!notes.length) return [...g.nodes].sort((a, b) => a.kind.localeCompare(b.kind));
  const noteAngle = new Map(notes.map((n, i) => [n.id, (i / notes.length) * TAU]));
  const anchor = anchorAngles(g, noteAngle);
  // つながりのないノードは最後（2π 寄り）に回す
  const key = (n: GraphNode) => {
    const na = noteAngle.get(n.id);
    if (na !== undefined) return na;
    const a = anchor.get(n.id);
    return a === undefined ? TAU + 1 : norm(a) + 1e-6;
  };
  const rank = (k: string) => (k === 'note' ? 0 : k === 'word' ? 1 : 2); // メモの直後にリリック語
  return [...notes, ...others].sort((a, b) => key(a) - key(b) || rank(a.kind) - rank(b.kind) || a.label.localeCompare(b.label));
}

function circle(g: Graph, w: number, h: number) {
  const pos = new Map<string, Point>();
  const r = Math.min(w, h) * 0.4;
  const sorted = circleOrder(g);
  sorted.forEach((n, i) => {
    const a = (i / sorted.length) * TAU - Math.PI / 2;
    pos.set(n.id, { x: w / 2 + Math.cos(a) * r, y: h / 2 + Math.sin(a) * r });
  });
  return pos;
}

/** 種類ごとの同心円：メモ（内）→ リリック語 → タグ（外）。外側のノードはつながるメモの方角に寄せる */
function radial(g: Graph, w: number, h: number) {
  const pos = new Map<string, Point>();
  const rings: Record<string, number> = { note: 0.16, word: 0.3, keyword: 0.3, tag: 0.44 };
  const notes = g.nodes.filter((n) => n.kind === 'note');
  const noteAngle = new Map(notes.map((n, i) => [n.id, (i / Math.max(1, notes.length)) * TAU - Math.PI / 2]));
  const anchor = anchorAngles(g, noteAngle);
  const groups = new Map<string, GraphNode[]>();
  g.nodes.forEach((n) => groups.set(n.kind, [...(groups.get(n.kind) ?? []), n]));
  for (const [k, list] of groups) {
    const r = Math.min(w, h) * rings[k];
    if (k === 'note') {
      list.forEach((n) => {
        const a = noteAngle.get(n.id)!;
        pos.set(n.id, { x: w / 2 + Math.cos(a) * r, y: h / 2 + Math.sin(a) * r });
      });
      continue;
    }
    // 目標の角度順に並べ、重ならない最小間隔を保ちつつ目標に近づける
    const want = list
      .map((n, i) => ({ n, a: norm(anchor.get(n.id) ?? (i / list.length) * TAU) }))
      .sort((x, y) => x.a - y.a);
    const gap = Math.min(TAU / Math.max(1, want.length), 46 / r);
    const ang = want.map((x) => x.a);
    for (let pass = 0; pass < 40; pass++)
      for (let i = 1; i < ang.length; i++) {
        const d = ang[i] - ang[i - 1];
        if (d < gap) { const push = (gap - d) / 2; ang[i - 1] -= push; ang[i] += push; }
      }
    want.forEach((x, i) => pos.set(x.n.id, { x: w / 2 + Math.cos(ang[i]) * r, y: h / 2 + Math.sin(ang[i]) * r }));
  }
  return pos;
}

/** シンプルな力学モデル（ノード数 ~300 程度まで想定。超える場合は Web Worker 化） */
function force(g: Graph, w: number, h: number, iterations = 320) {
  const P = g.nodes.map((n) => ({
    id: n.id,
    x: w / 2 + (seeded(n.id) - 0.5) * w * 0.6,
    y: h / 2 + (seeded(n.id + '#') - 0.5) * h * 0.6,
    vx: 0,
    vy: 0,
    m: 1 + n.weight * 0.15,
  }));
  const idx = new Map(P.map((p, i) => [p.id, i]));
  // リリック語の線は短く・強く引き寄せる
  const E = g.edges.map((e) => {
    const word = e.kind === 'word';
    return [idx.get(e.source)!, idx.get(e.target)!, word ? 0.4 : 1, word ? 0.16 : 0.08] as const;
  });
  const k = Math.sqrt((w * h) / Math.max(1, P.length)) * 0.55;

  for (let it = 0; it < iterations; it++) {
    const t = 1 - it / iterations;
    for (let i = 0; i < P.length; i++)
      for (let j = i + 1; j < P.length; j++) {
        const a = P[i], b = P[j];
        let dx = a.x - b.x, dy = a.y - b.y;
        const d2 = dx * dx + dy * dy || 0.01;
        const f = (k * k) / d2;
        dx *= f; dy *= f;
        a.vx += dx / a.m; a.vy += dy / a.m;
        b.vx -= dx / b.m; b.vy -= dy / b.m;
      }
    for (const [s, tg, len, str] of E) {
      const a = P[s], b = P[tg];
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 0.01;
      const f = (d - k * len) / d * str;
      a.vx += dx * f; a.vy += dy * f;
      b.vx -= dx * f; b.vy -= dy * f;
    }
    for (const p of P) {
      p.vx += (w / 2 - p.x) * 0.004;
      p.vy += (h / 2 - p.y) * 0.004;
      const sp = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
      const max = 12 * t + 0.5;
      if (sp > max) { p.vx = (p.vx / sp) * max; p.vy = (p.vy / sp) * max; }
      p.x = Math.min(w - 30, Math.max(30, p.x + p.vx));
      p.y = Math.min(h - 30, Math.max(30, p.y + p.vy));
      p.vx *= 0.6; p.vy *= 0.6;
    }
  }
  return new Map(P.map((p) => [p.id, { x: p.x, y: p.y }]));
}
