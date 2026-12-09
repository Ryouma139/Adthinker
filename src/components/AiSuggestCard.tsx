import { useState } from 'react';
import { useStore } from '@/store/store';
import { ai } from '@/lib/ai';
import type { Note, NoteColor, NoteSuggestion } from '@/types/domain';
import { Icon } from './Icon';
import { tagHue } from './Sidebar';

const COLOR_LABEL: Record<NoteColor, string> = {
  gray: '未分類', blue: '考え', green: '学び', orange: 'アイデア', pink: '創作', violet: '気づき',
};

type Phase =
  | { k: 'idle' }
  | { k: 'loading' }
  | { k: 'ready'; s: NoteSuggestion; via: 'claude' | 'local' }
  | { k: 'error'; msg: string };

/**
 * AI 整理の提案カード。AI は候補を出すだけで、何も書き換えない。
 * 項目ごとにチェックを外せ、「採用」を押したときだけメモに反映する。
 */
export function AiSuggestCard({ note }: { note: Note }) {
  const { state, dispatch } = useStore();
  const [phase, setPhase] = useState<Phase>({ k: 'idle' });
  const [useTitle, setUseTitle] = useState(true);
  const [useColor, setUseColor] = useState(true);
  const [pickedTags, setPickedTags] = useState<Set<string>>(new Set());
  const existing = [...new Set(state.notes.flatMap((n) => n.tags))];

  const run = async () => {
    setPhase({ k: 'loading' });
    try {
      const { data, via } = await ai.suggestNote({ title: note.title, body: note.body, tags: note.tags }, existing);
      setUseTitle(data.title !== note.title);
      setUseColor(data.color !== note.color);
      setPickedTags(new Set(data.tags.filter((t) => !note.tags.includes(t))));
      setPhase({ k: 'ready', s: data, via });
    } catch (e) {
      setPhase({ k: 'error', msg: e instanceof Error ? e.message : String(e) });
    }
  };

  const apply = () => {
    if (phase.k !== 'ready') return;
    const { s } = phase;
    dispatch({
      type: 'note/update',
      id: note.id,
      patch: {
        ...(useTitle ? { title: s.title } : {}),
        ...(useColor ? { color: s.color } : {}),
        tags: [...new Set([...note.tags, ...pickedTags])],
        inbox: false,
      },
    });
    setPhase({ k: 'idle' });
  };

  if (phase.k === 'idle' || phase.k === 'error') {
    return (
      <div className="ai-row">
        <button className={note.inbox ? 'ai-btn primary-ai' : 'ai-btn'} onClick={run} disabled={!note.body.trim() && !note.title.trim()}>
          <Icon name="sparkle" size={15} /> {note.inbox ? 'AIで整理する' : 'AIでタグを提案'}
        </button>
        {phase.k === 'error' && <span className="ai-error small">うまくいきませんでした：{phase.msg}</span>}
      </div>
    );
  }

  if (phase.k === 'loading') {
    return (
      <div className="ai-card loading">
        <Icon name="sparkle" size={15} /> 整理の候補を考えています…
        <div className="progress indeterminate"><div /></div>
      </div>
    );
  }

  const { s, via } = phase;
  const newTags = s.tags.filter((t) => !note.tags.includes(t));
  const changes = Number(useTitle) + Number(useColor) + pickedTags.size;

  return (
    <div className="ai-card">
      <div className="between">
        <span className="ai-title"><Icon name="sparkle" size={15} /> 整理の候補</span>
        <span className="muted tiny">{via === 'claude' ? 'Claude' : '簡易モード'}</span>
      </div>
      <p className="muted small ai-reason">{s.reason}</p>

      {s.title !== note.title && (
        <label className="ai-opt">
          <input type="checkbox" checked={useTitle} onChange={(e) => setUseTitle(e.target.checked)} />
          <span className="muted small">タイトル</span>
          <span className="ai-val">{s.title}</span>
        </label>
      )}
      {s.color !== note.color && (
        <label className="ai-opt">
          <input type="checkbox" checked={useColor} onChange={(e) => setUseColor(e.target.checked)} />
          <span className="muted small">色</span>
          <span className="ai-val"><span className={`dot dot-${s.color}`} /> {COLOR_LABEL[s.color]}</span>
        </label>
      )}
      {newTags.length > 0 && (
        <div className="ai-opt">
          <span />
          <span className="muted small">タグ</span>
          <div className="chip-wrap">
            {newTags.map((t) => {
              const on = pickedTags.has(t);
              return (
                <button key={t} className={`chip ${on ? `chip-${tagHue(t)}` : 'off'}`}
                  onClick={() => { const n = new Set(pickedTags); on ? n.delete(t) : n.add(t); setPickedTags(n); }}>
                  {on ? '✓' : '+'} #{t}{!existing.includes(t) && <span className="new-badge">新</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}
      {s.title === note.title && s.color === note.color && newTags.length === 0 && (
        <p className="small">今の分類で十分よさそうです 👍</p>
      )}

      <div className="row-end">
        <button className="ghost sm" onClick={() => setPhase({ k: 'idle' })}>やめる</button>
        <button className="primary sm" onClick={apply}>
          {changes > 0 ? `${changes} 件を採用` : '整理済みにする'}
        </button>
      </div>
    </div>
  );
}
