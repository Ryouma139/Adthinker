-- ADThinker: 個人データの同期用テーブル
--
-- 方針
-- - 画面が読み書きするのは端末内の IndexedDB。ここは端末間の同期とバックアップ用
-- - 行の id はアプリ（端末）が作る文字列。主キーは (user_id, id)
-- - 削除は deleted_at を入れる「論理削除」。別の端末に削除を伝えるため
-- - modified_at はサーバーが付ける時刻。端末は「前回の同期以降に変わった行」をこれで取る
-- - RLS: 本人の行だけ読み書きできる（メモは心の状態など個人的な内容を含むため必須）
--
-- コミュニティの投稿（posts）は他人と共有するデータなので、別のマイグレーションで設計する。

create extension if not exists moddatetime with schema extensions;

-- ---------- メモ ----------
create table public.notes (
  user_id     uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  id          text        not null,
  title       text        not null default '',
  body        text        not null default '',
  tags        text[]      not null default '{}',
  color       text        not null default 'gray'
                          check (color in ('blue', 'green', 'orange', 'pink', 'violet', 'gray')),
  inbox       boolean     not null default true,
  pinned      boolean     not null default false,
  source      text        not null default 'typed'
                          check (source in ('typed', 'quick', 'ocr', 'analyze')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz,
  modified_at timestamptz not null default now(),
  primary key (user_id, id)
);

-- ---------- リリック集 ----------
create table public.lexicon_entries (
  user_id      uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  id           text        not null,
  word         text        not null default '',
  reading      text        not null default '',
  reading_auto boolean     not null default false,
  aliases      text[]      not null default '{}',
  meaning      text        not null default '',
  examples     text[]      not null default '{}',
  tags         text[]      not null default '{}',
  favorite     boolean     not null default false,
  created_at   timestamptz not null default now(),
  deleted_at   timestamptz,
  modified_at  timestamptz not null default now(),
  primary key (user_id, id)
);

-- ---------- タスク（ステップは常にまとめて読み書きするので jsonb） ----------
create table public.tasks (
  user_id     uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  id          text        not null,
  title       text        not null default '',
  hint        text,
  steps       jsonb       not null default '[]'::jsonb,
  created_at  timestamptz not null default now(),
  deleted_at  timestamptz,
  modified_at timestamptz not null default now(),
  primary key (user_id, id)
);

-- ---------- キーワードのイメージ（絵文字 または 画像 data URL） ----------
create table public.keyword_icons (
  user_id     uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  keyword     text        not null,
  value       text        not null default '',
  deleted_at  timestamptz,
  modified_at timestamptz not null default now(),
  primary key (user_id, keyword),
  -- 画像は端末側で 128px・約 60KB に縮めている。それより大きいものは受け付けない
  constraint keyword_icons_value_size check (octet_length(value) <= 100000)
);

-- ---------- 共通: 変更時刻・差分取得用の索引・RLS ----------
do $$
declare t text;
begin
  foreach t in array array['notes', 'lexicon_entries', 'tasks', 'keyword_icons'] loop
    execute format(
      'create trigger set_modified_at before update on public.%I
         for each row execute procedure extensions.moddatetime (modified_at)', t);
    execute format('create index %I on public.%I (user_id, modified_at)', t || '_user_modified_idx', t);
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy "own rows" on public.%I for all to authenticated
         using ((select auth.uid()) = user_id)
         with check ((select auth.uid()) = user_id)', t);
  end loop;
end $$;
