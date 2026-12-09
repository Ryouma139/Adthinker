import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import type { LexiconEntry, Note, Task } from '@/types/domain';
import { clearDirty, getDirty, getMeta, markAllDirty, setMeta, SYNCED, type Collections, type SyncedName } from './db';

/**
 * クラウド同期（Supabase）。
 *
 * 画面が読み書きするのは端末内の IndexedDB。ここはその裏で
 *   1. 受け取る: 前回以降にクラウドで変わった行を取り、端末に反映（端末で未送信のものは端末を優先）
 *   2. 送る:     端末で変わったもの（未送信の印があるもの）を upsert。消したものは deleted_at を入れて送る
 * を繰り返す。通信できないときは何もしないで待つ（端末ではそのまま使える）。
 *
 * 最初の同期（その端末・そのアカウントで初めて）:
 *   - クラウドが空 → 端末のデータを全部上げる
 *   - クラウドにデータがある → クラウドの内容に置き換える（端末で未送信のものだけは残して上げる）
 *
 * 環境変数 VITE_SUPABASE_URL と VITE_SUPABASE_ANON_KEY がないときは、同期は無効（端末だけで動く）。
 */

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
export const cloudConfigured = Boolean(SUPABASE_URL && SUPABASE_KEY);

let client: SupabaseClient | null = null;
export function supabase(): SupabaseClient {
  if (!cloudConfigured) throw new Error('クラウド同期が設定されていません');
  client ??= createClient(SUPABASE_URL!, SUPABASE_KEY!, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  return client;
}

/* ---------- 行 ⇄ アプリの型 ---------- */

type Row = Record<string, unknown>;

const TABLE: Record<SyncedName, string> = { notes: 'notes', lexicon: 'lexicon_entries', tasks: 'tasks', icons: 'keyword_icons' };
const KEY_COL: Record<SyncedName, string> = { notes: 'id', lexicon: 'id', tasks: 'id', icons: 'keyword' };

/** 削除の印を送るときに空にする列（消したメモの中身をクラウドに残さない） */
const CLEARED: Record<SyncedName, Row> = {
  notes: { title: '', body: '', tags: [] },
  lexicon: { word: '', reading: '', aliases: [], meaning: '', examples: [], tags: [] },
  tasks: { title: '', hint: null, steps: [] },
  icons: { value: '' },
};

/*
 * 端末のデータは古い版で作られたものもあり、後から増えた項目（source など）が欠けていることがある。
 * 欠けた項目を null で送ると「必須の列が空」で拒否され同期全体が止まるので、既定値で埋めて送る。
 */
const COLORS = new Set(['blue', 'green', 'orange', 'pink', 'violet', 'gray']);
const SOURCES = new Set(['typed', 'quick', 'ocr', 'analyze']);
const strArr = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
const time = (v: unknown, fallback?: unknown) => (typeof v === 'string' && v ? v : typeof fallback === 'string' && fallback ? fallback : new Date().toISOString());

const toRow = {
  notes: (n: Note): Row => ({
    id: n.id, title: n.title ?? '', body: n.body ?? '', tags: strArr(n.tags),
    color: COLORS.has(n.color) ? n.color : 'gray', inbox: Boolean(n.inbox), pinned: Boolean(n.pinned),
    source: SOURCES.has(n.source) ? n.source : 'typed',
    created_at: time(n.createdAt), updated_at: time(n.updatedAt, n.createdAt), deleted_at: null,
  }),
  lexicon: (w: LexiconEntry): Row => ({
    id: w.id, word: w.word ?? '', reading: w.reading ?? '', reading_auto: Boolean(w.readingAuto), aliases: strArr(w.aliases),
    meaning: w.meaning ?? '', examples: strArr(w.examples), tags: strArr(w.tags), favorite: Boolean(w.favorite),
    created_at: time(w.createdAt), deleted_at: null,
  }),
  tasks: (t: Task): Row => ({
    id: t.id, title: t.title ?? '', hint: t.hint ?? null, steps: Array.isArray(t.steps) ? t.steps : [],
    created_at: time(t.createdAt), deleted_at: null,
  }),
};

const fromRow = {
  notes: (r: Row): Note => ({
    id: r.id as string, title: r.title as string, body: r.body as string, tags: (r.tags as string[]) ?? [],
    color: r.color as Note['color'], inbox: r.inbox as boolean, pinned: r.pinned as boolean, source: r.source as Note['source'],
    createdAt: r.created_at as string, updatedAt: r.updated_at as string,
  }),
  lexicon: (r: Row): LexiconEntry => ({
    id: r.id as string, word: r.word as string, reading: r.reading as string,
    ...(r.reading_auto ? { readingAuto: true } : {}),
    ...((r.aliases as string[])?.length ? { aliases: r.aliases as string[] } : {}),
    meaning: r.meaning as string, examples: (r.examples as string[]) ?? [], tags: (r.tags as string[]) ?? [],
    favorite: r.favorite as boolean, createdAt: r.created_at as string,
  }),
  tasks: (r: Row): Task => ({
    id: r.id as string, title: r.title as string, steps: (r.steps as Task['steps']) ?? [],
    ...(r.hint ? { hint: r.hint as string } : {}), createdAt: r.created_at as string,
  }),
};

/* ---------- クラウドから来た変更（送り返さないための目印） ---------- */

const remoteItems = new WeakSet<object>();
const remoteDeleted = new Set<string>();
const remoteIcons = new Map<string, string>();

/** saveDiff に渡す。クラウドから受け取った変更なら true（未送信の印を付けない） */
export function isRemote(name: SyncedName, key: string, value: unknown): boolean {
  if (value === undefined) return remoteDeleted.delete(`${name}:${key}`);
  if (name === 'icons') {
    const hit = remoteIcons.get(key) === value;
    if (hit) remoteIcons.delete(key);
    return hit;
  }
  return typeof value === 'object' && value !== null && remoteItems.has(value);
}

/** 端末の状態に反映する変更。store の data/merge がそのまま受け取る */
export interface RemoteChanges {
  notes: { upsert: Note[]; remove: string[] };
  lexicon: { upsert: LexiconEntry[]; remove: string[] };
  tasks: { upsert: Task[]; remove: string[] };
  icons: { set: Record<string, string>; remove: string[] };
}

const emptyChanges = (): RemoteChanges => ({
  notes: { upsert: [], remove: [] },
  lexicon: { upsert: [], remove: [] },
  tasks: { upsert: [], remove: [] },
  icons: { set: {}, remove: [] },
});

/* ---------- 送受信 ---------- */

const PAGE = 1000;
/** サーバーの時刻の前後関係が前後しても取りこぼさないよう、少し前から取り直す（同じ行を 2 回反映しても害はない） */
const OVERLAP_MS = 10_000;
const PUSH_CHUNK = 200;

async function pullTable(name: SyncedName, since: string | null): Promise<Row[]> {
  const rows: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    let q = supabase().from(TABLE[name]).select('*').order('modified_at').order(KEY_COL[name]).range(from, from + PAGE - 1);
    if (since) q = q.gte('modified_at', new Date(new Date(since).getTime() - OVERLAP_MS).toISOString());
    const { data, error } = await q;
    if (error) throw new Error(`${TABLE[name]} の受信: ${error.message}`);
    rows.push(...(data as Row[]));
    if (data.length < PAGE) return rows;
  }
}

