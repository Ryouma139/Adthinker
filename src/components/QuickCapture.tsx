import { useEffect, useRef, useState } from 'react';
import { useStore } from '@/store/store';
import { extractHashtags } from '@/lib/keywords';
import type { NoteColor } from '@/types/domain';
import { Icon } from './Icon';

const COLORS: NoteColor[] = ['gray', 'blue', 'green', 'orange', 'pink', 'violet'];

/**
 * クイックキャプチャ。ADHD 向けの最重要 UI。
 * どの画面からでも Ctrl+K で開き、分類を考えずに Enter で放り込める。
 * #タグ は自動抽出、整理はあとで（インボックス）。
 */
export function QuickCapture() {
  const { state, dispatch } = useStore();
  const [text, setText] = useState('');
  const [color, setColor] = useState<NoteColor>('gray');
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        dispatch({ type: 'ui/capture', value: !state.captureOpen });
      }
      if (e.key === 'Escape') dispatch({ type: 'ui/capture', value: false });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [state.captureOpen, dispatch]);

  useEffect(() => {
    if (state.captureOpen) setTimeout(() => ref.current?.focus(), 10);
  }, [state.captureOpen]);

  if (!state.captureOpen) return null;

  const save = () => {
    if (!text.trim()) return;
    dispatch({ type: 'note/create', note: { body: text, tags: extractHashtags(text), color, source: 'quick', inbox: true } });
    setText('');
    dispatch({ type: 'ui/capture', value: false });
  };

  return (
    <div className="overlay" onClick={() => dispatch({ type: 'ui/capture', value: false })}>
      <div className="capture" onClick={(e) => e.stopPropagation()}>
        <div className="capture-head">
          <Icon name="sparkle" />
          <span>頭に浮かんだことを、そのまま。</span>
        </div>
        <textarea
          ref={ref}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); save(); }
          }}
          placeholder="例：明日の朝、#集中 できる時間に企画を書く"
          rows={4}
        />
        <div className="capture-foot">
          <div className="color-row">
            {COLORS.map((c) => (
              <button key={c} className={`dot dot-${c} ${c === color ? 'sel' : ''}`} onClick={() => setColor(c)} aria-label={c} />
            ))}
          </div>
          <span className="muted small">Enter で保存 / Shift+Enter で改行 / 整理はあとで</span>
          <button className="primary" onClick={save}>インボックスへ</button>
        </div>
      </div>
    </div>
  );
}
