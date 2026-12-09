import { useCallback, useEffect, useState } from 'react';
import { useStore } from '@/store/store';
import { relativeTime } from '@/lib/router';
import { Icon } from '@/components/Icon';
import { REPORT_REASONS } from '@/lib/community';
import {
  addNgWord, deletePrompt, dismissReports, fetchAiLimits, fetchAiSummary, fetchLog, fetchNgWords, fetchOpenReports, fetchPrompts,
  moderatePost, removeNgWord, saveAiLimits, savePrompt, setUserBan,
  type AiLimits, type AiSummary, type DailyPrompt, type LogEntry, type ReportGroup,
} from '@/lib/admin';

/**
 * 管理画面（管理者・モデレーターのみ）。
 * ここで隠しているのは表示だけで、権限の確認はサーバーが行う。個人のメモの中身はここからは見えない。
 */
type Tab = 'reports' | 'community' | 'ai' | 'log';

export function AdminScreen() {
  const { sync } = useStore();
  const [tab, setTab] = useState<Tab>('reports');

  if (!sync.role) {
    return (
      <div className="screen">
        <section className="card coming-soon">
          <Icon name="shield" size={36} />
          <div className="big">このページは管理者・モデレーターだけが使えます</div>
        </section>
      </div>
    );
  }

  const tabs: { key: Tab; label: string; adminOnly?: boolean }[] = [
    { key: 'reports', label: '通報' },
    { key: 'community', label: 'お題・NG ワード' },
    { key: 'ai', label: 'AI の使用量', adminOnly: true },
    { key: 'log', label: '操作の記録' },
  ];

  return (
    <div className="screen">
      <header className="screen-head">
        <div>
          <h1>管理</h1>
          <p className="muted">{sync.role === 'admin' ? '管理者' : 'モデレーター'}としてログイン中。操作はすべて記録されます。</p>
        </div>
      </header>
      <div className="tabs big">
        {tabs.filter((t) => !t.adminOnly || sync.role === 'admin').map((t) => (
          <button key={t.key} className={tab === t.key ? 'on' : ''} onClick={() => setTab(t.key)}>{t.label}</button>
        ))}
      </div>
      {tab === 'reports' && <ReportsTab />}
      {tab === 'community' && <CommunityTab />}
      {tab === 'ai' && sync.role === 'admin' && <AiTab />}
      {tab === 'log' && <LogTab />}
    </div>
  );
}

/** 読み込み・エラー表示の共通部分 */
function useLoad<T>(fn: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      setError(null);
      setData(await fn());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [fn]);
  useEffect(() => {
    reload();
  }, [reload]);
  return { data, error, setError, reload };
}

/* ---------- 通報 ---------- */

