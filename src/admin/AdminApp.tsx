import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { cloudConfigured, supabase } from '@/lib/sync';
import { fetchMyRole } from '@/lib/community';
import { AdminScreen } from '@/screens/AdminScreen';
import { Icon } from '@/components/Icon';

/**
 * 管理サイト（一般向けのアプリとは別のサイトとして公開する）。
 *
 * - 匿名ログインはしない。登録済みのメールアドレスに届くリンクでだけ入れる
 * - ロール（admin / moderator）がない人には何も見せない
 * - 権限の確認はサーバー（Supabase の RLS）でも毎回行う。この画面の判定は表示のためだけ
 * - 入口の守りとして、公開時は Cloudflare Access も付ける（docs/DEPLOY.md）
 */
export function AdminApp() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [role, setRole] = useState<'admin' | 'moderator' | null | undefined>(undefined);

  useEffect(() => {
    if (!cloudConfigured) return setSession(null);
    supabase().auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase().auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  const userId = session?.user.id;
  useEffect(() => {
    if (!userId) return setRole(undefined);
    let alive = true;
    setRole(undefined);
    fetchMyRole().then((r) => alive && setRole(r)).catch(() => alive && setRole(null));
    return () => {
      alive = false;
    };
  }, [userId]);

  if (!cloudConfigured) return <Center>Supabase の接続情報（VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY）が設定されていません。</Center>;
  if (session === undefined) return <Center>読み込み中…</Center>;
  // 一般向けのアプリの匿名アカウントは使わせない
  if (!session || session.user.is_anonymous) return <Login />;
  if (role === undefined) return <Center>権限を確認しています…</Center>;

  const signOut = () => supabase().auth.signOut();
  if (!role) {
    return (
      <Center>
        <p>{session.user.email} には管理の権限がありません。</p>
        <button className="ghost" onClick={signOut}>ログアウト</button>
      </Center>
    );
  }

  return (
    <div className="admin-site">
      <header className="admin-bar">
        <span className="row gap"><img className="brand-mark" src="/logo.png" alt="" /> <b>ADThinker 管理</b></span>
        <span className="row gap">
          <span className="muted small">{session.user.email}</span>
          <button className="ghost sm" onClick={signOut}>ログアウト</button>
        </span>
      </header>
      <main className="main">
        <AdminScreen role={role} />
      </main>
    </div>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return (
    <div className="boot">
      <div className="card" style={{ maxWidth: 420, textAlign: 'center' }}>{children}</div>
    </div>
  );
}

/** 登録済みのメールアドレスにログイン用のリンクを送る（新しいアカウントは作らない） */
function Login() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const send = async () => {
    setBusy(true);
    setErr(null);
    const { error } = await supabase().auth.signInWithOtp({
      email: email.trim(),
      options: { shouldCreateUser: false, emailRedirectTo: window.location.origin },
    });
    setBusy(false);
    if (!error) return setSent(true);
    console.error('[admin] signInWithOtp', error);
    // 登録の有無を外から探られないよう、「登録がない」ときは送れたように見せる
    if (/signups not allowed|not found/i.test(error.message)) return setSent(true);
    if (error.status === 429 || /rate limit/i.test(error.message)) {
      return setErr('メールの送信回数の上限に達しました。Supabase の標準のメールは 1 時間に数通までです。しばらく待ってから試してください');
    }
    setErr(`送れませんでした（${error.message}）`);
  };

  return (
    <Center>
      <div className="card-title" style={{ justifyContent: 'center' }}><Icon name="shield" /> ADThinker 管理</div>
      {sent ? (
        <p className="small">登録済みのアドレスなら、ログイン用のリンクを送りました。この端末でメールのリンクを開いてください。</p>
      ) : (
        <>
          <p className="muted small">アプリで登録したメールアドレスを入れてください。</p>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && send()} placeholder="you@example.com" style={{ width: '100%' }} />
          <div style={{ marginTop: 10 }}>
            <button className="primary" disabled={busy || !email.includes('@')} onClick={send}>ログイン用のリンクを送る</button>
          </div>
          {err && <p className="small ai-error">{err}</p>}
        </>
      )}
    </Center>
  );
}
