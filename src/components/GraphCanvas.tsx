import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Graph, GraphEdgeKind, GraphNode, Point } from '@/types/domain';
import { layoutGraph, neighborsOf, type LayoutKind } from '@/lib/graph';
import { isImageIcon } from '@/lib/icons';

interface Props {
  graph: Graph;
  layout?: LayoutKind;
  selectedId?: string | null;
  highlight?: string;
  onSelect?: (node: GraphNode | null) => void;
  compact?: boolean;
  /** キーワードノードの連想イメージ（絵文字）。返せばアイコン表示になる */
  iconOf?: (node: GraphNode) => string | undefined;
  /** 何も選ばれていない状態で背景をタップしたとき */
  onBackgroundTap?: () => void;
}

const W = 1000;
const H = 700;

const EDGE_STYLE: Record<GraphEdgeKind, { stroke: string; dash?: string }> = {
  link: { stroke: 'var(--c-blue)' },
  tag: { stroke: 'var(--c-green)', dash: '4 4' },
  word: { stroke: 'var(--c-pink)', dash: '2 3' },
  keyword: { stroke: 'var(--c-orange)', dash: '6 4' },
};

export function nodeFill(n: GraphNode): string {
  if (n.kind === 'note') return `var(--c-${n.color ?? 'blue'})`;
  if (n.kind === 'tag') return 'var(--c-green)';
  if (n.kind === 'word') return 'var(--c-pink)';
  return 'var(--c-orange)';
}

/**
 * SVG グラフ描画。パン（背景ドラッグ）・ズーム（ホイール）・ノードドラッグ・
 * ホバー時の近傍ハイライト（関係ないノードを薄くして認知負荷を下げる）に対応。
 */
