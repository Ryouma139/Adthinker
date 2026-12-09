import type { CommunityPost, LexiconEntry, Note, Task } from '@/types/domain';

/**
 * データの書き出し・読み込み（JSON）。
 * データはこのブラウザの localStorage にしかないため、端末の変更やブラウザのデータ削除に備えて
 * 本人が手元にファイルとして残せるようにする。
 */

export const BACKUP_FORMAT = 'adthinker-backup';
export const BACKUP_VERSION = 1;

export interface BackupData {
  notes: Note[];
  lexicon: LexiconEntry[];
  posts?: CommunityPost[];
  tasks?: Task[];
  icons?: Record<string, string>;
}

export interface BackupFile extends BackupData {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
}

export function makeBackup(d: BackupData): BackupFile {
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: new Date().toISOString(), ...d };
}

/** ブラウザでファイルとしてダウンロードさせる */
export function downloadBackup(d: BackupData) {
  const blob = new Blob([JSON.stringify(makeBackup(d), null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  // toISOString は UTC なので、日本時間の朝 9 時前だと前日の日付になる。端末の日付を使う
  const t = new Date();
  const day = `${t.getFullYear()}${String(t.getMonth() + 1).padStart(2, '0')}${String(t.getDate()).padStart(2, '0')}`;
  a.href = url;
  a.download = `adthinker-backup-${day}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isStrArr = (v: unknown): v is string[] => Array.isArray(v) && v.every(isStr);

function validNote(n: unknown): n is Note {
  return isObj(n) && isStr(n.id) && isStr(n.title) && isStr(n.body) && isStrArr(n.tags) && isStr(n.color) && isStr(n.createdAt) && isStr(n.updatedAt);
}
function validWord(w: unknown): w is LexiconEntry {
  return isObj(w) && isStr(w.id) && isStr(w.word) && isStr(w.reading) && isStr(w.meaning) && isStrArr(w.examples) && isStrArr(w.tags) && isStr(w.createdAt);
}

export interface ParsedBackup {
  data: BackupData;
  exportedAt?: string;
  counts: { notes: number; lexicon: number; tasks: number; icons: number };
}

/**
 * 読み込んだ JSON を検証する。形が合わないものは、壊れた状態で上書きしないよう例外にする。
 * アイコンは絵文字か画像の data URL だけを受け付ける（外部 URL などは捨てる）。
 */
export function parseBackup(text: string): ParsedBackup {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('JSON として読み込めませんでした');
  }
  if (!isObj(raw) || raw.format !== BACKUP_FORMAT) throw new Error('ADThinker の書き出しファイルではありません');
  if (typeof raw.version !== 'number' || raw.version > BACKUP_VERSION) throw new Error('新しいバージョンのアプリで書き出されたファイルです');
  if (!Array.isArray(raw.notes) || !raw.notes.every(validNote)) throw new Error('メモのデータが壊れています');
  if (!Array.isArray(raw.lexicon) || !raw.lexicon.every(validWord)) throw new Error('リリック集のデータが壊れています');

  const icons: Record<string, string> = {};
  if (isObj(raw.icons)) {
    for (const [k, v] of Object.entries(raw.icons)) {
      if (isStr(v) && (v.startsWith('data:image/') || (v.length <= 16 && /\p{Extended_Pictographic}/u.test(v)))) icons[k] = v;
    }
  }
  const tasks = Array.isArray(raw.tasks) ? (raw.tasks as Task[]).filter((t) => isObj(t) && isStr(t.id) && Array.isArray(t.steps)) : [];
  const posts = Array.isArray(raw.posts) ? (raw.posts as CommunityPost[]).filter((p) => isObj(p) && isStr(p.id) && isStr(p.content)) : undefined;

  return {
    data: { notes: raw.notes, lexicon: raw.lexicon, tasks, icons, posts },
    exportedAt: isStr(raw.exportedAt) ? raw.exportedAt : undefined,
    counts: { notes: raw.notes.length, lexicon: raw.lexicon.length, tasks: tasks.length, icons: Object.keys(icons).length },
  };
}
