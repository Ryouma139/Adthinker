import { useEffect, useMemo, useState } from 'react';
import { useStore } from '@/store/store';
import { indexKey, isHiraganaReading, KANA_ROWS, localReading, toHiragana, vowelKey } from '@/lib/kana';
import { ai } from '@/lib/ai';
import { Icon } from '@/components/Icon';
import { IconEditor, KeywordIcon } from '@/components/IconEditor';
import type { LexiconEntry } from '@/types/domain';
import { normalize } from '@/lib/normalize';

const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

/** ④ リリック集（独自の単語帳）：五十音/A–Z インデックス + 韻検索 */
export function LyricsScreen() {
  const { state, dispatch } = useStore();
  const [idx, setIdx] = useState<string>('all');
  const [q, setQ] = useState('');
  const [rhymeMode, setRhymeMode] = useState(false);
  const [sel, setSel] = useState<LexiconEntry | null>(null);
  const [adding, setAdding] = useState(false);

  const present = useMemo(() => new Set(state.lexicon.map((w) => indexKey(w.reading, w.word))), [state.lexicon]);

  const list = useMemo(() => {
    let l = state.lexicon;
    if (idx === 'fav') l = l.filter((w) => w.favorite);
    else if (idx !== 'all') l = l.filter((w) => indexKey(w.reading, w.word) === idx);
    if (q) {
      if (rhymeMode) {
        const key = vowelKey(q).slice(-2);
        l = l.filter((w) => key && vowelKey(w.reading || w.word).endsWith(key));
      } else {
        l = l.filter((w) => `${w.word}${w.reading}${w.meaning}${w.tags.join()}`.toLowerCase().includes(q.toLowerCase()));
      }
    }
    return [...l].sort((a, b) => (a.reading || a.word).localeCompare(b.reading || b.word, 'ja'));
  }, [state.lexicon, idx, q, rhymeMode]);

  const rhymesOf = (w: LexiconEntry) => {
    const k = vowelKey(w.reading || w.word).slice(-2);
    return state.lexicon.filter((o) => o.id !== w.id && k && vowelKey(o.reading || o.word).endsWith(k));
  };

  return (
    <div className="screen">
      <header className="screen-head">
        <div>
          <h1>リリック集</h1>
          <p className="muted">集めた言葉を、意味でも響きでも引ける自分だけの単語帳。</p>
        </div>
        <button className="primary" onClick={() => setAdding(true)}><Icon name="plus" /> 言葉を追加</button>
      </header>

      <div className="index-bar">
        <button className={idx === 'all' ? 'on' : ''} onClick={() => setIdx('all')}>すべて</button>
        <button className={idx === 'fav' ? 'on' : ''} onClick={() => setIdx('fav')}>★</button>
        <span className="sep" />
        {KANA_ROWS.map((k) => (
          <button key={k} className={idx === k ? 'on' : ''} disabled={!present.has(k)} onClick={() => setIdx(k)}>{k}</button>
        ))}
        <span className="sep" />
        {ALPHA.map((k) => (
          <button key={k} className={idx === k ? 'on' : ''} disabled={!present.has(k)} onClick={() => setIdx(k)}>{k}</button>
        ))}
      </div>

      <div className="row gap">
        <div className="search wide">
          <Icon name="search" size={16} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={rhymeMode ? '韻を踏みたい言葉の読み（例：せいかく）' : '言葉・読み・意味・タグで検索'} />
          {rhymeMode && q && <span className="vowel">母音: {vowelKey(q) || '—'}</span>}
        </div>
        <button className={`toggle ${rhymeMode ? 'on' : ''}`} onClick={() => setRhymeMode(!rhymeMode)}>♪ 韻で探す</button>
      </div>

      <FillReadingsBanner />

      <div className="lex-grid">
        {list.map((w) => (
          <button key={w.id} className={`lex-card ${sel?.id === w.id ? 'sel' : ''}`} onClick={() => setSel(w)}>
            <div className="between">
              <span className="lex-head">
                <KeywordIcon keyword={w.word} size={38} />
                <span className="lex-word">{w.word}</span>
              </span>
              {w.favorite && <span className="star">★</span>}
            </div>
            <div className="muted small">
              {w.reading || <span className="no-reading">読みなし</span>}{' '}
              {w.reading && <span className="vowel">{vowelKey(w.reading)}</span>}
              {w.readingAuto && <span className="auto-badge" title="Claude が付けた読み。詳細から確認・修正できます">自動</span>}
            </div>
            <div className="lex-meaning">{w.meaning || <span className="muted">意味を書き足しましょう</span>}</div>
          </button>
        ))}
        {list.length === 0 && <p className="muted">該当する言葉はありません</p>}
      </div>

      {sel && (
        <div className="drawer">
          <div className="between">
            <h2>{sel.word}</h2>
            <div className="row gap">
              <button className="ghost sm" onClick={() => { dispatch({ type: 'word/update', id: sel.id, patch: { favorite: !sel.favorite } }); setSel({ ...sel, favorite: !sel.favorite }); }}>
                {sel.favorite ? '★' : '☆'}
              </button>
              <button className="ghost sm danger" onClick={() => { dispatch({ type: 'word/delete', id: sel.id }); setSel(null); }}><Icon name="trash" size={14} /></button>
              <button className="ghost sm" onClick={() => setSel(null)}><Icon name="close" size={14} /></button>
            </div>
          </div>
          <ReadingEditor entry={state.lexicon.find((w) => w.id === sel.id) ?? sel} />
          <IconEditor keyword={sel.word} />
          <AliasEditor entry={state.lexicon.find((w) => w.id === sel.id) ?? sel} />
          <p>{sel.meaning}</p>
          {sel.examples.filter(Boolean).length > 0 && (
            <>
              <div className="side-title">用例</div>
              {sel.examples.filter(Boolean).map((e, i) => <blockquote key={i}>{e}</blockquote>)}
            </>
          )}
          <div className="side-title">韻を踏める言葉</div>
          <div className="chip-wrap">
            {rhymesOf(sel).map((o) => <button key={o.id} className="chip chip-pink" onClick={() => setSel(o)}>{o.word}</button>)}
            {rhymesOf(sel).length === 0 && <span className="muted small">まだありません</span>}
          </div>
          <div className="side-title">タグ</div>
          <div className="chip-wrap">{sel.tags.map((t) => <span key={t} className="chip">#{t}</span>)}</div>
        </div>
      )}

      {adding && <AddWord onClose={() => setAdding(false)} />}
    </div>
  );
}

function AddWord({ onClose }: { onClose: () => void }) {
  const { dispatch } = useStore();
  const [f, setF] = useState({ word: '', reading: '', aliases: '', meaning: '', example: '', tags: '' });
  // 読みの候補：本人が読み欄を触るまでは、言葉に合わせて自動で入れ直す
  const [readingTouched, setReadingTouched] = useState(false);
  const [readingSrc, setReadingSrc] = useState<'none' | 'kana' | 'claude' | 'loading'>('none');
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF((p) => ({ ...p, [k]: e.target.value }));

  useEffect(() => {
    if (readingTouched) return;
    const word = f.word.trim();
    if (!word) { setF((p) => ({ ...p, reading: '' })); setReadingSrc('none'); return; }
    const kana = localReading(word);
    if (kana) { setF((p) => ({ ...p, reading: kana })); setReadingSrc('kana'); return; }
    // 漢字・英語は入力が止まってから Claude に聞く（1 文字ごとに呼ばない）
    setReadingSrc('loading');
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        // 入力中に確認画面を出さないよう background 扱い（同意前はかな語のみ）
        const { data } = await ai.suggestReadings([word], { background: true });
        if (cancelled) return;
        const r = data.find((d) => d.word === word);
        setF((p) => ({ ...p, reading: r?.reading ?? '' }));
        setReadingSrc(r ? 'claude' : 'none');
      } catch {
        if (!cancelled) setReadingSrc('none');
      }
    }, 700);
    return () => { cancelled = true; clearTimeout(t); };
  }, [f.word, readingTouched]);

  const readingHint =
    readingTouched ? '' : readingSrc === 'loading' ? '読みを調べています…' : readingSrc === 'claude' ? '候補（Claude）— 違っていたら直してください' : readingSrc === 'kana' ? '自動で変換しました' : '';

  return (
    <div className="overlay" onClick={onClose}>
      <div className="capture form" onClick={(e) => e.stopPropagation()}>
        <div className="capture-head"><Icon name="lyrics" /> 言葉を追加</div>
        <label>言葉<input value={f.word} onChange={set('word')} autoFocus /></label>
        <label>
          読み（ひらがな）{readingHint && <span className="reading-hint">{readingHint}</span>}
          <input value={f.reading} onChange={(e) => { setReadingTouched(true); set('reading')(e); }}
            placeholder="韻検索に使います（空なら自動で付けます）" className={!readingTouched && readingSrc === 'claude' ? 'suggested' : ''} />
        </label>
        <label>別の表記（カンマ区切り）<input value={f.aliases} onChange={set('aliases')} placeholder="例：フォーカス, focus（同じ言葉としてつながります）" /></label>
        {f.reading && <div className="muted small">母音キー: <span className="vowel">{vowelKey(f.reading)}</span></div>}
        <label>意味・メモ<textarea value={f.meaning} onChange={set('meaning')} rows={2} /></label>
        <label>用例<input value={f.example} onChange={set('example')} /></label>
        <label>タグ（カンマ区切り）<input value={f.tags} onChange={set('tags')} /></label>
        <div className="row-end">
          <button className="ghost" onClick={onClose}>キャンセル</button>
          <button className="primary" disabled={!f.word.trim()} onClick={() => {
            dispatch({ type: 'word/create', entry: { word: f.word.trim(), reading: f.reading.trim(), readingAuto: !readingTouched && readingSrc === 'claude' && !!f.reading.trim(), aliases: splitList(f.aliases), meaning: f.meaning, examples: [f.example], tags: f.tags.split(/[,、]/).map((t) => t.trim()).filter(Boolean), favorite: false } });
            onClose();
          }}>追加</button>
        </div>
      </div>
    </div>
  );
}

