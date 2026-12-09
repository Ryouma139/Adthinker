import { useEffect, useRef, useState } from 'react';
import { fetchMyAiQuota } from '@/lib/community';
import { useStore } from '@/store/store';
import { downloadBackup, parseBackup, type ParsedBackup } from '@/lib/backup';
import { relativeTime } from '@/lib/router';
import { Icon } from './Icon';
import { CloudSyncSection } from './CloudSyncSection';

/** データとプライバシー：保存場所の説明・書き出し／読み込み・AI 利用の設定 */
export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const { state, dispatch, sync } = useStore();
  const fileRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<ParsedBackup | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [quota, setQuota] = useState<Awaited<ReturnType<typeof fetchMyAiQuota>>>(null);
  useEffect(() => {
    if (sync.enabled && sync.session) fetchMyAiQuota().then(setQuota);
  }, [sync.enabled, sync.session]);

  const exportNow = () => {
    downloadBackup({ notes: state.notes, lexicon: state.lexicon, posts: state.posts, tasks: state.tasks, icons: state.icons });
    setMsg({ ok: true, text: 'ファイルを書き出しました（ダウンロードフォルダを確認してください）' });
  };

  const pick = async (file?: File | null) => {
    if (!file) return;
    setMsg(null);
    try {
      setPending(parseBackup(await file.text()));
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    }
  };

  const importNow = () => {
    if (!pending) return;
    dispatch({ type: 'data/import', data: pending.data });
    setMsg({ ok: true, text: `読み込みました（メモ ${pending.counts.notes} 件・言葉 ${pending.counts.lexicon} 件）` });
    setPending(null);
  };

  const imageCount = Object.values(state.icons).filter((v) => v.startsWith('data:image/')).length;

  return (
    <div className="overlay" onClick={onClose}>
      <div className="capture settings" onClick={(e) => e.stopPropagation()}>
        <div className="between">
          <div className="capture-head"><Icon name="inbox" /> データと設定</div>
          <button className="ghost sm" onClick={onClose}><Icon name="close" size={14} /></button>
        </div>

        <section className="set-sec">
          <h3>データの保存場所</h3>
          {sync.enabled ? (
            <>
              <p className="small">
                メモ・リリック集・タスク・画像は、<b>このブラウザの中</b>に保存し、あわせて<b>クラウド（Supabase）</b>にも送って保存しています。
                クラウドのデータは本人だけが読み書きできます。
              </p>
              <ul className="consent-list small">
                <li>通信できないときもこの端末ではそのまま使え、つながったときに送ります</li>
                <li>コミュニティに投稿したものだけは、ほかの人にも公開されます（表示されるのは設定した名前だけで、メールアドレスは出ません）</li>
                <li>AI を使った回数と費用の目安は記録しますが、送った内容は保存しません</li>
              </ul>
            </>
          ) : (
            <>
              <p className="small">
                メモ・リリック集・画像などのデータは、<b>このブラウザの中にだけ</b>保存されています。サーバーには送っていません。
              </p>
              <ul className="consent-list small">
                <li>ブラウザのデータ削除・シークレットモード・別の端末やブラウザでは、データは見えません（消えます）</li>
                <li>大事なデータは、下の「書き出す」でファイルとして手元に残してください</li>
              </ul>
            </>
          )}
          <p className="muted tiny">
            いまのデータ：メモ {state.notes.length} 件 ・ 言葉 {state.lexicon.length} 件 ・ タスク {state.tasks.length} 件 ・ 画像 {imageCount} 枚
          </p>
        </section>

        {sync.enabled && <CloudSyncSection />}

        <section className="set-sec">
          <h3>書き出し・読み込み</h3>
          <div className="row gap wrap">
            <button className="primary sm" onClick={exportNow}><Icon name="upload" size={14} /> 書き出す（JSON）</button>
            <button className="ghost sm" onClick={() => fileRef.current?.click()}>ファイルから読み込む</button>
            <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
          </div>
          {pending && (
            <div className="import-confirm">
              <p className="small">
                {pending.exportedAt && <>{relativeTime(pending.exportedAt)}に書き出したファイルです。<br /></>}
                メモ {pending.counts.notes} 件・言葉 {pending.counts.lexicon} 件・タスク {pending.counts.tasks} 件・イメージ {pending.counts.icons} 件
              </p>
              <p className="small warn">読み込むと、<b>今のデータはすべてこの内容に置き換わります</b>。心配なら先に「書き出す」で今のデータを残してください。</p>
              <div className="row gap">
                <button className="ghost sm" onClick={() => setPending(null)}>やめる</button>
                <button className="ghost sm" onClick={exportNow}>先に今のデータを書き出す</button>
                <button className="primary sm danger-bg" onClick={importNow}>置き換えて読み込む</button>
              </div>
            </div>
          )}
          {msg && <p className={`small ${msg.ok ? 'ok-text' : 'ai-error'}`}>{msg.text}</p>}
        </section>

        <section className="set-sec">
          <h3>AI 機能</h3>
          <p className="small">
            オンにすると、AI ボタンを押したときに<b>そのメモや言葉の内容</b>が AI サービス（Anthropic 社の Claude）に送信されます。
            オフのときは、端末の中だけで動く簡易モードになります。
          </p>
          <div className="seg">
            <button className={state.aiConsent === 'granted' ? 'on' : ''} onClick={() => dispatch({ type: 'ai/consent', value: 'granted' })}>オン（Claude）</button>
            <button className={state.aiConsent === 'denied' ? 'on' : ''} onClick={() => dispatch({ type: 'ai/consent', value: 'denied' })}>オフ（簡易モード）</button>
            <button className={state.aiConsent === 'unset' ? 'on' : ''} onClick={() => dispatch({ type: 'ai/consent', value: 'unset' })}>使うときに確認</button>
          </div>
          {quota && (
            <p className="muted tiny">
              {quota.enabled ? `今日の利用：${quota.used} / ${quota.limit} 回（日本時間の 0 時に戻ります）` : 'いまは AI 機能を止めています（簡易モードで使えます）'}
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
