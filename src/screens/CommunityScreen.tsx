import { useCallback, useEffect, useState } from 'react';
import { useStore } from '@/store/store';
import { relativeTime } from '@/lib/router';
import { Icon } from '@/components/Icon';
import type { CommunityLang, PostKind } from '@/types/domain';
import {
  REPORT_REASONS, createPost, deletePost, fetchFeed, fetchTodayPrompt, fetchTrending, getMyProfile, reportPost, saveMyProfile, setLike,
  type FeedPost, type Profile, type ReportReason,
} from '@/lib/community';

/** 現在公開中は日本語のみ。英語・中国語は準備中（ready: false） */
const LANGS: { key: CommunityLang; label: string; ready: boolean }[] = [
  { key: 'ja', label: '日本語', ready: true },
  { key: 'en', label: 'English', ready: false },
  { key: 'zh', label: '中文', ready: false },
];
const KIND_LABEL: Record<PostKind, string> = { word: '言葉の紹介', lyric: 'リリック', question: '質問' };
const STATUS_LABEL = { hidden: '確認中のため非表示', removed: 'ガイドライン違反のため削除' } as const;
const MAX_LEN = 500;

/** ⑥ 言語コミュニティ：言葉・リリックを共有し、学び合う（投稿は Supabase に保存） */
export function CommunityScreen() {
  const { state, dispatch, sync } = useStore();
  const [lang, setLang] = useState<CommunityLang>('ja');
  const current = LANGS.find((l) => l.key === lang)!;
  const anonymous = !sync.session || Boolean(sync.session.user.is_anonymous);

  const [feed, setFeed] = useState<FeedPost[] | null>(null);
  const [trending, setTrending] = useState<{ id: string; word: string; likes: number }[]>([]);
  const [prompt, setPrompt] = useState<{ word: string; question: string } | null>(null);
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      const [f, t, p, me] = await Promise.all([fetchFeed(lang), fetchTrending(lang), fetchTodayPrompt(), getMyProfile()]);
      setFeed(f);
      setTrending(t);
      setPrompt(p);
      setProfile(me);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setFeed((f) => f ?? []);
    }
  }, [lang]);

  // ログインが済んでから読む（初回は匿名ログインを待つ）
  const userId = sync.session?.user.id;
  useEffect(() => {
    if (userId && current.ready) load();
  }, [userId, current.ready, load]);

  if (!sync.enabled) {
    return (
      <div className="screen">
        <section className="card coming-soon">
          <Icon name="community" size={36} />
          <div className="big">コミュニティを使うには、クラウド同期の設定が必要です</div>
        </section>
      </div>
    );
  }

  const patch = (id: string, p: Partial<FeedPost>) => setFeed((f) => f?.map((x) => (x.id === id ? { ...x, ...p } : x)) ?? f);

  const toggleLike = async (p: FeedPost) => {
    patch(p.id, { liked: !p.liked, likes: p.likes + (p.liked ? -1 : 1) }); // 先に画面を変えて、失敗したら戻す
    try {
      await setLike(p.id, !p.liked);
    } catch (e) {
      patch(p.id, { liked: p.liked, likes: p.likes });
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="screen">
      <header className="screen-head">
        <div>
          <h1>コミュニティ</h1>
          <p className="muted">好きな言葉とリリックを分かち合う場所。</p>
        </div>
        <button className="ghost sm" onClick={load}>新しい投稿を読む</button>
      </header>

      <div className="tabs big">
        {LANGS.map((l) => (
          <button key={l.key} className={lang === l.key ? 'on' : ''} onClick={() => setLang(l.key)}>
            {l.label}
            {!l.ready && <span className="soon">準備中</span>}
          </button>
        ))}
      </div>

      {!current.ready ? (
        <section className="card coming-soon">
          <Icon name="community" size={36} />
          <div className="big">{current.label} コミュニティは準備中です</div>
          <p className="muted">現在は日本語コミュニティのみ公開しています。公開までもう少しお待ちください。</p>
          <button className="ghost" onClick={() => setLang('ja')}>日本語コミュニティへ</button>
        </section>
      ) : (
        <div className="community">
          <div className="stack">
            {error && <p className="small ai-error">{error}</p>}

            {anonymous ? (
              <section className="card">
                <p className="small">
                  投稿するには、メールアドレスの登録が必要です（いいね・通報・リリック集への保存は登録なしでもできます）。
                  サイドバー下の「データと設定」→「クラウド同期」から登録できます。
                </p>
              </section>
            ) : profile === null ? (
              <ProfileSetup onDone={load} />
            ) : profile?.bannedUntil && new Date(profile.bannedUntil) > new Date() ? (
              <section className="card">
                <p className="small warn">投稿は {new Date(profile.bannedUntil).toLocaleDateString('ja-JP')} まで一時停止されています。</p>
              </section>
            ) : profile ? (
              <Compose lang={lang} profile={profile} lexicon={state.lexicon} onPosted={load} onError={setError} />
            ) : null}

            {feed === null && <p className="muted small">読み込み中…</p>}
            {feed?.length === 0 && <p className="muted small">まだ投稿がありません。最初のひとことをどうぞ。</p>}

            {feed?.map((p) => (
              <PostCard
                key={p.id}
                post={p}
                onLike={() => toggleLike(p)}
                onDelete={async () => {
                  if (!confirm('この投稿を削除しますか？')) return;
                  try {
                    await deletePost(p.id);
                    setFeed((f) => f?.filter((x) => x.id !== p.id) ?? f);
                  } catch (e) {
                    setError(e instanceof Error ? e.message : String(e));
                  }
                }}
                onSave={() =>
                  dispatch({ type: 'word/create', entry: { word: p.word!, reading: '', meaning: p.content, examples: [], tags: ['コミュニティ', p.lang], favorite: false } })
                }
              />
            ))}
          </div>

          <aside className="stack">
            <section className="card today-word">
              <div className="muted tiny">今日のお題</div>
              <div className="big">「{prompt?.word ?? '余白'}」</div>
              <p className="muted small">{prompt?.question ?? '「余白」から連想する言葉は？'}</p>
            </section>
            <section className="card">
              <div className="card-title"><Icon name="star" /> 人気の言葉</div>
              {trending.length === 0 && <p className="muted small">まだありません</p>}
              {trending.map((p, i) => (
                <div key={p.id} className="trend-row">
                  <span className="rank">{i + 1}</span>
                  <span>{p.word}</span>
                  <span className="muted small">♥ {p.likes}</span>
                </div>
              ))}
            </section>
            <section className="card">
              <div className="card-title">ガイドライン</div>
              <ul className="muted small guide">
                <li>短くても OK。完璧じゃなくていい</li>
                <li>他人の言葉を否定しない</li>
                <li>自分や他人の個人情報（名前・連絡先・住所）は書かない</li>
                <li>気になる投稿は「通報」から知らせてください。3 人から通報されると、確認するまで非表示になります</li>
              </ul>
            </section>
          </aside>
        </div>
      )}
    </div>
  );
}

