import type { CommunityPost, LexiconEntry, Note, Task } from '@/types/domain';

/**
 * ブラウザ内データベース（IndexedDB）への保存。依存ライブラリなし。
 *
 * - メモ・リリック集・投稿・タスクは id ごとに 1 レコード。変わったものだけ書き込む
 * - アイコンは キーワード → 値（絵文字または画像 data URL）
 * - 並び順は meta ストアに id の配列で持つ（IndexedDB はキー順でしか返さないため）
 * - 書き込みは 1 回の変更につき 1 トランザクション（途中で失敗したら全部取り消し）
 */

export interface Collections {
  notes: Note[];
  lexicon: LexiconEntry[];
  posts: CommunityPost[];
  tasks: Task[];
  icons: Record<string, string>;
}

const DB_NAME = 'adthinker';
const DB_VERSION = 1;
const LISTS = ['notes', 'lexicon', 'posts', 'tasks'] as const;
type ListName = (typeof LISTS)[number];
const ICONS = 'icons';
const META = 'meta';
const ALL_STORES = [...LISTS, ICONS, META];

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('このブラウザでは IndexedDB が使えません'));
    const r = indexedDB.open(DB_NAME, DB_VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      for (const name of LISTS) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(ICONS)) db.createObjectStore(ICONS);
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META);
    };
    r.onsuccess = () => {
      const db = r.result;
      // 別タブで新しい版の DB が開かれたら、こちらは閉じて邪魔しない
      db.onversionchange = () => db.close();
      resolve(db);
    };
    r.onerror = () => reject(r.error);
  });
  dbPromise.catch(() => (dbPromise = null));
  return dbPromise;
}

const req = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('保存が取り消されました'));
  });

function sortByOrder<T extends { id: string }>(list: T[], order: unknown): T[] {
  if (!Array.isArray(order)) return list;
  const pos = new Map(order.map((id, i) => [id, i]));
  return [...list].sort((a, b) => (pos.get(a.id) ?? order.length) - (pos.get(b.id) ?? order.length));
}

const sameIds = (a: { id: string }[], b: { id: string }[]) => a.length === b.length && a.every((x, i) => x.id === b[i].id);

/** 保存済みのデータを読む。まだ一度も保存していなければ null */
export async function loadAll(): Promise<Collections | null> {
  const db = await openDb();
  const tx = db.transaction(ALL_STORES, 'readonly');
  const meta = tx.objectStore(META);
  const [initialized, lists, orders, iconKeys, iconValues] = await Promise.all([
    req(meta.get('initialized')),
    Promise.all(LISTS.map((n) => req(tx.objectStore(n).getAll()))),
    Promise.all(LISTS.map((n) => req(meta.get(`order:${n}`)))),
    req(tx.objectStore(ICONS).getAllKeys()),
    req(tx.objectStore(ICONS).getAll()),
  ]);
  if (!initialized) return null;
  const list = (n: ListName) => sortByOrder(lists[LISTS.indexOf(n)], orders[LISTS.indexOf(n)]);
  return {
    notes: list('notes'),
    lexicon: list('lexicon'),
    posts: list('posts'),
    tasks: list('tasks'),
    icons: Object.fromEntries(iconKeys.map((k, i) => [String(k), iconValues[i]])),
  };
}

/* ---------- クラウド同期用の「未送信」印 ---------- */

/** クラウドと同期する種類（投稿はコミュニティ側で別に扱うので含めない） */
export const SYNCED = ['notes', 'lexicon', 'tasks', 'icons'] as const;
export type SyncedName = (typeof SYNCED)[number];
/** id（アイコンはキーワード）→ 変更の印。送信中にまた変わったら印が変わるので、送り終えても消さない */
export type DirtyMap = Record<string, string>;

let stampSeq = 0;
const stamp = () => `${Date.now()}.${stampSeq++}`;

export interface SaveOptions {
  /** 全部を未送信にする（保存の失敗から復旧するとき。どれが送れていないか分からないため） */
  markAll?: boolean;
  /** クラウドから受け取った変更かどうか。受け取ったものは送り返さない */
  isRemote?: (name: SyncedName, key: string, value: unknown) => boolean;
}

/**
 * prev → next の差分だけを書き込む。prev が null なら全部消してから書き直す（初回・移行・失敗後の復旧）。
 * 状態は不変更新なので、変わっていない項目は同じ参照のまま。参照が違うものだけを put する。
 * 端末で変わったもの（メモ・言葉・タスク・アイコン）には同じトランザクションで「未送信」の印を付ける。
 */
