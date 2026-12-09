import { useState } from 'react';
import { useStore } from '@/store/store';
import { ai } from '@/lib/ai';
import type { ID, Note, NoteColor, NoteSuggestion } from '@/types/domain';
import { Icon } from './Icon';
import { tagHue } from './Sidebar';

const COLORS: NoteColor[] = ['gray', 'blue', 'green', 'orange', 'pink', 'violet'];
const COLOR_LABEL: Record<NoteColor, string> = {
  gray: '未分類', blue: '考え', green: '学び', orange: 'アイデア', pink: '創作', violet: '気づき',
};

interface Row {
  note: Note;
  include: boolean;
  title: string;
  color: NoteColor;
  tags: string[];
  /** 提案されたタグのうち、チェックを外したもの */
  offTags: Set<string>;
  reason: string;
}

type Phase =
  | { k: 'closed' }
  | { k: 'loading'; done: number; total: number }
  | { k: 'review'; rows: Row[]; via: 'claude' | 'local' }
  | { k: 'error'; msg: string };

/**
 * インボックスをまとめて AI で整理する。
 * 1. 全件の候補をまとめて作る（最大 15 件ずつ）
 * 2. 一覧で確認：各行のチェック・タイトル・色・タグを直せる
 * 3. 「採用」でチェックした行だけ反映。外した行はインボックスに残る
 */
export function BulkOrganizeButton({ variant = 'button' }: { variant?: 'button' | 'link' }) {
  const { state, dispatch } = useStore();
  const [phase, setPhase] = useState<Phase>({ k: 'closed' });
  const inbox = state.notes.filter((n) => n.inbox);
  const existing = [...new Set(state.notes.filter((n) => !n.inbox).flatMap((n) => n.tags))];

  if (inbox.length === 0 && phase.k === 'closed') return null;

  const start = async () => {
    const targets = [...inbox];
    setPhase({ k: 'loading', done: 0, total: targets.length });
    try {
      const { data, via } = await ai.suggestNotes(
        targets.map(({ id, title, body, tags }) => ({ id, title, body, tags })),
        existing,
        (done, total) => setPhase({ k: 'loading', done, total }),
      );
      const byId = new Map<ID, NoteSuggestion>(data.map((s) => [s.id, s]));
      const rows: Row[] = targets.map((note) => {
        const s = byId.get(note.id);
        return {
          note,
          include: !!s,
          title: s?.title ?? note.title,
          color: s?.color ?? note.color,
          tags: [...new Set([...note.tags, ...(s?.tags ?? [])])],
          offTags: new Set(),
          reason: s?.reason ?? '候補を作れませんでした',
        };
      });
      setPhase({ k: 'review', rows, via });
    } catch (e) {
      setPhase({ k: 'error', msg: e instanceof Error ? e.message : String(e) });
    }
  };

  const update = (i: number, patch: Partial<Row>) =>
    setPhase((p) => (p.k !== 'review' ? p : { ...p, rows: p.rows.map((r, j) => (j === i ? { ...r, ...patch } : r)) }));

  const apply = () => {
    if (phase.k !== 'review') return;
    for (const r of phase.rows.filter((r) => r.include)) {
      dispatch({
        type: 'note/update',
        id: r.note.id,
        patch: { title: r.title.trim() || r.note.title, color: r.color, tags: r.tags.filter((t) => !r.offTags.has(t)), inbox: false },
      });
    }
    setPhase({ k: 'closed' });
  };

  const trigger =
    variant === 'link' ? (
      <button className="link" onClick={start}>✨ {inbox.length} 件をまとめて AI で整理 →</button>
    ) : (
      <button className="ai-btn primary-ai" onClick={start}>
        <Icon name="sparkle" size={15} /> インボックス {inbox.length} 件をまとめて整理
      </button>
    );

  if (phase.k === 'closed') return trigger;

  const close = () => setPhase({ k: 'closed' });
  const picked = phase.k === 'review' ? phase.rows.filter((r) => r.include).length : 0;

  return (
    <>
      {trigger}
      <div className="overlay" onClick={phase.k === 'loading' ? undefined : close}>
        <div className="bulk" onClick={(e) => e.stopPropagation()}>
          <div className="between bulk-head">
            <span className="ai-title"><Icon name="sparkle" /> インボックスをまとめて整理</span>
            {phase.k === 'review' && <span className="muted tiny">{phase.via === 'claude' ? 'Claude' : '簡易モード'}</span>}
          </div>

          {phase.k === 'loading' && (
            <div className="pad">
              <p>{phase.total} 件の整理の候補を考えています…</p>
              <div className="progress">
                <div style={{ width: `${Math.max(8, (phase.done / phase.total) * 100)}%` }} />
              </div>
              <p className="muted tiny">{phase.done}/{phase.total}</p>
            </div>
          )}

          {phase.k === 'error' && (
            <div className="pad">
              <p className="ai-error">うまくいきませんでした：{phase.msg}</p>
              <div className="row-end"><button className="ghost" onClick={close}>閉じる</button><button className="primary" onClick={start}>もう一度</button></div>
            </div>
          )}

          {phase.k === 'review' && (
            <>
              <p className="muted small bulk-lead">
                候補をそのまま採用して大丈夫です。気になる行だけ直すか、チェックを外してください（外した行はインボックスに残ります）。
              </p>
              <div className="bulk-list">
                {phase.rows.map((r, i) => (
                  <div key={r.note.id} className={`bulk-row ${r.include ? '' : 'off'}`}>
                    <input type="checkbox" checked={r.include} onChange={(e) => update(i, { include: e.target.checked })} aria-label="この行を採用" />
                    <div className="bulk-main">
                      <div className="muted tiny ellipsis">元：{r.note.body.replace(/\n/g, ' ').slice(0, 60) || r.note.title}</div>
                      <div className="bulk-edit">
                        <select className={`color-select c-${r.color}`} value={r.color} onChange={(e) => update(i, { color: e.target.value as NoteColor })} disabled={!r.include}>
                          {COLORS.map((c) => <option key={c} value={c}>{COLOR_LABEL[c]}</option>)}
                        </select>
                        <input className="bulk-title" value={r.title} onChange={(e) => update(i, { title: e.target.value })} disabled={!r.include} />
                      </div>
                      <div className="chip-wrap">
                        {r.tags.map((t) => {
                          const on = !r.offTags.has(t);
                          return (
                            <button key={t} className={`chip ${on ? `chip-${tagHue(t)}` : 'off'}`} disabled={!r.include}
                              onClick={() => { const n = new Set(r.offTags); on ? n.add(t) : n.delete(t); update(i, { offTags: n }); }}>
                              {on ? '✓' : '+'} #{t}
                              {!existing.includes(t) && !r.note.tags.includes(t) && <span className="new-badge">新</span>}
                            </button>
                          );
                        })}
                        <span className="muted tiny">{r.reason}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              <div className="row-end bulk-foot">
                <span className="muted small">{picked}/{phase.rows.length} 件を採用</span>
                <button className="ghost" onClick={close}>やめる</button>
                <button className="primary" onClick={apply} disabled={picked === 0}>{picked} 件を整理済みにする</button>
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}
