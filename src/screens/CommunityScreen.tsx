import { useMemo, useState } from 'react';
import { useStore } from '@/store/store';
import { relativeTime } from '@/lib/router';
import { Icon } from '@/components/Icon';
import type { CommunityLang, PostKind } from '@/types/domain';

/** 現在公開中は日本語のみ。英語・中国語は準備中（ready: false） */
const LANGS: { key: CommunityLang; label: string; ready: boolean }[] = [
  { key: 'ja', label: '日本語', ready: true },
  { key: 'en', label: 'English', ready: false },
  { key: 'zh', label: '中文', ready: false },
];
const KIND_LABEL: Record<PostKind, string> = { word: '言葉の紹介', lyric: 'リリック', question: '質問' };

/** ⑥ 言語コミュニティ：言葉・リリックを共有し、学び合う */
export function CommunityScreen() {
  const { state, dispatch } = useStore();
  const [lang, setLang] = useState<CommunityLang>('ja');
  const [kind, setKind] = useState<PostKind>('word');
  const [content, setContent] = useState('');
  const [word, setWord] = useState('');
  const current = LANGS.find((l) => l.key === lang)!;

  const feed = useMemo(() => state.posts.filter((p) => p.lang === lang), [state.posts, lang]);
  const trending = useMemo(
    () => state.posts.filter((p) => p.lang === 'ja' && p.word).sort((a, b) => b.likes - a.likes).slice(0, 5),
    [state.posts],
  );

  const post = () => {
    if (!content.trim()) return;
    dispatch({ type: 'post/create', post: { author: 'あなた', avatarHue: 250, lang: 'ja', kind, content, word: kind === 'word' ? word : undefined } });
    setContent('');
    setWord('');
  };

  return (
    <div className="screen">
      <header className="screen-head">
        <div>
          <h1>コミュニティ</h1>
          <p className="muted">好きな言葉とリリックを分かち合う場所。</p>
        </div>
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
          <section className="card compose">
            <div className="seg">
              {(Object.keys(KIND_LABEL) as PostKind[]).map((k) => <button key={k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>{KIND_LABEL[k]}</button>)}
            </div>
            {kind === 'word' && (
              <div className="row gap">
                <input className="input" value={word} onChange={(e) => setWord(e.target.value)} placeholder="紹介する言葉" />
                <select className="input" onChange={(e) => {
                  const w = state.lexicon.find((x) => x.id === e.target.value);
                  if (w) { setWord(w.word); setContent(w.meaning); }
                }} defaultValue="">
                  <option value="" disabled>リリック集から選ぶ</option>
                  {state.lexicon.map((w) => <option key={w.id} value={w.id}>{w.word}</option>)}
                </select>
              </div>
            )}
            <textarea value={content} onChange={(e) => setContent(e.target.value)} rows={3}
              placeholder={kind === 'lyric' ? '書いたフレーズを共有…' : kind === 'question' ? 'みんなに聞いてみたいこと…' : 'この言葉の好きなところ・ニュアンス…'} />
            <div className="row-end"><button className="primary" onClick={post}>投稿</button></div>
          </section>

          {feed.map((p) => (
            <article key={p.id} className="card post">
              <div className="post-head">
                <span className="avatar" style={{ background: `hsl(${p.avatarHue} 60% 55%)` }}>{p.author[0].toUpperCase()}</span>
                <div>
                  <div className="post-author">{p.author}</div>
                  <div className="muted tiny">{relativeTime(p.createdAt)} ・ {LANGS.find((l) => l.key === p.lang)?.label}</div>
                </div>
                <span className={`kind kind-${p.kind}`}>{KIND_LABEL[p.kind]}</span>
              </div>
              {p.word && <div className="post-word">{p.word}</div>}
              <p className={`post-body ${p.kind === 'lyric' ? 'lyric' : ''}`}>{p.content}</p>
              <div className="post-actions">
                <button className={p.liked ? 'liked' : ''} onClick={() => dispatch({ type: 'post/like', id: p.id })}><Icon name="heart" size={15} /> {p.likes}</button>
                <button><Icon name="chat" size={15} /> {p.replies}</button>
                {p.word && (
                  <button onClick={() => dispatch({ type: 'word/create', entry: { word: p.word!, reading: '', meaning: p.content, examples: [], tags: ['コミュニティ', p.lang], favorite: false } })}>
                    <Icon name="lyrics" size={15} /> リリック集に保存
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>

        <aside className="stack">
          <section className="card today-word">
            <div className="muted tiny">今日のお題</div>
            <div className="big">「余白」</div>
            <p className="muted small">「余白」から連想する言葉は？</p>
          </section>
          <section className="card">
            <div className="card-title"><Icon name="star" /> 人気の言葉</div>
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
              <li>通知はまとめて1日1回（集中を守る）</li>
            </ul>
          </section>
        </aside>
      </div>
      )}
    </div>
  );
}
