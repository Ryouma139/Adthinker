import { createContext, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import type { CommunityPost, ID, LexiconEntry, Note, NoteColor, NoteSource, Task, TaskBreakdown } from '@/types/domain';
import { seedLexicon, seedNotes, seedPosts } from '@/data/seed';
import { canonicalTag } from '@/lib/normalize';
import { localReading } from '@/lib/kana';
import type { AiConsent } from '@/lib/ai';
import type { BackupData } from '@/lib/backup';
import type { Collections } from '@/lib/db';
import { createSaver, loadCollections, loadPrefs, savePrefs } from './persist';
import { cloudConfigured, createSync, isRemote, type RemoteChanges, type SyncStatus } from '@/lib/sync';
import type { Session } from '@supabase/supabase-js';
import { fetchMyRole } from '@/lib/community';

/**
 * アプリ全体の状態。データは IndexedDB、画面の設定は localStorage に保存する（persist.ts）。
 * サーバ同期を入れる場合は、この Action をそのまま API 呼び出しに写せる粒度にしてある。
 */
export interface AppState {
  notes: Note[];
  lexicon: LexiconEntry[];
  posts: CommunityPost[];
  tasks: Task[];
  /** キーワード → 連想イメージ（絵文字）。ユーザー設定と AI 提案を保存 */
  icons: Record<string, string>;
  /** AI（Claude）にメモ・言葉を送ってよいか。同意するまで送らない */
  aiConsent: AiConsent;
  selectedNoteId: ID | null;
  focusMode: boolean;
  captureOpen: boolean;
}

export type Action =
  | { type: 'note/create'; note: Partial<Note> & { body: string }; select?: boolean }
  | { type: 'note/update'; id: ID; patch: Partial<Note> }
  | { type: 'note/delete'; id: ID }
  | { type: 'note/select'; id: ID | null }
  | { type: 'word/create'; entry: Omit<LexiconEntry, 'id' | 'createdAt'> }
  | { type: 'word/update'; id: ID; patch: Partial<LexiconEntry> }
  | { type: 'word/delete'; id: ID }
  | { type: 'post/create'; post: Omit<CommunityPost, 'id' | 'createdAt' | 'likes' | 'liked' | 'replies'> }
  | { type: 'post/like'; id: ID }
  | { type: 'task/create'; title: string; breakdown: TaskBreakdown }
  | { type: 'task/toggle'; taskId: ID; stepId: ID }
  | { type: 'task/delete'; id: ID }
  | { type: 'icon/set'; entries: Record<string, string> }
  | { type: 'icon/clear'; keyword: string }
  | { type: 'ai/consent'; value: AiConsent }
  | { type: 'data/import'; data: BackupData }
  /** 起動時に保存済みのデータを読み込んだ */
  | { type: 'data/hydrate'; data: Collections }
  /** クラウドで変わった分を反映する（同期） */
  | { type: 'data/merge'; changes: RemoteChanges }
  | { type: 'ui/focus'; value?: boolean }
  | { type: 'ui/capture'; value: boolean }
  | { type: 'reset' };

const uid = () => Math.random().toString(36).slice(2, 10);
const now = () => new Date().toISOString();

const initial: AppState = {
  notes: seedNotes,
  lexicon: seedLexicon,
  posts: seedPosts,
  tasks: [],
  icons: {},
  aiConsent: 'unset',
  selectedNoteId: seedNotes[0].id,
  focusMode: false,
  captureOpen: false,
};

const seed: Collections = { notes: seedNotes, lexicon: seedLexicon, posts: seedPosts, tasks: [], icons: {} };

const pickCollections = (s: AppState): Collections => ({ notes: s.notes, lexicon: s.lexicon, posts: s.posts, tasks: s.tasks, icons: s.icons });

/** 中身が同じか（キーの順番は問わない）。同期で同じ内容を受け取ったときに状態を変えないため */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a).filter((k) => (a as Record<string, unknown>)[k] !== undefined);
  const kb = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined);
  return ka.length === kb.length && ka.every((k) => sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** 一覧にクラウドの変更を反映する。何も変わらなければ同じ配列を返す（保存・再描画を起こさない） */
function mergeList<T extends { id: ID; createdAt: string }>(list: T[], upsert: T[], remove: ID[]): T[] {
  const rm = new Set(remove);
  const up = new Map(upsert.map((x) => [x.id, x]));
  let changed = false;
  const kept: T[] = [];
  for (const x of list) {
    if (rm.has(x.id)) {
      changed = true;
      continue;
    }
    const y = up.get(x.id);
    up.delete(x.id);
    if (y && !sameValue(x, y)) {
      kept.push(y);
      changed = true;
    } else kept.push(x);
  }
  // 端末にまだない項目は、新しいものから先頭に入れる
  const added = [...up.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return changed || added.length ? [...added, ...kept] : list;
}

/** 画面の設定だけ先に読む。データは IndexedDB から非同期で読み込み、data/hydrate で入れる */
function loadInitial(): AppState {
  return { ...initial, ...loadPrefs() };
}

function reducer(s: AppState, a: Action): AppState {
  switch (a.type) {
    case 'note/create': {
      const firstLine = a.note.body.split('\n')[0].replace(/^#+\s*/, '').slice(0, 40);
      const note: Note = {
        id: uid(),
        title: a.note.title || firstLine || '無題のメモ',
        body: a.note.body,
        // #ＡＤＨＤ / #adhd のような表記ゆれは既存タグの表記にそろえる
        tags: [...new Set((a.note.tags ?? []).map((t) => canonicalTag(t, new Set(s.notes.flatMap((n) => n.tags)))))],
        color: a.note.color ?? ('gray' as NoteColor),
        inbox: a.note.inbox ?? true,
        pinned: false,
        source: a.note.source ?? ('typed' as NoteSource),
        createdAt: now(),
        updatedAt: now(),
      };
      return { ...s, notes: [note, ...s.notes], selectedNoteId: a.select ? note.id : s.selectedNoteId };
    }
    case 'note/update':
      return { ...s, notes: s.notes.map((n) => (n.id === a.id ? { ...n, ...a.patch, updatedAt: now() } : n)) };
    case 'note/delete': {
      const notes = s.notes.filter((n) => n.id !== a.id);
      return { ...s, notes, selectedNoteId: s.selectedNoteId === a.id ? notes[0]?.id ?? null : s.selectedNoteId };
    }
    case 'note/select':
      return { ...s, selectedNoteId: a.id };
    case 'word/create': {
      // かな語は読みが確実に決まるので、その場で埋める（漢字・英語は ReadingAutofill が Claude で補う）
      const reading = a.entry.reading.trim() || localReading(a.entry.word) || '';
      return { ...s, lexicon: [{ ...a.entry, reading, id: uid(), createdAt: now() }, ...s.lexicon] };
    }
    case 'word/update':
      return { ...s, lexicon: s.lexicon.map((w) => (w.id === a.id ? { ...w, ...a.patch } : w)) };
    case 'word/delete':
      return { ...s, lexicon: s.lexicon.filter((w) => w.id !== a.id) };
    case 'post/create':
      return { ...s, posts: [{ ...a.post, id: uid(), createdAt: now(), likes: 0, liked: false, replies: 0 }, ...s.posts] };
    case 'post/like':
      return {
        ...s,
        posts: s.posts.map((p) => (p.id === a.id ? { ...p, liked: !p.liked, likes: p.likes + (p.liked ? -1 : 1) } : p)),
      };
    case 'task/create': {
      const task: Task = {
        id: uid(),
        title: a.title,
        hint: a.breakdown.hint,
        steps: a.breakdown.steps.map((st) => ({ id: uid(), text: st.text, minutes: st.minutes, done: false })),
        createdAt: now(),
      };
      return { ...s, tasks: [task, ...s.tasks] };
    }
    case 'task/toggle':
      return {
        ...s,
        tasks: s.tasks.map((t) =>
          t.id !== a.taskId ? t : { ...t, steps: t.steps.map((st) => (st.id === a.stepId ? { ...st, done: !st.done } : st)) },
        ),
      };
    case 'task/delete':
      return { ...s, tasks: s.tasks.filter((t) => t.id !== a.id) };
    case 'icon/set':
      return { ...s, icons: { ...s.icons, ...a.entries } };
    case 'icon/clear': {
      const { [a.keyword]: _removed, ...icons } = s.icons;
      return { ...s, icons };
    }
    case 'ai/consent':
      return { ...s, aiConsent: a.value };
    case 'data/import': {
      // 書き出したデータで丸ごと置き換える（AI の同意状態や画面の状態は今のまま）
      const d = a.data;
      return {
        ...s,
        notes: d.notes,
        lexicon: d.lexicon,
        posts: d.posts ?? s.posts,
        tasks: d.tasks ?? [],
        icons: d.icons ?? {},
        selectedNoteId: d.notes[0]?.id ?? null,
      };
    }
    case 'data/hydrate': {
      const keep = a.data.notes.some((n) => n.id === s.selectedNoteId);
      return { ...s, ...a.data, selectedNoteId: keep ? s.selectedNoteId : a.data.notes[0]?.id ?? null };
    }
    case 'data/merge': {
      const c = a.changes;
      const notes = mergeList(s.notes, c.notes.upsert, c.notes.remove);
      const lexicon = mergeList(s.lexicon, c.lexicon.upsert, c.lexicon.remove);
      const tasks = mergeList(s.tasks, c.tasks.upsert, c.tasks.remove);
      let icons = s.icons;
      const setIcons = Object.entries(c.icons.set).filter(([k, v]) => s.icons[k] !== v);
      const rmIcons = c.icons.remove.filter((k) => k in s.icons);
      if (setIcons.length || rmIcons.length) {
        icons = { ...s.icons, ...Object.fromEntries(setIcons) };
        for (const k of rmIcons) delete icons[k];
      }
      if (notes === s.notes && lexicon === s.lexicon && tasks === s.tasks && icons === s.icons) return s;
      const keep = notes.some((n) => n.id === s.selectedNoteId);
      return { ...s, notes, lexicon, tasks, icons, selectedNoteId: keep ? s.selectedNoteId : notes[0]?.id ?? null };
    }
    case 'ui/focus':
      return { ...s, focusMode: a.value ?? !s.focusMode };
    case 'ui/capture':
      return { ...s, captureOpen: a.value };
    case 'reset':
      return initial;
  }
}

/** クラウド同期の様子（設定画面で表示する） */
export interface SyncInfo {
  /** 接続情報が設定されていて、端末の保存が IndexedDB のとき true */
  enabled: boolean;
  status: SyncStatus;
  session: Session | null;
  /** 管理画面に入れるか（表示の切り替え用。権限そのものはサーバーの RLS で守る） */
  role: 'admin' | 'moderator' | null;
  syncNow(): void;
}

const Ctx = createContext<{ state: AppState; dispatch: React.Dispatch<Action>; sync: SyncInfo } | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, undefined, loadInitial);
  const [ready, setReady] = useState<false | { backend: 'indexeddb' | 'localStorage' }>(false);
  const save = useRef<((c: Collections) => void) | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const [syncStatus, setSyncStatus] = useState<SyncStatus>({ kind: 'off' });
  const [session, setSession] = useState<Session | null>(null);
  const engine = useRef<ReturnType<typeof createSync> | null>(null);
  const lastSaved = useRef<Collections | null>(null);

  useEffect(() => {
    let alive = true;
    loadCollections(seed).then(({ data, backend }) => {
      if (!alive) return;
      save.current = createSaver(backend, data, { isRemote });
      lastSaved.current = data;
      dispatch({ type: 'data/hydrate', data });
      setReady({ backend });
    });
    return () => {
      alive = false;
    };
  }, []);

  // クラウド同期（接続情報があり、端末の保存が IndexedDB のときだけ）
  const syncEnabled = cloudConfigured && ready !== false && ready.backend === 'indexeddb';
  useEffect(() => {
    if (!syncEnabled) return;
    const sync = createSync({
      getState: () => pickCollections(stateRef.current),
      apply: (changes) => dispatch({ type: 'data/merge', changes }),
      onStatus: setSyncStatus,
      onSession: setSession,
    });
    engine.current = sync;
    sync.syncNow();
    return () => {
      sync.stop();
      engine.current = null;
    };
  }, [syncEnabled]);

  useEffect(() => {
    if (!ready) return;
    savePrefs({ selectedNoteId: state.selectedNoteId, focusMode: state.focusMode, aiConsent: state.aiConsent });
    const c = pickCollections(state);
    const prev = lastSaved.current;
    lastSaved.current = c;
    save.current?.(c);
    // データが変わったら、少し待ってからクラウドへ送る（打ち続けている間は待つ）
    if (prev && (prev.notes !== c.notes || prev.lexicon !== c.lexicon || prev.tasks !== c.tasks || prev.icons !== c.icons)) engine.current?.schedule();
  }, [state, ready]);

  // ログインしている人が変わったら、ロールを読み直す
  const [role, setRole] = useState<SyncInfo['role']>(null);
  const userId = session?.user.id;
  useEffect(() => {
    if (!userId) return setRole(null);
    let alive = true;
    fetchMyRole().then((r) => alive && setRole(r)).catch(() => alive && setRole(null));
    return () => {
      alive = false;
    };
  }, [userId]);

  const sync = useMemo<SyncInfo>(
    () => ({ enabled: syncEnabled, status: syncStatus, session, role, syncNow: () => engine.current?.syncNow() }),
    [syncEnabled, syncStatus, session, role],
  );
  const value = useMemo(() => ({ state, dispatch, sync }), [state, sync]);
  // 読み込みは通常一瞬。サンプルデータが一瞬見えてから入れ替わるのを避けるため、読み込むまで描かない
  if (!ready) return <div className="boot muted" role="status">読み込み中…</div>;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useStore must be used inside StoreProvider');
  return v;
}
