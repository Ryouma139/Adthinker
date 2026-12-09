-- ADThinker: 権限（ロール）・AI の使用量と上限・コミュニティ・管理操作の記録
--
-- 方針
-- - 管理者でも個人のメモ・リリック集の中身は読めない（このファイルのどのポリシーも notes などに触れない）
-- - AI の使用量はサーバー（service_role）だけが書く。ブラウザからは自分の分を読めるだけ
-- - コミュニティの投稿は、メール登録済みのユーザーだけが書ける（匿名アカウントの使い捨てによる荒らしを防ぐ）
-- - 管理操作はすべて moderation_log に「誰が・いつ・何を」残す

-- =====================================================================
-- 1. ロール
-- =====================================================================

create table public.user_roles (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  role       text not null check (role in ('admin', 'moderator')),
  created_at timestamptz not null default now()
);
alter table public.user_roles enable row level security;

-- 自分のロールは読める（管理画面へのリンクを出すかどうかに使う）
create policy "read own role" on public.user_roles for select to authenticated
  using ((select auth.uid()) = user_id);

-- ロールの判定。RLS の中で使うので security definer（user_roles の RLS を通らずに読む）
create function public.has_role(wanted text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.user_roles r
    where r.user_id = auth.uid()
      and (r.role = wanted or r.role = 'admin')  -- 管理者はモデレーターの権限も持つ
  );
$$;

create function public.is_registered() returns boolean
language sql stable set search_path = '' as $$
  select coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false;
$$;

-- 管理者はロールの一覧を読み、付け外しできる
create policy "admin reads roles" on public.user_roles for select to authenticated using (public.has_role('admin'));
create policy "admin manages roles" on public.user_roles for all to authenticated
  using (public.has_role('admin')) with check (public.has_role('admin'));

-- =====================================================================
-- 2. 管理操作の記録
-- =====================================================================

create table public.moderation_log (
  id          bigint generated always as identity primary key,
  actor_id    uuid references auth.users (id) on delete set null,
  action      text not null,
  target_type text not null,
  target_id   text,
  note        text,
  created_at  timestamptz not null default now()
);
alter table public.moderation_log enable row level security;
create policy "moderators read log" on public.moderation_log for select to authenticated using (public.has_role('moderator'));
-- 書き込みは下の関数・トリガーからだけ（security definer）

create function public.write_log(p_action text, p_target_type text, p_target_id text, p_note text)
returns void language sql security definer set search_path = '' as $$
  insert into public.moderation_log (actor_id, action, target_type, target_id, note)
  values (auth.uid(), p_action, p_target_type, p_target_id, p_note);
$$;
revoke execute on function public.write_log(text, text, text, text) from public, anon, authenticated;

-- 設定系テーブルの変更を自動で記録する
create function public.log_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.write_log(
    lower(tg_op), tg_table_name,
    coalesce((case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end) ->> 'user_id',
             (case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end) ->> 'word',
             (case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end) ->> 'day',
             (case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end) ->> 'id'),
    case when tg_op = 'DELETE' then to_jsonb(old)::text else to_jsonb(new)::text end);
  return coalesce(new, old);
end $$;

create trigger log_user_roles after insert or update or delete on public.user_roles
  for each row execute function public.log_change();

-- =====================================================================
-- 3. AI の使用量と上限
-- =====================================================================

-- 上限（1 行だけ）。管理者が管理画面から変える
create table public.ai_limits (
  id                        int primary key default 1 check (id = 1),
  enabled                   boolean       not null default true,   -- false なら全員 AI を止める（簡易モードになる）
  registered_daily_requests int           not null default 30  check (registered_daily_requests >= 0),
  anonymous_daily_requests  int           not null default 10  check (anonymous_daily_requests >= 0),
  user_daily_cost_usd       numeric(10,4) not null default 0.50 check (user_daily_cost_usd >= 0),
  global_daily_cost_usd     numeric(10,4) not null default 5.00 check (global_daily_cost_usd >= 0),
  updated_at                timestamptz   not null default now()
);
insert into public.ai_limits (id) values (1);
alter table public.ai_limits enable row level security;
create policy "everyone reads limits" on public.ai_limits for select to authenticated using (true);
create policy "admin updates limits" on public.ai_limits for update to authenticated
  using (public.has_role('admin')) with check (public.has_role('admin'));
create trigger log_ai_limits after update on public.ai_limits
  for each row execute function public.log_change();

