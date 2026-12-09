import { useEffect, useRef } from 'react';
import { useStore } from '@/store/store';
import { ai } from '@/lib/ai';

/**
 * 画面を持たない常駐コンポーネント。
 * 読みが空のまま新しく追加された言葉（書き出し分析・コミュニティ・入力漏れ）を見つけて、
 * 少し待ってからまとめて Claude に読みを付けてもらう。付けた読みには「自動」の印が付く。
 * 起動前からある言葉は対象外（リリック集の「読みを補う」ボタンで本人が実行する）。
 */
export function ReadingAutofill() {
  const { state, dispatch } = useStore();
  const startedAt = useRef(new Date().toISOString());
  const tried = useRef(new Set<string>());

  useEffect(() => {
    const targets = state.lexicon.filter((w) => !w.reading && w.createdAt >= startedAt.current && !tried.current.has(w.id));
    if (targets.length === 0) return;
    const timer = setTimeout(async () => {
      targets.forEach((w) => tried.current.add(w.id));
      try {
        const { data } = await ai.suggestReadings(targets.map((w) => w.word), { background: true });
        const byWord = new Map(data.map((d) => [d.word, d]));
        for (const w of targets) {
          const r = byWord.get(w.word);
          if (r) dispatch({ type: 'word/update', id: w.id, patch: { reading: r.reading, readingAuto: r.auto } });
        }
      } catch (e) {
        console.warn('[ADThinker] 読みの自動入力に失敗しました', e);
      }
    }, 800); // 連続で追加されたときにまとめて 1 回で送るため
    return () => clearTimeout(timer);
  }, [state.lexicon, dispatch]);

  return null;
}