/** 最初に投稿するときの名前の設定（メールアドレスは表に出さない） */
function ProfileSetup({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const hue = useState(() => Math.floor(Math.random() * 360))[0];
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await saveMyProfile(name, hue, false);
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="card compose">
      <div className="card-title">コミュニティで使う名前</div>
      <p className="muted small">投稿に表示される名前です（20 文字まで）。本名でなくて大丈夫です。</p>
      <div className="row gap">
        <span className="avatar" style={{ background: `hsl(${hue} 60% 55%)` }}>{name.trim()[0]?.toUpperCase() ?? '?'}</span>
        <input className="input" value={name} maxLength={20} onChange={(e) => setName(e.target.value)} placeholder="例：よるのことば" />
        <button className="primary" disabled={busy || !name.trim()} onClick={save}>はじめる</button>
      </div>
      {err && <p className="small ai-error">{err}</p>}
    </section>
  );
}

function Compose({ lang, profile, lexicon, onPosted, onError }: {
  lang: CommunityLang;
  profile: Profile;
  lexicon: { id: string; word: string; meaning: string }[];
  onPosted: () => void;
  onError: (m: string | null) => void;
}) {
  const [kind, setKind] = useState<PostKind>('word');
  const [content, setContent] = useState('');
  const [word, setWord] = useState('');
  const [busy, setBusy] = useState(false);

  const post = async () => {
    if (!content.trim()) return;
    setBusy(true);
    onError(null);
    try {
      await createPost({ lang, kind, content, word });
      setContent('');
      setWord('');
      onPosted();
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card compose">
      <div className="seg">
        {(Object.keys(KIND_LABEL) as PostKind[]).map((k) => <button key={k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>{KIND_LABEL[k]}</button>)}
      </div>
      {kind === 'word' && (
        <div className="row gap">
          <input className="input" value={word} maxLength={50} onChange={(e) => setWord(e.target.value)} placeholder="紹介する言葉" />
          <select className="input" onChange={(e) => {
            const w = lexicon.find((x) => x.id === e.target.value);
            if (w) { setWord(w.word); setContent(w.meaning); }
          }} defaultValue="">
            <option value="" disabled>リリック集から選ぶ</option>
            {lexicon.map((w) => <option key={w.id} value={w.id}>{w.word}</option>)}
          </select>
        </div>
      )}
      <textarea value={content} maxLength={MAX_LEN} onChange={(e) => setContent(e.target.value)} rows={3}
        placeholder={kind === 'lyric' ? '書いたフレーズを共有…' : kind === 'question' ? 'みんなに聞いてみたいこと…' : 'この言葉の好きなところ・ニュアンス…'} />
      <div className="between">
        <span className="muted tiny">{profile.displayName} として投稿 ・ {content.length}/{MAX_LEN}</span>
        <button className="primary" disabled={busy || !content.trim()} onClick={post}>投稿</button>
      </div>
    </section>
  );
}

function PostCard({ post: p, onLike, onDelete, onSave }: { post: FeedPost; onLike: () => void; onDelete: () => void; onSave: () => void }) {
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState<ReportReason>('spam');
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [saved, setSaved] = useState(false);

  const report = async () => {
    try {
      await reportPost(p.id, reason, note);
      setMsg({ ok: true, text: '通報しました。確認します。ありがとうございます' });
      setReporting(false);
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <article className={`card post ${p.status !== 'visible' ? 'post-hidden' : ''}`}>
      <div className="post-head">
        <span className="avatar" style={{ background: `hsl(${p.avatarHue} 60% 55%)` }}>{p.author[0]?.toUpperCase()}</span>
        <div>
          <div className="post-author">{p.author}{p.mine && <span className="muted tiny">（あなた）</span>}</div>
          <div className="muted tiny">{relativeTime(p.createdAt)} ・ {LANGS.find((l) => l.key === p.lang)?.label}</div>
        </div>
        <span className={`kind kind-${p.kind}`}>{KIND_LABEL[p.kind]}</span>
      </div>
      {p.status !== 'visible' && <p className="small warn">{STATUS_LABEL[p.status]}（あなたにだけ表示されています）</p>}
      {p.word && <div className="post-word">{p.word}</div>}
      <p className={`post-body ${p.kind === 'lyric' ? 'lyric' : ''}`}>{p.content}</p>
      <div className="post-actions">
        <button className={p.liked ? 'liked' : ''} onClick={onLike}><Icon name="heart" size={15} /> {p.likes}</button>
        {p.word && (
          <button disabled={saved} onClick={() => { onSave(); setSaved(true); }}>
            <Icon name="lyrics" size={15} /> {saved ? '保存しました' : 'リリック集に保存'}
          </button>
        )}
        {p.mine ? (
          <button onClick={onDelete}><Icon name="trash" size={15} /> 削除</button>
        ) : (
          <button onClick={() => setReporting((r) => !r)}><Icon name="flag" size={15} /> 通報</button>
        )}
      </div>
      {reporting && (
        <div className="report-form">
          <select value={reason} onChange={(e) => setReason(e.target.value as ReportReason)}>
            {(Object.keys(REPORT_REASONS) as ReportReason[]).map((r) => <option key={r} value={r}>{REPORT_REASONS[r]}</option>)}
          </select>
          <input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="補足（任意）" />
          <button className="ghost sm" onClick={report}>送る</button>
        </div>
      )}
      {msg && <p className={`small ${msg.ok ? 'ok-text' : 'ai-error'}`}>{msg.text}</p>}
    </article>
  );
}