async function upsertRows(name: SyncedName, rows: Row[], tombstone: boolean) {
  for (let i = 0; i < rows.length; i += PUSH_CHUNK) {
    const { error } = await supabase()
      .from(TABLE[name])
      // 削除の印は中身を空にした列だけ送る。送らない列（色など）は、新しく作る行なら既定値、既にある行ならそのまま
      .upsert(rows.slice(i, i + PUSH_CHUNK), { onConflict: `user_id,${KEY_COL[name]}`, defaultToNull: !tombstone });
    if (error) throw new Error(`${TABLE[name]} の送信: ${error.message}${error.details ? `（${error.details}）` : ''}`);
  }
}

export type SyncStatus =
  | { kind: 'off' }
  | { kind: 'syncing' }
  | { kind: 'ok'; at: string }
  | { kind: 'offline' }
  | { kind: 'error'; message: string };

export interface SyncHooks {
  /** いまの端末の状態（最新） */
  getState(): Collections;
  /** クラウドから来た変更を端末に反映する */
  apply(changes: RemoteChanges): void;
  onStatus(s: SyncStatus): void;
  onSession(s: Session | null): void;
}

export function createSync(hooks: SyncHooks) {
  let running = false;
  let again = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function ensureSession(): Promise<Session> {
    const { data } = await supabase().auth.getSession();
    if (data.session) return data.session;
    // 登録なしで始められるよう、まず匿名で入る。あとからメールを紐づければ別の端末でも使える
    const { data: signed, error } = await supabase().auth.signInAnonymously();
    if (error || !signed.session) throw error ?? new Error('ログインできませんでした');
    return signed.session;
  }

  async function pull(firstSync: boolean, dirty: Record<SyncedName, Record<string, string>>) {
    const since = firstSync ? null : ((await getMeta<string>('pulledAt')) ?? null);
    const tables = await Promise.all(SYNCED.map((n) => pullTable(n, since)));
    const byName = Object.fromEntries(SYNCED.map((n, i) => [n, tables[i]])) as Record<SyncedName, Row[]>;
    const latest = tables.flat().reduce<string | null>((m, r) => (!m || (r.modified_at as string) > m ? (r.modified_at as string) : m), since);

    const live = (n: SyncedName) => byName[n].filter((r) => !r.deleted_at);
    const cloudEmpty = SYNCED.every((n) => live(n).length === 0);
    const local = hooks.getState();

    if (firstSync && cloudEmpty) {
      // このアカウントで最初の端末：手元のデータを全部上げる
      await markAllDirty(local);
      return latest;
    }

    const ch = emptyChanges();
    const isDirty = (n: SyncedName, k: string) => k in dirty[n];

    for (const n of ['notes', 'lexicon', 'tasks'] as const) {
      const seen = new Set<string>();
      for (const r of byName[n]) {
        const id = r.id as string;
        seen.add(id);
        if (isDirty(n, id)) continue; // 端末でまだ送っていない変更がある → 端末を優先（このあと送る）
        if (r.deleted_at) {
          remoteDeleted.add(`${n}:${id}`);
          ch[n].remove.push(id);
        } else {
          const item = fromRow[n](r);
          remoteItems.add(item);
          (ch[n].upsert as object[]).push(item);
        }
      }
      if (firstSync) {
        // クラウドの内容に置き換える：クラウドにない端末のデータ（サンプルなど）は消す
        for (const item of local[n]) {
          if (!seen.has(item.id) && !isDirty(n, item.id)) {
            remoteDeleted.add(`${n}:${item.id}`);
            ch[n].remove.push(item.id);
          }
        }
      }
    }

    const seenIcons = new Set<string>();
    for (const r of byName.icons) {
      const k = r.keyword as string;
      seenIcons.add(k);
      if (isDirty('icons', k)) continue;
      if (r.deleted_at) {
        remoteDeleted.add(`icons:${k}`);
        ch.icons.remove.push(k);
      } else {
        remoteIcons.set(k, r.value as string);
        ch.icons.set[k] = r.value as string;
      }
    }
    if (firstSync) {
      for (const k of Object.keys(local.icons)) {
        if (!seenIcons.has(k) && !isDirty('icons', k)) {
          remoteDeleted.add(`icons:${k}`);
          ch.icons.remove.push(k);
        }
      }
    }

    hooks.apply(ch);
    return latest;
  }

  async function push(userId: string) {
    const dirty = await getDirty();
    const s = hooks.getState();
    const now = new Date().toISOString();
    for (const n of SYNCED) {
      const keys = Object.keys(dirty[n]);
      if (keys.length === 0) continue;
      const live: Row[] = [];
      const tomb: Row[] = [];
      for (const k of keys) {
        let row: Row | null = null;
        if (n === 'icons') row = k in s.icons ? { keyword: k, value: s.icons[k], deleted_at: null } : null;
        else {
          const item = (s[n] as { id: string }[]).find((x) => x.id === k);
          if (item) row = (toRow[n] as (x: unknown) => Row)(item);
        }
        if (row) live.push({ ...row, user_id: userId });
        else tomb.push({ ...CLEARED[n], user_id: userId, [KEY_COL[n]]: k, deleted_at: now });
      }
      await upsertRows(n, live, false);
      await upsertRows(n, tomb, true);
      await clearDirty(n, dirty[n]);
    }
  }

  async function run() {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return hooks.onStatus({ kind: 'offline' });
    hooks.onStatus({ kind: 'syncing' });
    try {
      const session = await ensureSession().catch((e) => {
        throw new Error(`ログイン: ${e?.message ?? String(e)}`);
      });
      const userId = session.user.id;
      // その端末で、このアカウントとの同期が初めてか（別のアカウントに切り替えたときも初めて扱い）
      const firstSync = (await getMeta<string>('userId')) !== userId;
      const dirty = await getDirty();
      const latest = await pull(firstSync, dirty);
      await push(userId);
      if (firstSync) await setMeta('userId', userId);
      if (latest) await setMeta('pulledAt', latest);
      hooks.onStatus({ kind: 'ok', at: new Date().toISOString() });
    } catch (e) {
      console.warn('[ADThinker] 同期できませんでした', e);
      const offline = typeof navigator !== 'undefined' && !navigator.onLine;
      hooks.onStatus(offline ? { kind: 'offline' } : { kind: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  }

  /** 今すぐ同期（実行中なら、終わったあとにもう 1 回） */
  async function syncNow() {
    clearTimeout(timer);
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      do {
        again = false;
        await run();
      } while (again);
    } finally {
      running = false;
    }
  }

  /** 端末で変更があったとき。打ち続けている間は待ち、止まってから送る */
  function schedule(delayMs = 3000) {
    clearTimeout(timer);
    timer = setTimeout(syncNow, delayMs);
  }

  const onFocus = () => document.visibilityState === 'visible' && syncNow();
  const onOnline = () => syncNow();
  const interval = setInterval(syncNow, 60_000);
  document.addEventListener('visibilitychange', onFocus);
  window.addEventListener('online', onOnline);
  const { data: authSub } = supabase().auth.onAuthStateChange((event, session) => {
    hooks.onSession(session);
    // 別のアカウントでログインした（メールのリンクから戻った）→ そのアカウントと同期し直す
    if (event === 'SIGNED_IN') schedule(0);
  });

  return {
    syncNow,
    schedule,
    stop() {
      clearTimeout(timer);
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onFocus);
      window.removeEventListener('online', onOnline);
      authSub.subscription.unsubscribe();
    },
  };
}

/* ---------- アカウント（別の端末で使うためのメール登録） ---------- */

/** 匿名で使っている今のデータに、メールアドレスを紐づける（確認メールが届く） */
export async function linkEmail(email: string) {
  const { error } = await supabase().auth.updateUser({ email }, { emailRedirectTo: window.location.origin });
  if (error) throw error;
}

/** 別の端末で、登録済みのメールアドレスでログインする（ログイン用のリンクが届く） */
export async function signInWithEmail(email: string) {
  const { error } = await supabase().auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: window.location.origin } });
  if (error) throw error;
}