function ReportsTab() {
  const { data, error, setError, reload } = useLoad(fetchOpenReports);
  const act = async (fn: () => Promise<void>) => {
    try {
      await fn();
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="stack">
      {error && <p className="small ai-error">{error}</p>}
      {data === null && <p className="muted small">読み込み中…</p>}
      {data?.length === 0 && <p className="muted small">未対応の通報はありません。</p>}
      {data?.map((g) => <ReportCard key={g.post.id} group={g} act={act} />)}
    </div>
  );
}

function ReportCard({ group: g, act }: { group: ReportGroup; act: (fn: () => Promise<void>) => Promise<void> }) {
  const [note, setNote] = useState('');
  const [banDays, setBanDays] = useState(7);
  const counts = g.reports.reduce<Record<string, number>>((m, r) => ({ ...m, [r.reason]: (m[r.reason] ?? 0) + 1 }), {});
  const selfHarm = g.reports.some((r) => r.reason === 'self_harm');

  return (
    <section className="card">
      <div className="between">
        <div className="card-title"><Icon name="flag" /> 通報 {g.reports.length} 件</div>
        <span className="muted tiny">
          {g.post.status === 'hidden' ? '自動で非表示中' : g.post.status === 'removed' ? '削除済み' : '公開中'}
        </span>
      </div>
      <div className="chip-wrap">
        {Object.entries(counts).map(([r, n]) => <span key={r} className="chip">{REPORT_REASONS[r as keyof typeof REPORT_REASONS]} ×{n}</span>)}
      </div>
      {selfHarm && (
        <p className="small warn">
          つらそうな内容の通報があります。削除だけで終わらせず、投稿者がひとりで抱え込まないよう、相談窓口の案内などの対応を検討してください。
        </p>
      )}
      <blockquote className="admin-post">
        <div className="muted tiny">{g.post.author} ・ {relativeTime(g.post.createdAt)}{g.authorBannedUntil && new Date(g.authorBannedUntil) > new Date() ? ' ・ 投稿停止中' : ''}</div>
        {g.post.word && <div className="post-word">{g.post.word}</div>}
        <p className="post-body">{g.post.content}</p>
      </blockquote>
      {g.reports.filter((r) => r.note).map((r) => <p key={r.id} className="muted small">「{r.note}」</p>)}
      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="対応のメモ（記録に残ります）" />
      <div className="row gap wrap">
        <button className="ghost sm" onClick={() => act(() => dismissReports(g.post.id, note))}>問題なし（公開に戻す）</button>
        <button className="ghost sm" onClick={() => act(() => moderatePost(g.post.id, 'hidden', note))}>非表示にする</button>
        <button className="primary sm danger-bg" onClick={() => act(() => moderatePost(g.post.id, 'removed', note))}>削除する</button>
        <span className="muted tiny">投稿者を</span>
        <select value={banDays} onChange={(e) => setBanDays(Number(e.target.value))}>
          <option value={1}>1 日</option>
          <option value={7}>7 日</option>
          <option value={30}>30 日</option>
          <option value={3650}>無期限</option>
        </select>
        <button className="ghost sm" onClick={() => act(() => setUserBan(g.post.userId, banDays, note))}>投稿停止</button>
        {g.authorBannedUntil && new Date(g.authorBannedUntil) > new Date() && (
          <button className="ghost sm" onClick={() => act(() => setUserBan(g.post.userId, null, note))}>停止を解除</button>
        )}
      </div>
    </section>
  );
}

/* ---------- お題・NG ワード ---------- */

function CommunityTab() {
  const words = useLoad(fetchNgWords);
  const prompts = useLoad(fetchPrompts);
  const [newWord, setNewWord] = useState('');
  const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10); // 日本時間の今日
  const [draft, setDraft] = useState<DailyPrompt>({ day: today, word: '', question: '' });

  const run = async (fn: () => Promise<void>, l: { reload: () => Promise<void>; setError: (m: string | null) => void }) => {
    try {
      await fn();
      await l.reload();
    } catch (e) {
      l.setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="grid-2">
      <section className="card">
        <div className="card-title">今日のお題</div>
        <p className="muted small">日付ごとに 1 つ。未来の日付で予約できます（その日になるまで一般の人には見えません）。</p>
        <div className="row gap wrap">
          <input type="date" value={draft.day} onChange={(e) => setDraft({ ...draft, day: e.target.value })} />
          <input value={draft.word} maxLength={30} onChange={(e) => setDraft({ ...draft, word: e.target.value })} placeholder="お題の言葉" />
        </div>
        <input value={draft.question} maxLength={100} onChange={(e) => setDraft({ ...draft, question: e.target.value })} placeholder="問いかけ（例：「余白」から連想する言葉は？）" />
        <div className="row-end">
          <button className="primary sm" disabled={!draft.word.trim() || !draft.question.trim()}
            onClick={() => run(() => savePrompt(draft), prompts).then(() => setDraft({ day: today, word: '', question: '' }))}>保存</button>
        </div>
        {prompts.error && <p className="small ai-error">{prompts.error}</p>}
        {prompts.data?.map((p) => (
          <div key={p.day} className="between admin-row">
            <span><span className="muted tiny">{p.day}{p.day > today ? '（予約）' : ''}</span> 「{p.word}」 <span className="muted small">{p.question}</span></span>
            <button className="ghost sm" onClick={() => setDraft(p)}>編集</button>
            <button className="ghost sm danger" onClick={() => run(() => deletePrompt(p.day), prompts)}><Icon name="trash" size={14} /></button>
          </div>
        ))}
      </section>

      <section className="card">
        <div className="card-title">NG ワード</div>
        <p className="muted small">含まれる投稿は受け付けません（大文字・小文字は区別しません）。</p>
        <div className="row gap">
          <input className="input" value={newWord} maxLength={50} onChange={(e) => setNewWord(e.target.value)} placeholder="言葉を追加" />
          <button className="ghost sm" disabled={!newWord.trim()} onClick={() => run(() => addNgWord(newWord), words).then(() => setNewWord(''))}>追加</button>
        </div>
        {words.error && <p className="small ai-error">{words.error}</p>}
        <div className="chip-wrap">
          {words.data?.map((w) => (
            <span key={w} className="chip">{w}<button onClick={() => run(() => removeNgWord(w), words)}>×</button></span>
          ))}
          {words.data?.length === 0 && <span className="muted small">登録なし</span>}
        </div>
      </section>
    </div>
  );
}

/* ---------- AI の使用量と上限 ---------- */

const usd = (n: number) => `$${Number(n).toFixed(2)}`;
const FEATURE_LABEL: Record<string, string> = {
  'suggest-note': 'メモの整理提案',
  'suggest-notes': 'まとめて整理',
  'suggest-icons': 'イメージの提案',
  'suggest-readings': '読みの自動入力',
  breakdown: 'タスク分解',
};

function AiTab() {
  const summary = useLoad<AiSummary>(useCallback(() => fetchAiSummary(14), []));
  const limits = useLoad(fetchAiLimits);
  const [draft, setDraft] = useState<AiLimits | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => setDraft(limits.data), [limits.data]);

  const today = summary.data?.daily[0];
  const todayKey = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
  const todayRow = today && today.day === todayKey ? today : undefined;

  const save = async () => {
    if (!draft) return;
    try {
      await saveAiLimits(draft);
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
      await limits.reload();
    } catch (e) {
      limits.setError(e instanceof Error ? e.message : String(e));
    }
  };

  const num = (k: keyof AiLimits, step = 1) => (
    <input type="number" min={0} step={step} value={Number(draft?.[k] ?? 0)}
      onChange={(e) => draft && setDraft({ ...draft, [k]: Number(e.target.value) })} />
  );

  return (
    <div className="stack">
      <div className="grid-2">
        <section className="card">
          <div className="card-title">今日（日本時間）</div>
          {summary.error && <p className="small ai-error">{summary.error}</p>}
          <div className="stat-row">
            <div><div className="big">{todayRow?.requests ?? 0}</div><div className="muted tiny">回</div></div>
            <div><div className="big">{usd(todayRow?.cost_usd ?? 0)}</div><div className="muted tiny">費用（目安）</div></div>
            <div><div className="big">{todayRow?.users ?? 0}</div><div className="muted tiny">人</div></div>
            <div><div className="big">{todayRow?.failures ?? 0}</div><div className="muted tiny">失敗・断り</div></div>
          </div>
          {limits.data && (
            <p className="muted small">全体の上限 {usd(limits.data.global_daily_cost_usd)} のうち {Math.round(((todayRow?.cost_usd ?? 0) / Math.max(0.0001, limits.data.global_daily_cost_usd)) * 100)}% を使用</p>
          )}
          <div className="card-title">機能ごと（今日）</div>
          {summary.data?.by_feature.map((f) => (
            <div key={f.feature} className="between admin-row"><span>{FEATURE_LABEL[f.feature] ?? f.feature}</span><span className="muted small">{f.requests} 回 ・ {usd(f.cost_usd)}</span></div>
          ))}
          {summary.data?.by_feature.length === 0 && <p className="muted small">まだ使われていません</p>}
        </section>

        <section className="card">
          <div className="card-title">上限</div>
          {limits.error && <p className="small ai-error">{limits.error}</p>}
          {draft && (
            <div className="limits-form">
              <label><input type="checkbox" checked={draft.enabled} onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })} /> AI 機能を使えるようにする（オフにすると全員が簡易モードになります）</label>
              <label>メール登録済みの人：1 日 {num('registered_daily_requests')} 回まで</label>
              <label>登録なし（匿名）の人：1 日 {num('anonymous_daily_requests')} 回まで</label>
              <label>1 人あたりの費用：1 日 $ {num('user_daily_cost_usd', 0.05)} まで</label>
              <label>全員の合計費用：1 日 $ {num('global_daily_cost_usd', 0.5)} まで（超えたら翌日まで全員止まります）</label>
              <div className="row-end">
                {saved && <span className="small ok-text">保存しました</span>}
                <button className="primary sm" onClick={save}>保存</button>
              </div>
              <p className="muted tiny">費用はトークン数と公開されている料金表から計算した目安です。正確な請求額は Claude Console で確認してください。</p>
            </div>
          )}
        </section>
      </div>

      <div className="grid-2">
        <section className="card">
          <div className="card-title">日ごと（14 日）</div>
          {summary.data?.daily.map((d) => (
            <div key={d.day} className="between admin-row">
              <span className="muted small">{d.day}</span>
              <span className="small">{d.requests} 回 ・ {d.users} 人 ・ {usd(d.cost_usd)}</span>
            </div>
          ))}
        </section>
        <section className="card">
          <div className="card-title">今日たくさん使っている人</div>
          <p className="muted tiny">回数と費用だけを表示しています（送られた内容は保存していません）。</p>
          {summary.data?.top_users.map((u) => (
            <div key={u.user_id} className="between admin-row">
              <code className="small">{u.user_id.slice(0, 8)}…</code>
              <span className="small">{u.requests} 回 ・ {usd(u.cost_usd)}</span>
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}

/* ---------- 操作の記録 ---------- */

const ACTION_LABEL: Record<string, string> = {
  'post:hidden': '投稿を非表示',
  'post:removed': '投稿を削除',
  'post:visible': '投稿を公開に戻す',
  'reports:dismiss': '通報を問題なしで閉じる',
  'user:ban': '投稿停止',
  'user:unban': '投稿停止を解除',
  insert: '追加',
  update: '変更',
  delete: '削除',
};
const TARGET_LABEL: Record<string, string> = {
  post: '投稿', user: 'ユーザー', ai_limits: 'AI の上限', ng_words: 'NG ワード', daily_prompts: '今日のお題', user_roles: 'ロール',
};

function LogTab() {
  const { data, error } = useLoad<LogEntry[]>(useCallback(() => fetchLog(100), []));
  return (
    <section className="card">
      {error && <p className="small ai-error">{error}</p>}
      {data?.length === 0 && <p className="muted small">まだ記録はありません。</p>}
      {data?.map((l) => (
        <div key={l.id} className="admin-log">
          <span className="muted tiny">{new Date(l.createdAt).toLocaleString('ja-JP')}</span>
          <span className="small"><b>{l.actor}</b> が {TARGET_LABEL[l.targetType] ?? l.targetType}：{ACTION_LABEL[l.action] ?? l.action}</span>
          {l.note && <span className="muted tiny admin-note">{l.note}</span>}
        </div>
      ))}
    </section>
  );
}
