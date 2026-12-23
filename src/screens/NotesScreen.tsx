import { useMemo, useState } from 'react';
import { useStore } from '@/store/store';
import { relativeTime } from '@/lib/router';
import { buildGraph, DEFAULT_GRAPH_OPTIONS } from '@/lib/graph';
import { buildCorpus, buildDictionary, noteKeywords, segmentText } from '@/lib/keywords';
import { canonicalTag } from '@/lib/normalize';
import { GraphCanvas } from '@/components/GraphCanvas';
import { Icon } from '@/components/Icon';
import { tagHue } from '@/components/Sidebar';
import { AiSuggestCard } from '@/components/AiSuggestCard';
import { BulkOrganizeButton } from '@/components/BulkOrganize';
import type { Note, NoteColor } from '@/types/domain';
import { NARROW, useMediaQuery } from '@/lib/useMediaQuery';

type Filter = 'all' | 'inbox' | 'pinned';
type View = 'editor' | 'board';
const COLORS: NoteColor[] = ['gray', 'blue', 'green', 'orange', 'pink', 'violet'];
const COLOR_LABEL: Record<NoteColor, string> = {
  gray: '未分類', blue: '考え', green: '学び', orange: 'アイデア', pink: '創作', violet: '気づき',
};

/** ① メモを可視化：リスト + エディタ + つながりパネル / 色分けボード */
export function NotesScreen() {
  const { state, dispatch } = useStore();
  const [filter, setFilter] = useState<Filter>('all');
  const [view, setView] = useState<View>('editor');
  const [q, setQ] = useState('');
  // スマホ幅では「一覧」と「エディタ」を切り替えて 1 画面ずつ見せる
  const narrow = useMediaQuery(NARROW);
  const [mobileEditing, setMobileEditing] = useState(false);

  const list = useMemo(() => {
    let l = [...state.notes].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt));
    if (filter === 'inbox') l = l.filter((n) => n.inbox);
    if (filter === 'pinned') l = l.filter((n) => n.pinned);
    if (q) l = l.filter((n) => `${n.title}${n.body}${n.tags.join()}`.toLowerCase().includes(q.toLowerCase()));
    return l;
  }, [state.notes, filter, q]);

  const note = state.notes.find((n) => n.id === state.selectedNoteId) ?? null;
  const open = (id: string) => { dispatch({ type: 'note/select', id }); setMobileEditing(true); };
  const showEditor = !narrow || (mobileEditing && !!note);
  const showList = !narrow || !showEditor;

  return (
    <div className="screen notes-screen">
      <header className="screen-head">
        <div>
          <h1>メモ</h1>
          <p className="muted">色で仕分けて、キーワードでつなぐ。</p>
        </div>
        <div className="seg">
          <button className={view === 'editor' ? 'on' : ''} onClick={() => setView('editor')}><Icon name="list" /> エディタ</button>
          <button className={view === 'board' ? 'on' : ''} onClick={() => setView('board')}><Icon name="board" /> ボード</button>
        </div>
      </header>

      {view === 'board' ? (
        <Board notes={list} onOpen={(id) => { open(id); setView('editor'); }} />
      ) : (
        <div className={`three-col ${narrow ? (showEditor ? 'm-editor' : 'm-list') : ''}`}>
          {showList && <aside className="panel list-panel">
            <div className="search">
              <Icon name="search" size={16} />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="メモを検索" />
            </div>
            <div className="tabs">
              {(['all', 'inbox', 'pinned'] as Filter[]).map((f) => (
                <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>
                  {f === 'all' ? 'すべて' : f === 'inbox' ? `インボックス ${state.notes.filter((n) => n.inbox).length}` : 'ピン'}
                </button>
              ))}
            </div>
            <BulkOrganizeButton />
            <div className="note-list">
              {list.map((n) => (
                <button key={n.id} className={`note-row ${n.id === note?.id ? 'sel' : ''}`} onClick={() => open(n.id)}>
                  <span className={`dot dot-${n.color}`} />
                  <div className="note-row-main">
                    <div className="note-row-title">
                      {n.pinned && <Icon name="pin" size={12} />} {n.title}
                    </div>
                    <div className="muted small ellipsis">{n.body.replace(/[#\[\]]/g, '').slice(0, 40)}</div>
                  </div>
                  <span className="muted tiny">{relativeTime(n.updatedAt)}</span>
                </button>
              ))}
              {list.length === 0 && <p className="muted small pad">該当するメモはありません</p>}
            </div>
            <button className="ghost full" onClick={() => { dispatch({ type: 'note/create', note: { body: '', title: '新しいメモ', inbox: false }, select: true }); setMobileEditing(true); }}>
              <Icon name="plus" /> 新しいメモ
            </button>
          </aside>}

          {showEditor && narrow && (
            <button className="ghost back-btn" onClick={() => setMobileEditing(false)}>← メモ一覧</button>
          )}
          {showEditor && (note ? <Editor note={note} onDeleted={() => setMobileEditing(false)} /> : <div className="panel empty">メモを選んでください</div>)}
          {showEditor && note && <ConnectionPanel note={note} />}
        </div>
      )}
    </div>
  );
}

function Editor({ note, onDeleted }: { note: Note; onDeleted?: () => void }) {
  const { state, dispatch } = useStore();
  const [tagInput, setTagInput] = useState('');
  const [preview, setPreview] = useState(false);
  const up = (patch: Partial<Note>) => dispatch({ type: 'note/update', id: note.id, patch });
  const dict = useMemo(() => buildDictionary(state.notes, state.lexicon), [state.notes, state.lexicon]);
  const outline = note.body.split('\n').filter((l) => /^#{1,3}\s/.test(l)).map((l) => l.replace(/^#+\s/, ''));

  return (
    <section className="panel editor">
      <div className="editor-bar">
        <div className="color-row">
          {COLORS.map((c) => (
            <button key={c} className={`dot dot-${c} ${c === note.color ? 'sel' : ''}`} title={COLOR_LABEL[c]} onClick={() => up({ color: c })} />
          ))}
          <span className="muted small">{COLOR_LABEL[note.color]}</span>
        </div>
        <div className="row gap">
          {note.inbox && <button className="ghost sm" onClick={() => up({ inbox: false })}><Icon name="inbox" size={14} /> 整理済みにする</button>}
          <button className={`ghost sm ${note.pinned ? 'on' : ''}`} onClick={() => up({ pinned: !note.pinned })}><Icon name="pin" size={14} /></button>
          <button className={`ghost sm ${preview ? 'on' : ''}`} onClick={() => setPreview(!preview)}>{preview ? '編集' : 'キーワード表示'}</button>
          <button className="ghost sm danger" onClick={() => { dispatch({ type: 'note/delete', id: note.id }); onDeleted?.(); }}><Icon name="trash" size={14} /></button>
        </div>
      </div>

      <input className="title-input" value={note.title} onChange={(e) => up({ title: e.target.value })} />

      <div className="chip-wrap">
        {note.tags.map((t) => (
          <span key={t} className={`chip chip-${tagHue(t)}`}>
            #{t}
            <button onClick={() => up({ tags: note.tags.filter((x) => x !== t) })}>×</button>
          </span>
        ))}
        <input
          className="tag-input"
          value={tagInput}
          placeholder="+ タグ"
          onChange={(e) => setTagInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && tagInput.trim()) {
              // 既存タグの表記ゆれ（ＡＤＨＤ / adhd など）は既存の表記にそろえる
              const all = new Set(state.notes.flatMap((n) => n.tags));
              up({ tags: [...new Set([...note.tags, canonicalTag(tagInput, all)])] });
              setTagInput('');
            }
          }}
        />
      </div>

      <AiSuggestCard key={note.id} note={note} />

      {outline.length > 0 && (
        <div className="outline">
          <div className="muted tiny">アウトライン</div>
          {outline.map((o, i) => <div key={i} className="outline-item">— {o}</div>)}
        </div>
      )}

      {preview ? (
        <div className="body-preview">
          {segmentText(note.body, dict).map((s, i) =>
            s.source ? (
              <mark key={i} className={`hl hl-${s.source}`} title={s.canonical && s.canonical !== s.text ? `→ ${s.canonical}` : undefined}>
                {s.text}
              </mark>
            ) : <span key={i}>{s.text}</span>,
          )}
        </div>
      ) : (
        <textarea
          className="body-input"
          value={note.body}
          onChange={(e) => up({ body: e.target.value })}
          placeholder="書き始める… [[メモ名]] でリンク、#タグ でタグ付け"
        />
      )}
      <div className="editor-foot muted tiny">
        {note.body.length} 文字 ・ 出どころ: {{ typed: '入力', quick: 'クイックキャプチャ', ocr: '手書きOCR', analyze: '書き出し分析' }[note.source]} ・ 更新 {relativeTime(note.updatedAt)}
      </div>
    </section>
  );
}

function ConnectionPanel({ note }: { note: Note }) {
  const { state, dispatch } = useStore();
  const corpusForGraph = useMemo(() => buildCorpus(state.notes, state.lexicon), [state.notes, state.lexicon]);
  const graph = useMemo(
    () => buildGraph(state.notes, state.lexicon, { ...DEFAULT_GRAPH_OPTIONS, edges: { ...DEFAULT_GRAPH_OPTIONS.edges, keyword: true }, focusNoteId: note.id, hops: 1 }, corpusForGraph),
    [state.notes, state.lexicon, note.id, corpusForGraph],
  );
  const corpus = useMemo(() => buildCorpus(state.notes, state.lexicon), [state.notes, state.lexicon]);
  const kws = noteKeywords(note.id, corpus, 10);
  const maxW = Math.max(1e-9, ...kws.map((k) => k.weight));
  const related = graph.nodes.filter((n) => n.kind === 'note' && n.refId !== note.id);

  return (
    <aside className="panel conn-panel">
      <div className="card-title"><Icon name="graph" /> このメモのつながり</div>
      <GraphCanvas graph={graph} compact selectedId={`note:${note.id}`} onSelect={(n) => n?.kind === 'note' && n.refId && dispatch({ type: 'note/select', id: n.refId })} />
      <div className="side-title">このメモの重要語 <span className="muted">（TF-IDF）</span></div>
      <div className="imp-list">
        {kws.map((k) => (
          <div key={k.term} className="imp-row" title={k.known ? '登録済みの言葉' : '新しい言葉の候補'}>
            <span className={k.known ? '' : 'muted'}>{k.term}</span>
            <div className="kw-bar"><div className={k.known ? 'hl-tag' : 'hl-new'} style={{ width: `${(k.weight / maxW) * 100}%` }} /></div>
          </div>
        ))}
        {kws.length === 0 && <span className="muted small">まだありません</span>}
      </div>
      <div className="side-title">関連メモ</div>
      {related.map((n) => (
        <button key={n.id} className="rel-row" onClick={() => n.refId && dispatch({ type: 'note/select', id: n.refId })}>
          <span className={`dot dot-${n.color}`} /> {n.label}
        </button>
      ))}
      {related.length === 0 && <p className="muted small">[[ ]] やタグでつなげてみましょう</p>}
    </aside>
  );
}

function Board({ notes, onOpen }: { notes: Note[]; onOpen: (id: string) => void }) {
  return (
    <div className="board">
      {COLORS.map((c) => {
        const col = notes.filter((n) => n.color === c);
        return (
          <div key={c} className="board-col">
            <div className="board-head"><span className={`dot dot-${c}`} /> {COLOR_LABEL[c]} <span className="muted">{col.length}</span></div>
            {col.map((n) => (
              <button key={n.id} className={`sticky c-${n.color}`} onClick={() => onOpen(n.id)}>
                <div className="note-card-title">{n.title}</div>
                <div className="note-card-body">{n.body.replace(/[#\[\]]/g, '').slice(0, 60)}</div>
                <div className="chip-wrap">{n.tags.slice(0, 3).map((t) => <span key={t} className="chip tiny">#{t}</span>)}</div>
              </button>
            ))}
          </div>
        );
      })}
    </div>
  );
}
