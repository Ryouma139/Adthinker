import { useMemo, useRef, useState } from 'react';
import { useStore } from '@/store/store';
import { mockOcrProvider } from '@/lib/ocr';
import { analyzeText } from '@/lib/keywords';
import { navigate } from '@/lib/router';
import { Icon } from '@/components/Icon';
import type { OcrProvider } from '@/types/domain';

type Step = 'upload' | 'recognize' | 'review';

/** ⑤ フィジカル（紙・ホワイトボード）からの OCR 取り込み */
export function OcrScreen({ provider = mockOcrProvider }: { provider?: OcrProvider }) {
  const { state, dispatch } = useStore();
  const [step, setStep] = useState<Step>('upload');
  const [img, setImg] = useState<{ url: string; blob: Blob } | null>(null);
  const [progress, setProgress] = useState(0);
  const [text, setText] = useState('');
  const [conf, setConf] = useState(0);
  const [title, setTitle] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const analysis = useMemo(() => analyzeText(text, state.notes, state.lexicon), [text, state.notes, state.lexicon]);
  const tags = analysis.keywords.filter((k) => k.source === 'tag').map((k) => k.term);

  const pick = (f?: File | null) => {
    if (!f) return;
    setImg({ url: URL.createObjectURL(f), blob: f });
  };

  const run = async () => {
    if (!img) return;
    setStep('recognize');
    setProgress(0);
    const r = await provider.recognize(img.blob, setProgress);
    setText(r.text);
    setConf(r.confidence);
    setTitle(r.text.split('\n')[0].slice(0, 40));
    setStep('review');
  };

  const save = () => {
    dispatch({ type: 'note/create', note: { title, body: text, tags, source: 'ocr', color: 'green', inbox: false }, select: true });
    navigate('notes');
  };

  return (
    <div className="screen">
      <header className="screen-head">
        <div>
          <h1>手書き取り込み</h1>
          <p className="muted">ノート・付箋・ホワイトボードを撮るだけ。文字にしてメモへ。</p>
        </div>
        <span className="muted small">エンジン: {provider.name}</span>
      </header>

      <ol className="steps">
        {(['upload', 'recognize', 'review'] as Step[]).map((s, i) => (
          <li key={s} className={step === s ? 'on' : (['upload', 'recognize', 'review'].indexOf(step) > i ? 'done' : '')}>
            <span>{i + 1}</span> {{ upload: '画像を選ぶ', recognize: '文字を読み取る', review: '確認して保存' }[s]}
          </li>
        ))}
      </ol>

      <div className="grid-2">
        <section
          className={`card dropzone ${img ? 'has' : ''}`}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files[0]); }}
          onClick={() => !img && fileRef.current?.click()}
        >
          <input ref={fileRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => pick(e.target.files?.[0])} />
          {img ? (
            <div className="preview-wrap">
              <img src={img.url} alt="取り込み画像" />
              {step === 'recognize' && <div className="scanline" />}
              <div className="row gap float">
                <button className="ghost sm" onClick={(e) => { e.stopPropagation(); setImg(null); setStep('upload'); setText(''); }}>撮り直す</button>
                <button className="primary sm" onClick={(e) => { e.stopPropagation(); run(); }} disabled={step === 'recognize'}>
                  <Icon name="sparkle" size={14} /> 文字にする
                </button>
              </div>
            </div>
          ) : (
            <div className="drop-empty">
              <Icon name="upload" size={36} />
              <p>ここに画像をドロップ / クリックして選択</p>
              <p className="muted small">スマホならそのままカメラが起動します</p>
            </div>
          )}
        </section>

        <section className="card">
          {step === 'upload' && <p className="muted pad">左に画像を入れて「文字にする」を押してください。</p>}
          {step === 'recognize' && (
            <div className="pad">
              <p>読み取り中…</p>
              <div className="progress"><div style={{ width: `${progress * 100}%` }} /></div>
            </div>
          )}
          {step === 'review' && (
            <>
              <div className="card-title between">
                <span>読み取り結果</span>
                <span className={`conf ${conf > 0.85 ? 'good' : 'warn'}`}>信頼度 {Math.round(conf * 100)}%</span>
              </div>
              <input className="title-input sm" value={title} onChange={(e) => setTitle(e.target.value)} />
              <textarea className="write-area" value={text} onChange={(e) => setText(e.target.value)} />
              <p className="muted tiny">読み間違いはここで直せます。</p>
              <div className="side-title">見つかったキーワード</div>
              <div className="chip-wrap">
                {analysis.keywords.slice(0, 10).map((k) => <span key={k.term} className={`chip src-${k.source}`}>{k.term}</span>)}
              </div>
              <div className="row-end">
                <button className="primary" onClick={save}><Icon name="note" /> メモとして保存</button>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
