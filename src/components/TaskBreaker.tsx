import { useState } from 'react';
import { useStore } from '@/store/store';
import { ai } from '@/lib/ai';
import { Icon } from './Icon';

/**
 * 「次の一歩」：大きなやることを 15 分以内のステップに分け、
 * いま取り組むステップを 1 つだけ大きく見せる。
 */
export function TaskBreaker() {
  const { state, dispatch } = useStore();
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [via, setVia] = useState<'claude' | 'local' | null>(null);
  const [showAll, setShowAll] = useState(false);

  const task = state.tasks.find((t) => t.steps.some((s) => !s.done)) ?? state.tasks[0];
  const next = task?.steps.find((s) => !s.done);
  const doneCount = task?.steps.filter((s) => s.done).length ?? 0;
  const restMin = task?.steps.filter((s) => !s.done).reduce((a, s) => a + s.minutes, 0) ?? 0;

  const run = async () => {
    const t = input.trim();
    if (!t) return;
    setLoading(true);
    setError(null);
    try {
      const { data, via } = await ai.breakdownTask(t);
      dispatch({ type: 'task/create', title: t, breakdown: data });
      setVia(via);
      setInput('');
      setShowAll(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="card next-step">
      <div className="card-title between">
        <span><Icon name="focus" /> 次の一歩（ひとつだけ）</span>
        {via && <span className="muted tiny">{via === 'claude' ? 'Claude' : '簡易モード'}</span>}
      </div>

      {task && next ? (
        <>
          <div className="muted tiny">{task.title}</div>
          <div className="now-step">
            <button className="check" onClick={() => dispatch({ type: 'task/toggle', taskId: task.id, stepId: next.id })} aria-label="完了" />
            <div>
              <p className="big">{next.text}</p>
              <span className="min-pill">⏱ {next.minutes}分</span>
            </div>
          </div>
          {doneCount === 0 && task.hint && <p className="muted small hint">💬 {task.hint}</p>}
          <div className="step-progress">
            {task.steps.map((s) => <span key={s.id} className={s.done ? 'done' : s.id === next.id ? 'now' : ''} />)}
          </div>
          <div className="between">
            <span className="muted tiny">{doneCount}/{task.steps.length} 完了 ・ 残り約 {restMin} 分</span>
            <button className="link" onClick={() => setShowAll(!showAll)}>{showAll ? '閉じる' : 'すべてのステップ'}</button>
          </div>
          {showAll && (
            <ol className="step-list">
              {task.steps.map((s) => (
                <li key={s.id} className={s.done ? 'done' : ''}>
                  <input type="checkbox" checked={s.done} onChange={() => dispatch({ type: 'task/toggle', taskId: task.id, stepId: s.id })} />
                  <span>{s.text}</span>
                  <span className="muted tiny">{s.minutes}分</span>
                </li>
              ))}
              <li className="step-del"><button className="link danger-link" onClick={() => dispatch({ type: 'task/delete', id: task.id })}>このタスクを消す</button></li>
            </ol>
          )}
        </>
      ) : task ? (
        <p className="big">「{task.title}」ぜんぶ完了 🎉</p>
      ) : (
        <p className="muted small">手が止まっているやることを書くと、15分以内で終わるステップに分けます。</p>
      )}

      <div className="breaker-input">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && run()}
          placeholder="例：部屋の片付け / 企画書を書く"
          disabled={loading}
        />
        <button className="primary sm" onClick={run} disabled={loading || !input.trim()}>
          <Icon name="sparkle" size={14} /> {loading ? '分けています…' : '15分に分ける'}
        </button>
      </div>
      {error && <p className="ai-error small">うまくいきませんでした：{error}</p>}
    </section>
  );
}