export function GraphCanvas({ graph, layout = 'force', selectedId, highlight, onSelect, compact, iconOf, onBackgroundTap }: Props) {
  const base = useMemo(() => layoutGraph(graph, layout, W, H), [graph, layout]);
  const [pos, setPos] = useState<Map<string, Point>>(base);
  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  const [hover, setHover] = useState<string | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const clipId = `icon-clip-${useId().replace(/:/g, '')}`;
  const drag = useRef<{ mode: 'pan' | 'node'; id?: string; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);

  useEffect(() => setPos(base), [base]);

  const active = hover ?? selectedId ?? null;
  const near = useMemo(() => (active ? neighborsOf(graph, active) : null), [graph, active]);
  const q = highlight?.trim().toLowerCase();

  const toSvg = (cx: number, cy: number) => {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: ((cx - r.left) / r.width) * W, y: ((cy - r.top) / r.height) * H };
  };

  const onDown = (e: React.PointerEvent, id?: string) => {
    e.stopPropagation();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    const p = toSvg(e.clientX, e.clientY);
    if (id) {
      const np = pos.get(id)!;
      drag.current = { mode: 'node', id, sx: p.x, sy: p.y, ox: np.x, oy: np.y, moved: false };
    } else {
      drag.current = { mode: 'pan', sx: p.x, sy: p.y, ox: view.x, oy: view.y, moved: false };
    }
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const p = toSvg(e.clientX, e.clientY);
    const dx = p.x - d.sx, dy = p.y - d.sy;
    if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
    if (d.mode === 'pan') setView((v) => ({ ...v, x: d.ox + dx, y: d.oy + dy }));
    else setPos((m) => new Map(m).set(d.id!, { x: d.ox + dx / view.k, y: d.oy + dy / view.k }));
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.moved) return;
    if (d.mode === 'node') onSelect?.(graph.nodes.find((n) => n.id === d.id) ?? null);
    else if (selectedId || !onBackgroundTap) onSelect?.(null);
    else onBackgroundTap();
  };
  const onWheel = (e: React.WheelEvent) => {
    const p = toSvg(e.clientX, e.clientY);
    setView((v) => {
      const k = Math.min(3, Math.max(0.4, v.k * (e.deltaY < 0 ? 1.1 : 0.9)));
      return { k, x: p.x - ((p.x - v.x) / v.k) * k, y: p.y - ((p.y - v.y) / v.k) * k };
    });
  };

  const radius = (n: GraphNode) => (n.kind === 'note' ? 7 : 5) + Math.min(10, n.weight * 1.2);

  return (
    <div className={`graph-wrap ${compact ? 'compact' : ''}`}>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className="graph-svg"
        onPointerDown={(e) => onDown(e)}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onWheel={onWheel}
      >
        <defs>
          <clipPath id={clipId} clipPathUnits="objectBoundingBox">
            <circle cx={0.5} cy={0.5} r={0.5} />
          </clipPath>
        </defs>
        <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
          {graph.edges.map((e, i) => {
            const a = pos.get(e.source), b = pos.get(e.target);
            if (!a || !b) return null;
            const st = EDGE_STYLE[e.kind];
            const on = !near || (near.has(e.source) && near.has(e.target) && (e.source === active || e.target === active));
            return (
              <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={st.stroke} strokeDasharray={st.dash}
                strokeWidth={(e.weight ? 0.6 + e.weight * 3 : 1) * (on && near ? 1.6 : 1)} opacity={on ? 0.75 : 0.08}>
                {e.weight !== undefined && <title>類似度 {Math.round(e.weight * 100)}%</title>}
              </line>
            );
          })}
          {graph.nodes.map((n) => {
            const p = pos.get(n.id);
            if (!p) return null;
            const dim = (near && !near.has(n.id)) || (q && !n.label.toLowerCase().includes(q));
            const sel = n.id === selectedId;
            const r = radius(n);
            const icon = iconOf?.(n);
            const iconR = 15 + Math.min(9, n.weight * 1.5);
            return (
              <g key={n.id} transform={`translate(${p.x} ${p.y})`} opacity={dim ? 0.15 : 1}
                onPointerDown={(e) => onDown(e, n.id)} onPointerEnter={() => setHover(n.id)} onPointerLeave={() => setHover(null)}
                className="gnode">
                {sel && <circle r={(icon ? iconR : r) + 6} fill="none" stroke="var(--accent)" strokeWidth={2} />}
                {icon ? (
                  <>
                    <circle r={iconR} className={`icon-bg ${n.kind}`} />
                    {isImageIcon(icon) ? (
                      <image href={icon} x={-iconR + 2} y={-iconR + 2} width={(iconR - 2) * 2} height={(iconR - 2) * 2}
                        clipPath={`url(#${clipId})`} preserveAspectRatio="xMidYMid slice" />
                    ) : (
                      <text className="gicon" fontSize={iconR * 1.15} dy={iconR * 0.04}>{icon}</text>
                    )}
                  </>
                ) : n.kind === 'tag' ? (
                  <rect x={-r} y={-r} width={r * 2} height={r * 2} rx={3} fill={nodeFill(n)} transform="rotate(45)" />
                ) : (
                  <circle r={r} fill={nodeFill(n)} />
                )}
                {(!compact || n.kind === 'note' || sel) && (
                  <text y={(icon ? iconR : r) + 14} textAnchor="middle" className={`glabel ${n.kind}`}>{n.label}</text>
                )}
              </g>
            );
          })}
        </g>
      </svg>
      {!compact && (
        <div className="zoom-ctrl">
          <button onClick={() => setView((v) => ({ ...v, k: Math.min(3, v.k * 1.2) }))}>＋</button>
          <span>{Math.round(view.k * 100)}%</span>
          <button onClick={() => setView((v) => ({ ...v, k: Math.max(0.4, v.k / 1.2) }))}>－</button>
          <button onClick={() => { setView({ x: 0, y: 0, k: 1 }); setPos(base); }}>リセット</button>
        </div>
      )}
    </div>
  );
}
