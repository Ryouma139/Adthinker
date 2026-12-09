import { useState } from 'react';
import { useStore } from '@/store/store';
import { linkEmail, signInWithEmail } from '@/lib/sync';
import { relativeTime } from '@/lib/router';

/** 設定画面の「クラウド同期」欄：同期の状態と、別の端末で使うためのメール登録・ログイン */
export function CloudSyncSection() {
  const { sync } = useStore();
  const [email, setEmail] = useState('');
  const [mode, setMode] = useState<'link' | 'signin'>('link');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const user = sync.session?.user;
  const anonymous = !user || user.is_anonymous;
  const st = sync.status;
  const statusText =
    st.kind === 'syncing' ? '同期しています…'
    : st.kind === 'ok' ? `同期済み（${relativeTime(st.at)}）`
    : st.kind === 'offline' ? 'オフライン（つながったら自動で同期します。この端末ではそのまま使えます）'
    : st.kind === 'error' ? `同期できませんでした：${st.message}`
    : '準備中';

  const submit = async () => {
    const v = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return setMsg({ ok: false, text: 'メールアドレスの形が正しくありません' });
    setBusy(true);
    setMsg(null);
    try {
      if (mode === 'link') {
        await linkEmail(v);
        setMsg({ ok: true, text: '確認メールを送りました。メールのリンクを開くと登録が終わります' });
      } else {
        await signInWithEmail(v);
        setMsg({ ok: true, text: 'ログイン用のリンクを送りました。この端末でメールのリンクを開いてください' });
      }
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="set-sec">
      <h3>クラウド同期</h3>
      <p className={`small ${st.kind === 'error' ? 'ai-error' : ''}`}>
        {statusText}{' '}
        {st.kind !== 'syncing' && <button className="ghost sm" onClick={sync.syncNow}>今すぐ同期</button>}
      </p>

      {anonymous ? (
        <>
          <p className="small">
            いまは<b>登録なし</b>で使っています。別の端末でも同じデータを使うには、メールアドレスを登録してください。
            登録しないまま、このブラウザのデータを消すと、クラウドのデータにも入れなくなります。
          </p>
          <div className="seg">
            <button className={mode === 'link' ? 'on' : ''} onClick={() => setMode('link')}>この端末のデータを登録</button>
            <button className={mode === 'signin' ? 'on' : ''} onClick={() => setMode('signin')}>登録済みのアカウントでログイン</button>
          </div>
          {mode === 'signin' && (
            <p className="small warn">ログインすると、この端末のデータは<b>アカウントのデータに置き換わります</b>（まだ送っていない変更は残ります）。</p>
          )}
          <div className="row gap">
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" onKeyDown={(e) => e.key === 'Enter' && submit()} />
            <button className="ghost sm" disabled={busy} onClick={submit}>{mode === 'link' ? '登録する' : 'リンクを送る'}</button>
          </div>
        </>
      ) : (
        <p className="small">{user?.email} で同期しています。ほかの端末でもこのメールアドレスでログインすると、同じデータが使えます。</p>
      )}
      {msg && <p className={`small ${msg.ok ? 'ok-text' : 'ai-error'}`}>{msg.text}</p>}
      {user && (
        <p className="muted tiny">
          あなたの ID（User UID）：<code className="uid" onClick={() => navigator.clipboard?.writeText(user.id)} title="クリックでコピー">{user.id}</code>
        </p>
      )}
    </section>
  );
}