function splitList(s: string): string[] {
  return [...new Set(s.split(/[,、，]/).map((t) => t.trim()).filter(Boolean))];
}

/**
 * 言い換え辞書の編集。ここに登録した表記は、照合・グラフ・分析で「この言葉」と同じ扱いになる。
 * 同じ表記を持つタグもこの言葉にまとまる（例: #フォーカス → 集中）。
 */
function AliasEditor({ entry }: { entry: LexiconEntry }) {
  const { state, dispatch } = useStore();
  const [input, setInput] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const aliases = entry.aliases ?? [];

  const add = () => {
    const items = splitList(input);
    if (items.length === 0) return;
    // 他の言葉の表記・言い換えと重なるものは登録しない（どちらの言葉か決められなくなるため）
    const taken = new Map<string, string>();
    for (const w of state.lexicon) {
      if (w.id === entry.id) continue;
      [w.word, ...(w.aliases ?? [])].forEach((x) => taken.set(normalize(x), w.word));
    }
    const clash = items.find((x) => taken.has(normalize(x)));
    if (clash) {
      setErr(`「${clash}」は「${taken.get(normalize(clash))}」の表記として使われています`);
      return;
    }
    const next = [...aliases];
    for (const x of items) if (normalize(x) !== normalize(entry.word) && !next.some((a) => normalize(a) === normalize(x))) next.push(x);
    dispatch({ type: 'word/update', id: entry.id, patch: { aliases: next } });
    setInput('');
    setErr(null);
  };

  return (
    <div className="alias-box">
      <div className="side-title">別の表記（言い換え）</div>
      <div className="chip-wrap">
        {aliases.map((a) => (
          <span key={a} className="chip chip-violet">
            {a}
            <button onClick={() => dispatch({ type: 'word/update', id: entry.id, patch: { aliases: aliases.filter((x) => x !== a) } })}>×</button>
          </span>
        ))}
        <input className="tag-input alias-input" value={input} placeholder="+ 表記を追加" onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && add()} />
      </div>
      {err && <div className="ai-error tiny">{err}</div>}
      <p className="muted tiny">
        ここに入れた表記も「{entry.word}」として数えます。カタカナ／ひらがな・全角／半角・大文字／小文字の違いは自動でそろえます
        {normalize(entry.reading).length >= 3 && `（読み「${entry.reading}」も一致します）`}。
      </p>
    </div>
  );
}

