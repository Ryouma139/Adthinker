import { useMemo, useState } from 'react';
import { useStore } from '@/store/store';
import { navigate, relativeTime } from '@/lib/router';
import { buildGraph, DEFAULT_GRAPH_OPTIONS } from '@/lib/graph';
import { extractHashtags } from '@/lib/keywords';
import { GraphCanvas } from '@/components/GraphCanvas';
import { Icon } from '@/components/Icon';
import { TaskBreaker } from '@/components/TaskBreaker';
import { BulkOrganizeButton } from '@/components/BulkOrganize';

const WEEK = ['日', '月', '火', '水', '木', '金', '土'];

export function HomeScreen() {
  const { state, dispatch } = useStore();
  const [dump, setDump] = useState('');
  const graph = useMemo(() => buildGraph(state.notes, state.lexicon, DEFAULT_GRAPH_OPTIONS), [state.notes, state.lexicon]);
  const inbox = state.notes.filter((n) => n.inbox);
  const recent = [...state.notes].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 4);

  const activity = useMemo(() => {
    const days = [...Array(7)].map((_, i) => {
      const d = new Date();
      d.setDate(d.getDate() - (6 - i));
      return { key: d.toDateString(), label: WEEK[d.getDay()], count: 0 };
    });
    state.notes.forEach((n) => {
      const day = days.find((d) => d.key === new Date(n.createdAt).toDateString());
      if (day) day.count++;
    });
    return days;
  }, [state.notes]);
  const maxAct = Math.max(1, ...activity.map((a) => a.count));

  const hour = new Date().getHours();
  const greet = hour < 11 ? 'おはようございます' : hour < 18 ? 'こんにちは' : 'おつかれさまです';

  const submitDump = () => {
    if (!dump.trim()) return;
    dump.split('\n').filter((l) => l.trim()).forEach((line) =>
      dispatch({ type: 'note/create', note: { body: line, tags: extractHashtags(line), source: 'quick', inbox: true } }));
    setDump('');
  };

  return (
    <div className="screen">
      <header className="screen-head">
        <div>
          <h1>{greet}</h1>
          <p className="muted">いま頭の中にあるものを、まず外に出しましょう。整理はあとで大丈夫。</p>
        </div>
      </header>

      <section className="card dump">
        <div className="card-title"><Icon name="sparkle" /> ブレインダンプ（1行 = 1メモ）</div>
        <textarea
          value={dump}
          onChange={(e) => setDump(e.target.value)}
          placeholder={'気になっていること\nやらなきゃいけないこと\nふと浮かんだ言葉 #リリック'}
          rows={4}
        />
        <div className="row-end">
          <span className="muted small">{dump.split('\n').filter((l) => l.trim()).length} 件のメモになります</span>
          <button className="primary" onClick={submitDump}>まとめて放り込む</button>
        </div>
      </section>

      <section className="stats">
        <Stat label="メモ" value={state.notes.length} sub="外部脳に預けた思考" />
        <Stat label="つながり" value={graph.edges.length} sub="キーワードの結びつき" />
        <Stat label="リリック" value={state.lexicon.length} sub="集めた言葉" />
        <Stat label="インボックス" value={inbox.length} sub="あとで整理する" accent={inbox.length > 0} onClick={() => navigate('notes')} />
      </section>

      <div className="grid-2">
        <section className="card">
          <div className="card-title between">
            <span><Icon name="graph" /> 思考の地図</span>
            <button className="link" onClick={() => navigate('graph')}>全体を見る →</button>
          </div>
          <GraphCanvas graph={graph} compact onSelect={(n) => {
            if (n?.kind === 'note' && n.refId) { dispatch({ type: 'note/select', id: n.refId }); navigate('notes'); }
          }} />
        </section>

        <div className="stack">
          <TaskBreaker />

          {inbox[0] && (
            <section className="card inbox-nudge">
              <div className="between">
                <span className="small"><Icon name="inbox" size={15} /> インボックスに <b>{inbox.length}</b> 件</span>
                <BulkOrganizeButton variant="link" />
              </div>
            </section>
          )}

          <section className="card">
            <div className="card-title"><Icon name="timer" /> この1週間の書き出し</div>
            <div className="bars">
              {activity.map((a, i) => (
                <div key={a.key} className="bar-col">
                  <div className={`bar ${i === 6 ? 'today' : ''}`} style={{ height: `${(a.count / maxAct) * 100}%` }}>
                    <span>{a.count}</span>
                  </div>
                  <label>{a.label}</label>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>

      <section>
        <h2 className="section-h">最近さわったメモ</h2>
        <div className="note-cards">
          {recent.map((n) => (
            <button key={n.id} className={`note-card c-${n.color}`} onClick={() => { dispatch({ type: 'note/select', id: n.id }); navigate('notes'); }}>
              <div className="note-card-title">{n.title}</div>
              <div className="note-card-body">{n.body.replace(/[#\[\]]/g, '').slice(0, 70)}</div>
              <div className="muted small">{relativeTime(n.updatedAt)}</div>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

function Stat({ label, value, sub, accent, onClick }: { label: string; value: number; sub: string; accent?: boolean; onClick?: () => void }) {
  return (
    <div className={`stat ${accent ? 'accent' : ''} ${onClick ? 'clickable' : ''}`} onClick={onClick}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value.toLocaleString()}</div>
      <div className="muted small">{sub}</div>
    </div>
  );
}
