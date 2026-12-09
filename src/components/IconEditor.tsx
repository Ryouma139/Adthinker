import { useRef, useState } from 'react';
import { useStore } from '@/store/store';
import { fileToIconDataUrl, isEmojiLike, isImageIcon, resolveIcon } from '@/lib/icons';
import { Icon } from './Icon';

/** キーワードのイメージ（絵文字 or 画像）を表示する。リリック集のカードなど小さな場所用 */
export function KeywordIcon({ keyword, size = 40 }: { keyword: string; size?: number }) {
  const { state } = useStore();
  const icon = resolveIcon(keyword, state.icons);
  if (!icon) return null;
  return (
    <span className="kw-icon" style={{ width: size, height: size, fontSize: size * 0.6 }}>
      {isImageIcon(icon) ? <img src={icon} alt="" /> : icon}
    </span>
  );
}

/**
 * 選んだキーワードのイメージを自分で決める。
 * 絵文字の入力 / 画像の選択・ドラッグ&ドロップ・貼り付け（Ctrl+V）に対応。
 */
export function IconEditor({ keyword }: { keyword: string }) {
  const { state, dispatch } = useStore();
  const current = resolveIcon(keyword, state.icons);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const valid = isEmojiLike(draft);

  const set = (v: string) => dispatch({ type: 'icon/set', entries: { [keyword]: v } });
  const saveEmoji = () => {
    if (!valid) return;
    set(draft.trim());
    setDraft('');
    setErr(null);
  };
  const saveFile = async (file?: File | null) => {
    if (!file) return;
    setBusy(true);
    setErr(null);
    try {
      const url = await fileToIconDataUrl(file);
      // ブラウザの保存領域（約 5MB）のうち、画像イメージは合計 3MB まで（メモ本体の分を残す）
      const others = Object.entries(state.icons).filter(([k, v]) => k !== keyword && isImageIcon(v));
      const total = others.reduce((a, [, v]) => a + v.length, 0) + url.length;
      if (total > 3_000_000) throw new Error(`画像イメージが多すぎます（${others.length} 枚）。使っていない画像を「元に戻す」で減らしてください`);
      set(url);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className={`icon-editor ${over ? 'over' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); saveFile(e.dataTransfer.files[0]); }}
      onPaste={(e) => {
        const f = [...e.clipboardData.files].find((x) => x.type.startsWith('image/'));
        if (f) { e.preventDefault(); saveFile(f); }
      }}
    >
      <button className="icon-big" onClick={() => fileRef.current?.click()} title="クリックして画像を選ぶ">
        {isImageIcon(current) ? <img src={current} alt="" /> : current ?? '・'}
      </button>
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { saveFile(e.target.files?.[0]); e.target.value = ''; }} />
      <div className="icon-edit-main">
        <div className="row gap">
          <button className="ghost sm" onClick={() => fileRef.current?.click()} disabled={busy}>
            <Icon name="upload" size={14} /> {busy ? '読み込み中…' : '画像を選ぶ'}
          </button>
          <input value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && saveEmoji()}
            placeholder="または絵文字" className="icon-input" />
          {draft && <button className="ghost sm" onClick={saveEmoji} disabled={!valid}>変更</button>}
        </div>
        <div className="muted tiny">
          {isImageIcon(state.icons[keyword]) ? '自分の画像' : state.icons[keyword] ? '設定済みの絵文字' : current ? '内蔵辞書から' : '未設定'}
          {state.icons[keyword] && <button className="link tiny" onClick={() => dispatch({ type: 'icon/clear', keyword })}> ・ 元に戻す</button>}
          <br />画像はここにドロップ / 貼り付け（Ctrl+V）もできます
        </div>
        {err && <div className="ai-error tiny">{err}</div>}
      </div>
    </div>
  );
}