-- 1 回の呼び出しごとの記録（中身は残さない：機能名・モデル・トークン数・費用だけ）
create table public.ai_usage (
  id                 bigint generated always as identity primary key,
  user_id            uuid not null references auth.users (id) on delete cascade,
  feature            text not null,
  model              text not null,
  input_tokens       int  not null default 0,
  output_tokens      int  not null default 0,
  cache_read_tokens  int  not null default 0,
  cache_write_tokens int  not null default 0,
  cost_usd           numeric(12,6) not null default 0,
  fallback           boolean not null default false,
  status             text not null default 'ok' check (status in ('ok', 'refused', 'error')),
  created_at         timestamptz not null default now()
);
create index ai_usage_user_day_idx on public.ai_usage (user_id, created_at);
create index ai_usage_day_idx on public.ai_usage (created_at);
alter table public.ai_usage enable row level security;
create policy "read own usage" on public.ai_usage for select to authenticated using ((select auth.uid()) = user_id);
create policy "admin reads usage" on public.ai_usage for select to authenticated using (public.has_role('admin'));
-- insert は service_role（サーバー）だけ。RLS のポリシーを作らないので、ブラウザからは書けない

-- 「今日」は日本時間で区切る
create function public.jst_today_start() returns timestamptz
language sql stable set search_path = '' as $$
  select (date_trunc('day', now() at time zone 'Asia/Tokyo')) at time zone 'Asia/Tokyo';
$$;

-- サーバーが AI を呼ぶ前に確かめる（service_role 専用）
create function public.ai_quota_check(p_user uuid, p_anonymous boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  with l as (select * from public.ai_limits where id = 1),
       mine as (select count(*) as n, coalesce(sum(cost_usd), 0) as cost
                from public.ai_usage where user_id = p_user and created_at >= public.jst_today_start()),
       everyone as (select coalesce(sum(cost_usd), 0) as cost
                    from public.ai_usage where created_at >= public.jst_today_start())
  select jsonb_build_object(
    'allowed', l.enabled
               and mine.n < (case when p_anonymous then l.anonymous_daily_requests else l.registered_daily_requests end)
               and mine.cost < l.user_daily_cost_usd
               and everyone.cost < l.global_daily_cost_usd,
    'reason', case
      when not l.enabled then 'disabled'
      when everyone.cost >= l.global_daily_cost_usd then 'global_cost'
      when mine.n >= (case when p_anonymous then l.anonymous_daily_requests else l.registered_daily_requests end) then 'user_requests'
      when mine.cost >= l.user_daily_cost_usd then 'user_cost'
      else null end)
  from l, mine, everyone;
$$;
revoke execute on function public.ai_quota_check(uuid, boolean) from public, anon, authenticated;

-- 本人向け：今日あと何回使えるか（設定画面に出す）
create function public.my_ai_quota() returns jsonb
language sql stable security definer set search_path = '' as $$
  with l as (select * from public.ai_limits where id = 1),
       mine as (select count(*) as n from public.ai_usage
                where user_id = auth.uid() and created_at >= public.jst_today_start())
  select jsonb_build_object(
    'enabled', l.enabled,
    'used', mine.n,
    'limit', case when public.is_registered() then l.registered_daily_requests else l.anonymous_daily_requests end)
  from l, mine;
$$;

-- 管理者向け：日ごとの合計と、使っている人の上位（中身ではなく回数と費用だけ）
create function public.admin_ai_summary(p_days int default 14) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_role('admin') then raise exception 'forbidden' using errcode = '42501'; end if;
  return jsonb_build_object(
    'daily', (select coalesce(jsonb_agg(d order by d.day desc), '[]'::jsonb) from (
      select (created_at at time zone 'Asia/Tokyo')::date as day, count(*) as requests,
             round(sum(cost_usd), 4) as cost_usd, count(distinct user_id) as users,
             count(*) filter (where status <> 'ok') as failures
      from public.ai_usage
      where created_at >= public.jst_today_start() - make_interval(days => p_days - 1)
      group by 1) d),
    'top_users', (select coalesce(jsonb_agg(u order by u.cost_usd desc), '[]'::jsonb) from (
      select user_id, count(*) as requests, round(sum(cost_usd), 4) as cost_usd
      from public.ai_usage where created_at >= public.jst_today_start()
      group by user_id order by sum(cost_usd) desc limit 20) u),
    'by_feature', (select coalesce(jsonb_agg(f order by f.cost_usd desc), '[]'::jsonb) from (
      select feature, count(*) as requests, round(sum(cost_usd), 4) as cost_usd
      from public.ai_usage where created_at >= public.jst_today_start()
      group by feature) f));
end $$;

-- =====================================================================
-- 4. コミュニティ
-- =====================================================================

-- 表示名（投稿に出る名前）。メールアドレスは表に出さない
create table public.profiles (
  user_id      uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 20),
  avatar_hue   int  not null default 250 check (avatar_hue between 0 and 359),
  banned_until timestamptz,
  ban_reason   text,
  created_at   timestamptz not null default now()
);
alter table public.profiles enable row level security;
create policy "read profiles" on public.profiles for select to authenticated using (true);
-- 利用停止の理由はほかの人に見せない（列ごとに読める範囲を絞る。理由は moderation_log に残る）
revoke select on public.profiles from anon, authenticated;
grant select (user_id, display_name, avatar_hue, banned_until, created_at) on public.profiles to authenticated;
create policy "create own profile" on public.profiles for insert to authenticated
  with check ((select auth.uid()) = user_id and public.is_registered() and banned_until is null);
