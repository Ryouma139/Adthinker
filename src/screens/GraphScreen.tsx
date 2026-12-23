import { useEffect, useMemo, useState } from 'react';
import { useStore } from '@/store/store';
import { navigate } from '@/lib/router';
import { buildGraph, DEFAULT_GRAPH_OPTIONS, neighborsOf, type GraphOptions, type LayoutKind } from '@/lib/graph';
import { GraphCanvas, nodeFill } from '@/components/GraphCanvas';
import { Icon } from '@/components/Icon';
import type { GraphEdgeKind, GraphNode } from '@/types/domain';
import { keywordOf, resolveIcon } from '@/lib/icons';
import { IconEditor } from '@/components/IconEditor';
import { ai } from '@/lib/ai';

const EDGE_LABEL: Record<GraphEdgeKind, string> = {
  link: 'リンク [[ ]]',
  tag: 'タグ',
  word: 'リリック語',
  keyword: '共通キーワード',
};

/** ② キーワードのつながりをノードで可視化 */
export function GraphScreen() {
  const { state, dispatch } = useStore();
  const [opt, setOpt] = useState<GraphOptions>({ ...DEFAULT_GRAPH_OPTIONS, edges: { ...DEFAULT_GRAPH_OPTIONS.edges, keyword: true } });
  const [layout, setLayout] = useState<LayoutKind>('circle');
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<GraphNode | null>(null);
  const [showIcons, setShowIcons] = useState(true);
  const [iconBusy, setIconBusy] = useState(false);
  const [iconMsg, setIconMsg] = useState<string | null>(null);
  // 狭い画面では凡例が地図を覆うので、最初は畳んでおく
  const [expanded, setExpanded] = useState(false);
  const [legendOpen, setLegendOpen] = useState(() => typeof window === 'undefined' || window.innerWidth > 900);

  // 全画面表示中は Esc で閉じる
  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setExpanded(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expanded]);

  const graph = useMemo(() => buildGraph(state.notes, state.lexicon, opt), [state.notes, state.lexicon, opt]);
  const neighbors = sel ? [...neighborsOf(graph, sel.id)].filter((id) => id !== sel.id).map((id) => graph.nodes.find((n) => n.id === id)!).filter(Boolean) : [];
  const selNote = sel?.kind === 'note' ? state.notes.find((n) => n.id === sel.refId) : undefined;
  const selWord = sel?.kind === 'word' ? state.lexicon.find((w) => w.id === sel.refId) : undefined;

  const iconOf = (n: GraphNode) => {
    const k = keywordOf(n);
    return k ? resolveIcon(k, state.icons) : undefined;
  };
  const keywords = [...new Set(graph.nodes.map(keywordOf).filter((k): k is string => !!k))];
  const missing = keywords.filter((k) => !state.icons[k]);

  /** AI は「ユーザーが設定していない」キーワードだけにイメージを付ける */
  const autoIcons = async () => {
    if (missing.length === 0) return;
    setIconBusy(true);
    setIconMsg(null);
    try {
      const { data, via } = await ai.suggestIcons(missing);
      dispatch({ type: 'icon/set', entries: Object.fromEntries(data.map((d) => [d.keyword, d.emoji])) });
      setIconMsg(`${data.length} 語にイメージを付けました${via === 'local' ? '（簡易モード：内蔵辞書のみ）' : ''}`);
      setShowIcons(true);
    } catch (e) {
      setIconMsg(`うまくいきませんでした：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setIconBusy(false);
    }
  };

  return (
    <div className="screen graph-screen">
      <div className="graph-toolbar">
        <div className="chip-wrap">
          {(Object.keys(EDGE_LABEL) as GraphEdgeKind[]).map((k) => (
            <button key={k} className={`toggle t-${k} ${opt.edges[k] ? 'on' : ''}`}
              onClick={() => setOpt((o) => ({ ...o, edges: { ...o.edges, [k]: !o.edges[k] } }))}>
              {EDGE_LABEL[k]}
            </button>
          ))}
        </div>
        <div className="row gap">
          <button className={`toggle ${showIcons ? 'on' : ''}`} onClick={() => setShowIcons(!showIcons)}>🖼 イメージ表示</button>
          <button className="ai-btn" onClick={autoIcons} disabled={iconBusy || missing.length === 0}
            title={missing.length === 0 ? 'すべてのキーワードにイメージがあります' : `${missing.length} 語が未設定`}>
            <Icon name="sparkle" size={14} /> {iconBusy ? '考えています…' : 'AIでイメージを付ける'}
          </button>
        </div>
        <div className="search graph-search">
          <Icon name="search" size={15} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ノードを検索" title="一致しないノードは薄くなります" />
        </div>
        <div className="seg">
          {(['force', 'circle', 'radial'] as LayoutKind[]).map((l) => (
            <button key={l} className={layout === l ? 'on' : ''} onClick={() => setLayout(l)}>
              {{ force: 'フォース', circle: 'サークル', radial: '同心円' }[l]}
            </button>
          ))}
        </div>
      </div>

      <div className={`graph-main ${expanded ? 'expanded' : ''}`}>
        <div className="graph-stage">
          <GraphCanvas graph={graph} layout={layout} selectedId={sel?.id} highlight={q} onSelect={setSel} iconOf={showIcons ? iconOf : undefined}
            onBackgroundTap={() => setExpanded((v) => !v)} />
          <button className="expand-btn" onClick={() => setExpanded((v) => !v)} title={expanded ? '元の大きさに戻す（Esc）' : '地図を全画面で表示'}>
            {expanded ? <><Icon name="close" size={13} /> 閉じる</> : '⤢ 全画面'}
          </button>
          {iconMsg && <div className="icon-toast small" onClick={() => setIconMsg(null)}>{iconMsg}</div>}
          <details className="legend" open={legendOpen} onToggle={(e) => setLegendOpen(e.currentTarget.open)}>
            <summary className="side-title">凡例</summary>
            <div className="side-title">ノード</div>
            <div><span className="dot dot-blue" /> メモ（色＝分類）</div>
            <div><span className="diamond" /> タグ{showIcons && <span className="muted">（緑の枠）</span>}</div>
            <div><span className="dot dot-pink" /> リリック語{showIcons && <span className="muted">（ピンクの枠）</span>}</div>
            <div className="side-title">線</div>
            <div><i className="ln ln-link" /> リンク</div>
            <div><i className="ln ln-tag" /> タグ</div>
            <div><i className="ln ln-word" /> リリック語</div>
            <div><i className="ln ln-keyword" /> 共通キーワード</div>
          </details>
          <div className="graph-status muted small">{graph.nodes.length} ノード ・ {graph.edges.length} つながり<span className="graph-hint"> ・ ドラッグで移動 / ホイールでズーム</span></div>
        </div>

        <aside className={`panel detail ${sel ? 'open' : ''}`}>
          {sel ? (
            <>
              <div className="between">
                <span className="kind-pill" style={{ background: nodeFill(sel) }}>{{ note: 'メモ', tag: 'タグ', word: 'リリック語', keyword: 'キーワード' }[sel.kind]}</span>
                <button className="ghost sm" onClick={() => setSel(null)}><Icon name="close" size={14} /></button>
              </div>
              <h2>{sel.label}</h2>
              {keywordOf(sel) && <IconEditor keyword={keywordOf(sel)!} />}
              {selNote && <p className="detail-body">{selNote.body.slice(0, 160)}</p>}
              {selWord && (
                <>
                  <p className="muted">{selWord.reading}</p>
                  <p className="detail-body">{selWord.meaning}</p>
                </>
              )}
              <div className="side-title">つながっている {neighbors.length} 件</div>
              {neighbors.map((n) => (
                <button key={n.id} className="rel-row" onClick={() => setSel(n)}>
                  <span className="dot" style={{ background: nodeFill(n) }} /> {n.label}
                </button>
              ))}
              {selNote && (
                <button className="primary full" onClick={() => { dispatch({ type: 'note/select', id: selNote.id }); navigate('notes'); }}>
                  メモを開く
                </button>
              )}
              {selWord && <button className="primary full" onClick={() => navigate('lyrics')}>リリック集で見る</button>}
            </>
          ) : (
            <div className="muted small pad">
              ノードをクリックすると詳細と、つながっている要素が表示されます。<br /><br />
              マウスを乗せると関係のないノードが薄くなり、見るべきところだけが残ります。
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
