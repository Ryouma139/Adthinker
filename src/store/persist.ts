import { loadAll, saveDiff, type Collections, type SaveOptions } from '@/lib/db';
import type { AiConsent } from '@/lib/ai';
import type { ID } from '@/types/domain';

/**
 * 保存の振り分け。
 * - メモ・リリック集などのデータ → IndexedDB（容量が大きく、変わった分だけ書ける）
 * - 画面の設定（選択中のメモ・集中モード・AI の同意）→ localStorage（小さく、起動時にすぐ読みたい）
 * IndexedDB が使えないブラウザでは、これまでどおり localStorage にまとめて保存する。
 */

export interface UiPrefs {
  selectedNoteId: ID | null;
  focusMode: boolean;
  aiConsent: AiConsent;
}

export type Backend = 'indexeddb' | 'localStorage';

/** 旧版（〜v0.1）が全データを入れていたキー。IndexedDB へ移したあとに消す */
const LEGACY_KEY = 'adthinker:v1';
const UI_KEY = 'adthinker:ui:v1';

function readJson(key: string): Record<string, unknown> | null {
  try {
    const raw = localStorage.getItem(key);
    const v = raw ? JSON.parse(raw) : null;
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
}

export function loadPrefs(): Partial<UiPrefs> {
  // 初回は旧版のデータから設定を引き継ぐ
  const p = readJson(UI_KEY) ?? readJson(LEGACY_KEY) ?? {};
  const out: Partial<UiPrefs> = {};
  if (typeof p.selectedNoteId === 'string') out.selectedNoteId = p.selectedNoteId;
  if (typeof p.focusMode === 'boolean') out.focusMode = p.focusMode;
  if (p.aiConsent === 'unset' || p.aiConsent === 'granted' || p.aiConsent === 'denied') out.aiConsent = p.aiConsent;
  return out;
}

export function savePrefs(p: UiPrefs) {
  try {
    localStorage.setItem(UI_KEY, JSON.stringify(p));
  } catch {
    /* 設定が保存できなくても動作には影響しない */
  }
}

function pickCollections(v: Record<string, unknown>, seed: Collections): Collections {
  const arr = <T,>(x: unknown, fallback: T[]) => (Array.isArray(x) ? (x as T[]) : fallback);
  return {
    notes: arr(v.notes, seed.notes),
    lexicon: arr(v.lexicon, seed.lexicon),
    posts: arr(v.posts, seed.posts),
    tasks: arr(v.tasks, []),
    icons: v.icons && typeof v.icons === 'object' ? (v.icons as Record<string, string>) : {},
  };
}

async function boot(seed: Collections): Promise<{ data: Collections; backend: Backend }> {
  try {
    const stored = await loadAll();
    if (stored) return { data: stored, backend: 'indexeddb' };
    // 初回：旧版の localStorage のデータがあれば移す。なければサンプルデータから始める
    const legacy = readJson(LEGACY_KEY);
    const data = legacy ? pickCollections(legacy, seed) : seed;
    await saveDiff(null, data);
    localStorage.removeItem(LEGACY_KEY);
    return { data, backend: 'indexeddb' };
  } catch (e) {
    console.warn('[ADThinker] IndexedDB が使えないため、localStorage に保存します', e);
    const legacy = readJson(LEGACY_KEY);
    return { data: legacy ? pickCollections(legacy, seed) : seed, backend: 'localStorage' };
  }
}

let booting: ReturnType<typeof boot> | null = null;

/** 起動時に 1 回だけ読み込む（開発時の StrictMode で effect が 2 回走っても移行は 1 回） */
export function loadCollections(seed: Collections) {
  booting ??= boot(seed);
  return booting;
}

const KEYS = ['notes', 'lexicon', 'posts', 'tasks', 'icons'] as const;
const same = (a: Collections, b: Collections) => KEYS.every((k) => a[k] === b[k]);

/**
 * 変更を保存する関数を作る。書き込みは順番に 1 つずつ行い、待っている間に次の変更が来たら
 * 最新のものだけを書く（連続入力でも書き込みが溜まらない）。失敗したら次回は全体を書き直す。
 */
export function createSaver(backend: Backend, initial: Collections, opts: Pick<SaveOptions, 'isRemote'> = {}) {
  let committed: Collections | null = initial; // DB に確実に入っている状態
  let latest = initial;
  let queue = Promise.resolve();
  return (next: Collections) => {
    if (same(latest, next)) return;
    latest = next;
    if (backend === 'localStorage') {
      try {
        localStorage.setItem(LEGACY_KEY, JSON.stringify(next));
      } catch (e) {
        console.warn('[ADThinker] 保存できませんでした。画像イメージを減らしてください', e);
      }
      return;
    }
    queue = queue.then(async () => {
      if (latest !== next) return; // もっと新しい変更が後ろに並んでいる
      try {
        // committed が null（前回失敗）なら全体を書き直し、どれが送れていないか分からないので全部を未送信にする
        await saveDiff(committed, next, { ...opts, markAll: committed === null });
        committed = next;
      } catch (e) {
        console.warn('[ADThinker] 保存できませんでした。次の変更のときに全体を保存し直します', e);
        committed = null;
      }
    });
  };
}