/** 読みの表示と修正。Claude が付けた読みには「自動」の印を付け、確認・修正を促す */
function ReadingEditor({ entry }: { entry: LexiconEntry }) {
  const { dispatch } = useStore();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(entry.reading);
  const value = toHiragana(draft.normalize('NFKC').trim());
  const valid = value === '' || isHiraganaReading(value);

  const save = () => {
    if (!valid) return;
    dispatch({ type: 'word/update', id: entry.id, patch: { reading: value, readingAuto: false } });
    setEditing(false);
  };

  if (editing) {
    return (
      <div className="reading-edit">
        <input value={draft} autoFocus onChange={(e) => setDraft(e.target.value)} placeholder="ひらがなで入力"
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) save(); if (e.key === 'Escape') setEditing(false); }} />
        <button className="primary sm" onClick={save} disabled={!valid}>保存</button>
        <button className="ghost sm" onClick={() => setEditing(false)}>やめる</button>
        {!valid && <div className="ai-error tiny">ひらがな（とー）で入力してください。カタカナは自動でひらがなにします</div>}
      </div>
    );
  }

  return (
    <div className="reading-line">
      <span className="muted">{entry.reading || '読みなし'}</span>
      {entry.reading && <> ・ 母音 <span className="vowel">{vowelKey(entry.reading)}</span></>}
      {entry.readingAuto && (
        <>
          <span className="auto-badge">自動</span>
          <button className="link tiny" onClick={() => dispatch({ type: 'word/update', id: entry.id, patch: { readingAuto: false } })}>この読みでOK</button>
        </>
      )}
      <button className="link tiny" onClick={() => { setDraft(entry.reading); setEditing(true); }}>{entry.reading ? '直す' : '読みを入れる'}</button>
    </div>
  );
}

