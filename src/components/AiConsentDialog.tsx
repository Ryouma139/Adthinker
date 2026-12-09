import { useEffect, useRef, useState } from 'react';
import { useStore } from '@/store/store';
import { registerConsentRequester, syncAiConsent, syncLocalContext } from '@/lib/ai';
import { Icon } from './Icon';

/**
 * AI 利用の確認画面。AI ボタンを初めて押したときにだけ出る。
 * 「使う」と答えるまで、メモや言葉の内容は外部（Anthropic / Claude）に送らない。
 */
export function AiConsentDialog() {
  const { state, dispatch } = useStore();
  const [open, setOpen] = useState(false);
  const resolver = useRef<((ok: boolean) => void) | null>(null);

  // store の同意状態を AI の窓口に反映
  useEffect(() => syncAiConsent(state.aiConsent), [state.aiConsent]);
  // 簡易モードのタグ照合が言い換え辞書を使えるように、リリック集を AI の窓口に渡す（外部には送らない）
  useEffect(() => syncLocalContext({ lexicon: state.lexicon }), [state.lexicon]);

  useEffect(() => {
    registerConsentRequester(
      () =>
        new Promise<boolean>((resolve) => {
          resolver.current = resolve;
          setOpen(true);
        }),
    );
    return () => registerConsentRequester(null);
  }, []);

  const answer = (ok: boolean) => {
    dispatch({ type: 'ai/consent', value: ok ? 'granted' : 'denied' });
    syncAiConsent(ok ? 'granted' : 'denied');
    setOpen(false);
    resolver.current?.(ok);
    resolver.current = null;
  };

  if (!open) return null;
  return (
    <div className="overlay">
      <div className="capture consent" role="dialog" aria-labelledby="consent-title">
        <div className="capture-head" id="consent-title"><Icon name="sparkle" /> AI 機能を使いますか？</div>
        <p>
          AI 機能を使うと、<b>そのとき選んだメモや言葉の内容</b>が、AI サービス（Anthropic 社の Claude）に送信されます。
        </p>
        <ul className="consent-list small">
          <li>送るのは、ボタンを押した対象（そのメモ・選んだ言葉・入力したタスク）だけです</li>
          <li>ほかのメモや、ブラウザに保存されている全データを送ることはありません</li>
          <li>オンにすると、新しく追加した言葉の読み（漢字・英語）も自動で問い合わせます</li>
          <li>使わない場合も、簡易モード（この端末の中だけで動くルール）で同じ機能を使えます</li>
        </ul>
        <p className="muted small">この設定は、サイドバーの「データと設定」からいつでも変えられます。</p>
        <div className="row-end">
          <button className="ghost" onClick={() => answer(false)}>使わない（簡易モード）</button>
          <button className="primary" onClick={() => answer(true)}>AI を使う</button>
        </div>
      </div>
    </div>
  );
}