export async function saveDiff(prev: Collections | null, next: Collections, opts: SaveOptions = {}): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(ALL_STORES, 'readwrite');
  const finished = done(tx);
  const meta = tx.objectStore(META);
  const changed = new Map<SyncedName, string[]>();
  const mark = (name: string, key: string, value: unknown) => {
    if (!(SYNCED as readonly string[]).includes(name)) return;
    const n = name as SyncedName;
    if (!prev && !opts.markAll) return; // 初回の書き込み（サンプル・旧データ）は、最初の同期でまとめて扱う
    if (opts.isRemote?.(n, key, value)) return;
    changed.set(n, [...(changed.get(n) ?? []), key]);
  };

  for (const name of LISTS) {
    const before: { id: string }[] = prev ? prev[name] : [];
    const after: { id: string }[] = next[name];
    if (prev && before === after) continue;
    const store = tx.objectStore(name);
    if (!prev) store.clear();
    const old = new Map(before.map((x) => [x.id, x]));
    for (const item of after) {
      if (old.get(item.id) !== item) {
        store.put(item);
        mark(name, item.id, item);
      }
      old.delete(item.id);
    }
    for (const id of old.keys()) {
      store.delete(id);
      mark(name, id, undefined);
    }
    if (!prev || !sameIds(before, after)) meta.put(after.map((x) => x.id), `order:${name}`);
  }

  if (!prev || prev.icons !== next.icons) {
    const store = tx.objectStore(ICONS);
    if (!prev) store.clear();
    const old = prev?.icons ?? {};
    for (const [k, v] of Object.entries(next.icons)) {
      if (old[k] !== v) {
        store.put(v, k);
        mark(ICONS, k, v);
      }
    }
    for (const k of Object.keys(old)) {
      if (!(k in next.icons)) {
        store.delete(k);
        mark(ICONS, k, undefined);
      }
    }
  }

  for (const [name, keys] of changed) {
    const r = meta.get(`dirty:${name}`);
    r.onsuccess = () => {
      const m: DirtyMap = { ...(r.result ?? {}) };
      for (const k of keys) m[k] = stamp();
      meta.put(m, `dirty:${name}`);
    };
  }

  if (!prev) meta.put(true, 'initialized');
  return finished;
}

/** 未送信の印（種類ごと） */
export async function getDirty(): Promise<Record<SyncedName, DirtyMap>> {
  const db = await openDb();
  const meta = db.transaction(META, 'readonly').objectStore(META);
  const maps = await Promise.all(SYNCED.map((n) => req(meta.get(`dirty:${n}`))));
  return Object.fromEntries(SYNCED.map((n, i) => [n, (maps[i] as DirtyMap | undefined) ?? {}])) as Record<SyncedName, DirtyMap>;
}

/** 送り終えた印を消す。送っている間にまた変わったもの（印が違うもの）は残す */
export async function clearDirty(name: SyncedName, sent: DirtyMap): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(META, 'readwrite');
  const finished = done(tx);
  const meta = tx.objectStore(META);
  const r = meta.get(`dirty:${name}`);
  r.onsuccess = () => {
    const m: DirtyMap = { ...(r.result ?? {}) };
    for (const [k, s] of Object.entries(sent)) if (m[k] === s) delete m[k];
    meta.put(m, `dirty:${name}`);
  };
  return finished;
}

/** 全部を未送信にする（最初の同期でクラウドが空だったとき、手元のデータを全部上げる） */
export async function markAllDirty(data: Collections): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(META, 'readwrite');
  const finished = done(tx);
  const meta = tx.objectStore(META);
  const keys: Record<SyncedName, string[]> = {
    notes: data.notes.map((x) => x.id),
    lexicon: data.lexicon.map((x) => x.id),
    tasks: data.tasks.map((x) => x.id),
    icons: Object.keys(data.icons),
  };
  for (const n of SYNCED) meta.put(Object.fromEntries(keys[n].map((k) => [k, stamp()])), `dirty:${n}`);
  return finished;
}

/** 同期の記録（最後に受け取った時刻など）の読み書き */
export async function getMeta<T>(key: string): Promise<T | undefined> {
  const db = await openDb();
  return req(db.transaction(META, 'readonly').objectStore(META).get(`sync:${key}`)) as Promise<T | undefined>;
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(META, 'readwrite');
  tx.objectStore(META).put(value, `sync:${key}`);
  return done(tx);
}