/** 読みが空の言葉をまとめて補う（かな語はアプリ内、漢字・英語は Claude） */
function FillReadingsBanner() {
  const { state, dispatch } = useStore();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const empty = state.lexicon.filter((w) => !w.reading.trim());
  if (empty.length === 0 && !msg) return null;

  const run = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const { data, via } = await ai.suggestReadings(empty.map((w) => w.word));
      const byWord = new Map(data.map((d) => [d.word, d]));
      let filled = 0;
      for (const w of empty) {
        const r = byWord.get(w.word);
        if (!r) continue;
        dispatch({ type: 'word/update', id: w.id, patch: { reading: r.reading, readingAuto: r.auto } });
        filled++;
      }
      const left = empty.length - filled;
      setMsg(
        `${filled} 件に読みを付けました。` +
          (left > 0 ? (via === 'local' ? `残り ${left} 件（漢字・英語）は Claude が使えるときに補えます。` : `残り ${left} 件は付けられませんでした。`) : '') +
          (data.some((d) => d.auto) ? '「自動」の読みは詳細から確認できます。' : ''),
      );
    } catch (e) {
      setMsg(`うまくいきませんでした：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fill-banner">
      {empty.length > 0 && (
        <>
          <span className="small">読みが空の言葉が <b>{empty.length}</b> 件あります（韻検索・五十音に出てきません）</span>
          <button className="ai-btn" onClick={run} disabled={busy}>
            <Icon name="sparkle" size={14} /> {busy ? '読みを調べています…' : '読みを補う'}
          </button>
        </>
      )}
      {msg && <span className="muted small fill-msg" onClick={() => setMsg(null)}>{msg}</span>}
    </div>
  );
}
