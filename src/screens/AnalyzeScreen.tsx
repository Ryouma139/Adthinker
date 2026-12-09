import { useDeferredValue, useMemo, useState } from 'react';
import { useStore } from '@/store/store';
import { analyzeText, extractHashtags } from '@/lib/keywords';
import { navigate } from '@/lib/router';
import { Icon } from '@/components/Icon';
import type { KeywordSource } from '@/types/domain';

const SOURCE_LABEL: Record<KeywordSource, string> = {
  tag: 'タグ',
  lexicon: 'リリック集',
  note: 'メモ名',
  link: 'リンク',
  new: '新しい言葉',
};

const SAMPLE =
  '最近、フォーカスが続かない。外部脳としてメモを使い始めたら、頭の中が散らかる理由が少し見えてきた。\n' +
  '夜明け前の静寂のなかで書くと、雑音が減る。ドーパミンを小さく出すために、タスクを15分単位にする。\n' +
  'メタ認知とセルフコンパッションも大事かもしれない。';

/** ③ 文章を書き出して、既存のキーワードと照合・分析する */
export function AnalyzeScreen() {
  const { state, dispatch } = useStore();
  const [text, setText] = useState(SAMPLE);
  const deferred = useDeferredValue(text);
  const [added, setAdded] = useState<Set<string>>(new Set());
  const r = useMemo(() => analyzeText(deferred, state.notes, state.lexicon), [deferred, state.notes, state.lexicon]);
  const known = r.keywords.filter((k) => k.source !== 'new');
  const fresh = r.keywords.filter((k) => k.source === 'new');

  const saveAsNote = () => {
    dispatch({
      type: 'note/create',
      note: { body: text, tags: [...new Set([...extractHashtags(text), ...known.filter((k) => k.source === 'tag').map((k) => k.term)])], source: 'analyze', inbox: false, color: 'blue' },
      select: true,
    });
    navigate('notes');
  };

  return (
    <div className="screen">
      <header className="screen-head">
        <div>
          <h1>書き出し分析</h1>
          <p className="muted">思いつくままに書くだけ。既にある言葉・メモとのつながりを自動で見つけます。</p>
        </div>
        <button className="primary" onClick={saveAsNote} disabled={!text.trim()}><Icon name="note" /> メモとして保存</button>
      </header>

      <div className="grid-2 analyze">
        <section className="card">
          <div className="card-title between">
            <span><Icon name="analyze" /> 書き出す</span>
            <span className="muted small">{r.stats.chars} 文字 ・ {r.stats.sentences} 文 ・ 平均 {r.stats.avgSentence} 文字/文</span>
          </div>
          <textarea className="write-area" value={text} onChange={(e) => setText(e.target.value)} placeholder="ここに自由に書き出してください…" />
          <div className="card-title"><Icon name="sparkle" /> ハイライト</div>
          <div className="body-preview">
            {r.segments.map((s, i) => (s.source ? <mark key={i} className={`hl hl-${s.source}`} title={SOURCE_LABEL[s.source]}>{s.text}</mark> : <span key={i}>{s.text}</span>))}
          </div>
          <div className="legend-inline">
            {(['tag', 'lexicon', 'note'] as KeywordSource[]).map((s) => <span key={s}><mark className={`hl hl-${s}`}>■</mark> {SOURCE_LABEL[s]}</span>)}
          </div>
        </section>

        <div className="stack">
          <section className="card">
            <div className="card-title between">
              <span>合致したキーワード</span>
              <span className="muted tiny">バー＝重要度（TF-IDF）</span>
            </div>
            {known.length === 0 && <p className="muted small">まだ見つかりません</p>}
            {known.map((k) => (
              <div key={k.term} className="kw-row">
                <span className="kw-term">
                  {k.term}
                  {k.variants.length > 0 && <span className="muted tiny variants"> ← {k.variants.join('・')}</span>}
                </span>
                <span className={`src src-${k.source}`}>{SOURCE_LABEL[k.source]}</span>
                <div className="kw-bar"><div className={`hl-${k.source}`} style={{ width: `${Math.max(6, k.score * 100)}%` }} /></div>
                <span className="muted small" title="出てきた回数">×{k.count}</span>
              </div>
            ))}
          </section>

          <section className="card">
            <div className="card-title">新しい言葉の候補 <span className="muted small">→ リリック集に追加できます</span></div>
            <div className="chip-wrap">
              {fresh.map((k) => (
                <button key={k.term} className={`chip add ${added.has(k.term) ? 'done' : ''}`} disabled={added.has(k.term)}
                  onClick={() => {
                    dispatch({ type: 'word/create', entry: { word: k.term, reading: '', meaning: '', examples: [text.split(/[。\n]/).find((s) => s.includes(k.term)) ?? ''], tags: ['分析から'], favorite: false } });
                    setAdded(new Set(added).add(k.term));
                  }}>
                  {added.has(k.term) ? '✓' : '+'} {k.term}
                </button>
              ))}
              {fresh.length === 0 && <span className="muted small">なし</span>}
            </div>
          </section>

          <section className="card">
            <div className="card-title">関連しそうなメモ</div>
            {r.related.map(({ note, shared, score }) => (
              <button key={note.id} className="rel-card" onClick={() => { dispatch({ type: 'note/select', id: note.id }); navigate('notes'); }}>
                <div className="between">
                  <span><span className={`dot dot-${note.color}`} /> {note.title}</span>
                  <span className="score" title="TF-IDF の類似度">{Math.round(score * 100)}%</span>
                </div>
                <div className="muted tiny">共通: {shared.join('、')}</div>
              </button>
            ))}
            {r.related.length === 0 && <p className="muted small">書き進めると表示されます</p>}
          </section>
        </div>
      </div>
    </div>
  );
}