-- 本人は名前と色だけ変えられる（利用停止の列は下のトリガーで守る）
create policy "update own profile" on public.profiles for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create function public.protect_profile_ban() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (new.banned_until is distinct from old.banned_until or new.ban_reason is distinct from old.ban_reason)
     and not public.has_role('moderator') then
    new.banned_until := old.banned_until;
    new.ban_reason := old.ban_reason;
  end if;
  return new;
end $$;
create trigger protect_profile_ban before update on public.profiles
  for each row execute function public.protect_profile_ban();

create function public.is_banned() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.user_id = auth.uid() and p.banned_until > now());
$$;

-- NG ワード（含む投稿は弾く）
create table public.ng_words (
  word       text primary key check (char_length(word) between 1 and 50),
  created_at timestamptz not null default now()
);
alter table public.ng_words enable row level security;
create policy "moderators manage ng words" on public.ng_words for all to authenticated
  using (public.has_role('moderator')) with check (public.has_role('moderator'));
create trigger log_ng_words after insert or delete on public.ng_words
  for each row execute function public.log_change();

-- 投稿
create table public.posts (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  lang          text not null default 'ja' check (lang in ('ja', 'en', 'zh')),
  kind          text not null check (kind in ('word', 'lyric', 'question')),
  content       text not null check (char_length(content) between 1 and 500),
  word          text check (word is null or char_length(word) between 1 and 50),
  status        text not null default 'visible' check (status in ('visible', 'hidden', 'removed')),
  status_reason text,
  like_count    int  not null default 0,
  report_count  int  not null default 0,
  created_at    timestamptz not null default now()
);
create index posts_feed_idx on public.posts (lang, status, created_at desc);
create index posts_user_idx on public.posts (user_id, created_at);
alter table public.posts enable row level security;

-- 見える投稿：公開中のもの・自分のもの・モデレーターは全部
create policy "read posts" on public.posts for select to authenticated
  using (status = 'visible' or (select auth.uid()) = user_id or public.has_role('moderator'));
create policy "create posts" on public.posts for insert to authenticated
  with check ((select auth.uid()) = user_id and public.is_registered() and not public.is_banned()
              and exists (select 1 from public.profiles p where p.user_id = auth.uid()));
create policy "delete own posts" on public.posts for delete to authenticated using ((select auth.uid()) = user_id);
-- 状態の変更（非表示など）は moderate_post() だけで行う。update のポリシーは作らない

-- 投稿の前に：NG ワード・1 日の投稿数・数値列の初期化
create function public.check_new_post() returns trigger
language plpgsql security definer set search_path = '' as $$
declare hit text;
begin
  new.status := 'visible';
  new.status_reason := null;
  new.like_count := 0;
  new.report_count := 0;
  new.created_at := now();
  select w.word into hit from public.ng_words w
   where position(lower(w.word) in lower(new.content || ' ' || coalesce(new.word, ''))) > 0 limit 1;
  if hit is not null then
    raise exception '投稿できない言葉が含まれています' using errcode = 'P0001', hint = 'ng_word';
  end if;
  if (select count(*) from public.posts p where p.user_id = new.user_id and p.created_at > now() - interval '1 day') >= 20 then
    raise exception '今日はこれ以上投稿できません（1 日 20 件まで）' using errcode = 'P0001', hint = 'post_limit';
  end if;
  return new;
end $$;
create trigger check_new_post before insert on public.posts
  for each row execute function public.check_new_post();

-- いいね
create table public.post_likes (
  post_id    uuid not null references public.posts (id) on delete cascade,
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
alter table public.post_likes enable row level security;
create policy "read own likes" on public.post_likes for select to authenticated using ((select auth.uid()) = user_id);
create policy "like" on public.post_likes for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "unlike" on public.post_likes for delete to authenticated using ((select auth.uid()) = user_id);

create function public.count_likes() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    update public.posts set like_count = like_count + 1 where id = new.post_id;
  else
    update public.posts set like_count = greatest(0, like_count - 1) where id = old.post_id;
  end if;
  return null;
end $$;
create trigger count_likes after insert or delete on public.post_likes
  for each row execute function public.count_likes();

-- 通報
create table public.post_reports (
  id          bigint generated always as identity primary key,
  post_id     uuid not null references public.posts (id) on delete cascade,
  reporter_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  reason      text not null check (reason in ('spam', 'harassment', 'self_harm', 'personal_info', 'other')),
  note        text check (note is null or char_length(note) <= 300),
  status      text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  resolved_by uuid references auth.users (id) on delete set null,
  resolved_at timestamptz,
  created_at  timestamptz not null default now(),
  unique (post_id, reporter_id)
);
create index post_reports_open_idx on public.post_reports (status, created_at);
alter table public.post_reports enable row level security;
create policy "report" on public.post_reports for insert to authenticated
  with check ((select auth.uid()) = reporter_id and status = 'open' and resolved_by is null);
create policy "read own reports" on public.post_reports for select to authenticated using ((select auth.uid()) = reporter_id);
create policy "moderators read reports" on public.post_reports for select to authenticated using (public.has_role('moderator'));

-- 通報が 3 人分たまったら、確認するまで自動で非表示にする
create function public.on_report() returns trigger
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.posts set report_count = report_count + 1 where id = new.post_id returning report_count into n;
  if n >= 3 then
    update public.posts set status = 'hidden', status_reason = 'auto: reports'
     where id = new.post_id and status = 'visible';
  end if;
  return null;
end $$;
create trigger on_report after insert on public.post_reports
  for each row execute function public.on_report();

-- 今日のお題
create table public.daily_prompts (
  day        date primary key,
  word       text not null check (char_length(word) between 1 and 30),
  question   text not null check (char_length(question) between 1 and 100),
  created_at timestamptz not null default now()
);
alter table public.daily_prompts enable row level security;
create policy "read prompts" on public.daily_prompts for select to authenticated using (day <= (now() at time zone 'Asia/Tokyo')::date);
create policy "moderators read all prompts" on public.daily_prompts for select to authenticated using (public.has_role('moderator'));
create policy "moderators manage prompts" on public.daily_prompts for all to authenticated
  using (public.has_role('moderator')) with check (public.has_role('moderator'));
create trigger log_daily_prompts after insert or update or delete on public.daily_prompts
  for each row execute function public.log_change();

-- =====================================================================
-- 5. 管理操作（モデレーター以上）
-- =====================================================================

-- 投稿の表示・非表示・削除。関係する未対応の通報はまとめて対応済みにする
create function public.moderate_post(p_post uuid, p_status text, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.has_role('moderator') then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_status not in ('visible', 'hidden', 'removed') then raise exception 'bad status'; end if;
  update public.posts set status = p_status, status_reason = p_reason where id = p_post;
  update public.post_reports set status = 'resolved', resolved_by = auth.uid(), resolved_at = now()
   where post_id = p_post and status = 'open';
  perform public.write_log('post:' || p_status, 'post', p_post::text, p_reason);
end $$;

-- 通報を「問題なし」で閉じる
create function public.dismiss_reports(p_post uuid, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.has_role('moderator') then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.post_reports set status = 'dismissed', resolved_by = auth.uid(), resolved_at = now()
   where post_id = p_post and status = 'open';
  -- 自動で非表示になっていたら戻す
  update public.posts set status = 'visible', status_reason = null
   where id = p_post and status = 'hidden' and status_reason = 'auto: reports';
  perform public.write_log('reports:dismiss', 'post', p_post::text, p_note);
end $$;

-- 投稿の一時停止・利用停止（p_until が null なら解除）
create function public.set_user_ban(p_user uuid, p_until timestamptz, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.has_role('moderator') then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_user = auth.uid() then raise exception 'cannot ban yourself'; end if;
  update public.profiles set banned_until = p_until, ban_reason = p_reason where user_id = p_user;
  perform public.write_log(case when p_until is null then 'user:unban' else 'user:ban' end, 'user', p_user::text,
                           coalesce(p_reason, '') || case when p_until is null then '' else ' (〜' || p_until::text || ')' end);
end $$;
