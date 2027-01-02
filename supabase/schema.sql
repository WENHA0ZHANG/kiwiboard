-- ═════════════════════════════════════════════════════════════════════════════
-- Poor Trader — Supabase schema (per-user data only).
-- Market data (indicators, regime, quotes) stays in Cloudflare D1; Supabase only
-- holds who the user is and what they chose: watchlists, settings, alert prefs,
-- devices, the lines they draw on the charts, their notifications, and their
-- thumbs up and down.
--
-- How to run: Supabase Dashboard → SQL Editor → paste this file → Run.
-- Safe to re-run (idempotent).
--
-- Access model
--   • Browser (anon key + user's login JWT): Row Level Security limits every
--     query to the signed-in user's own rows.
--   • Cloudflare Worker (service_role key, a Worker secret): bypasses RLS to
--     find alert recipients, prune dead push endpoints and write the log.
-- ═════════════════════════════════════════════════════════════════════════════


-- ── 1. Watchlists ────────────────────────────────────────────────────────────
-- list = 'watchlist' → the Watchlist tab;  'market' → Stocks table on Market tab.
create table if not exists public.watchlist_items (
  user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  list       text        not null default 'watchlist' check (list in ('watchlist', 'market')),
  symbol     text        not null check (symbol ~ '^[A-Z0-9^][A-Z0-9.=^-]{0,14}$'),
  name       text        check (char_length(name) <= 120),
  note       text        check (char_length(note) <= 500),
  sort_order integer     not null default 0,
  pinned     boolean     not null default false,
  added_at   timestamptz not null default now(),
  primary key (user_id, list, symbol)
);
alter table public.watchlist_items enable row level security;

drop policy if exists "watchlist: read own"   on public.watchlist_items;
drop policy if exists "watchlist: insert own" on public.watchlist_items;
drop policy if exists "watchlist: update own" on public.watchlist_items;
drop policy if exists "watchlist: delete own" on public.watchlist_items;
create policy "watchlist: read own"   on public.watchlist_items for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "watchlist: insert own" on public.watchlist_items for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "watchlist: update own" on public.watchlist_items for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "watchlist: delete own" on public.watchlist_items for delete to authenticated
  using ((select auth.uid()) = user_id);

-- Max 100 symbols per list per user (keeps the Worker's Yahoo fetches bounded).
-- Rows that already exist don't count, so an upsert of existing symbols
-- (e.g. "copy the default list" twice) never trips the cap.
create or replace function public.enforce_watchlist_cap()
returns trigger language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from public.watchlist_items w
                 where w.user_id = new.user_id and w.list = new.list and w.symbol = new.symbol)
     and (select count(*) from public.watchlist_items w
          where w.user_id = new.user_id and w.list = new.list) >= 100 then
    raise exception 'watchlist limit reached (100 symbols per list)';
  end if;
  return new;
end $$;
drop trigger if exists watchlist_cap on public.watchlist_items;
create trigger watchlist_cap before insert on public.watchlist_items
  for each row execute function public.enforce_watchlist_cap();

-- Drag-to-reorder in one call: sort_order = position in p_symbols.
-- security invoker → RLS still applies; it can only touch the caller's rows.
-- Browser: supabase.rpc('reorder_watchlist', { p_list: 'watchlist', p_symbols: [...] })
create or replace function public.reorder_watchlist(p_list text, p_symbols text[])
returns void
language sql security invoker set search_path = '' as $$
  update public.watchlist_items w
     set sort_order = o.ord - 1
    from unnest(p_symbols) with ordinality as o(symbol, ord)
   where w.user_id = auth.uid() and w.list = p_list and w.symbol = o.symbol;
$$;
revoke all on function public.reorder_watchlist(text, text[]) from public, anon;
grant execute on function public.reorder_watchlist(text, text[]) to authenticated;


-- ── 2. Notification preferences (one row per user; missing row = defaults) ────
create table if not exists public.notification_prefs (
  user_id       uuid        primary key default auth.uid() references auth.users (id) on delete cascade,
  regime_alerts boolean     not null default true,
  setup_alerts  boolean     not null default false,   -- buy points on their watchlist
  levels        text[]      not null default array['Strong Buy','Buy','Cautious Buy','Risk','Strong Risk'],
  updated_at    timestamptz not null default now(),
  constraint levels_valid check (
    levels <@ array['Strong Buy','Buy','Cautious Buy','Neutral','Caution','Risk','Strong Risk']
  )
);
-- Added 2026-11-28 (buy-point alerts); off until the user turns it on.
alter table public.notification_prefs add column if not exists setup_alerts boolean not null default false;
alter table public.notification_prefs enable row level security;

drop policy if exists "prefs: read own"   on public.notification_prefs;
drop policy if exists "prefs: insert own" on public.notification_prefs;
drop policy if exists "prefs: update own" on public.notification_prefs;
create policy "prefs: read own"   on public.notification_prefs for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "prefs: insert own" on public.notification_prefs for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "prefs: update own" on public.notification_prefs for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);


-- ── 3. Push subscriptions (one row per browser / installed app) ──────────────
create table if not exists public.push_subscriptions (
  id           bigint      generated always as identity primary key,
  user_id      uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  endpoint     text        not null unique check (endpoint like 'https://%'),
  p256dh       text        not null,
  auth         text        not null,
  user_agent   text,
  created_at   timestamptz not null default now(),
  last_push_at timestamptz,
  fail_count   integer     not null default 0
);
alter table public.push_subscriptions enable row level security;

drop policy if exists "push: read own"   on public.push_subscriptions;
drop policy if exists "push: delete own" on public.push_subscriptions;
create policy "push: read own"   on public.push_subscriptions for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "push: delete own" on public.push_subscriptions for delete to authenticated
  using ((select auth.uid()) = user_id);

-- Inserts go through this RPC so a device that switches Google accounts simply
-- moves its endpoint to the new user instead of hitting the unique constraint.
-- Browser: supabase.rpc('save_push_subscription', { p_endpoint, p_p256dh, p_auth, p_user_agent })
create or replace function public.save_push_subscription(
  p_endpoint text, p_p256dh text, p_auth text, p_user_agent text default null
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth, left(p_user_agent, 300))
  on conflict (endpoint) do update
    set user_id    = excluded.user_id,
        p256dh     = excluded.p256dh,
        auth       = excluded.auth,
        user_agent = excluded.user_agent,
        created_at = now(),
        fail_count = 0;
end $$;
revoke all on function public.save_push_subscription(text, text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text, text) to authenticated;


-- ── 4. Notification history (Worker writes; users read their own, see 9) ──────
create table if not exists public.notification_log (
  id      bigint      generated always as identity primary key,
  user_id uuid        not null references auth.users (id) on delete cascade,
  kind    text        not null,          -- 'regime', 'setup' (buy points), 'summary', 'check' (the site's own daily check, for the admin) or 'test'
  title   text        not null,
  body    text,
  url     text,
  sent_at timestamptz not null default now()
);
create index if not exists notification_log_user_sent_idx
  on public.notification_log (user_id, sent_at desc);
alter table public.notification_log enable row level security;

drop policy if exists "log: read own" on public.notification_log;
create policy "log: read own" on public.notification_log for select to authenticated
  using ((select auth.uid()) = user_id);


-- ── 5. Recipients of a regime alert (Worker only) ────────────────────────────
-- Worker: POST /rest/v1/rpc/regime_alert_targets {"p_label":"Buy"} with service_role key.
create or replace function public.regime_alert_targets(p_label text)
returns table (user_id uuid, endpoint text, p256dh text, auth text)
language sql stable security definer set search_path = '' as $$
  select s.user_id, s.endpoint, s.p256dh, s.auth
  from public.push_subscriptions s
  left join public.notification_prefs p on p.user_id = s.user_id
  where coalesce(p.regime_alerts, true)
    and p_label = any (coalesce(p.levels, array['Strong Buy','Buy','Cautious Buy','Risk','Strong Risk']));
$$;
revoke all on function public.regime_alert_targets(text) from public, anon, authenticated;
grant execute on function public.regime_alert_targets(text) to service_role;

-- Recipients of a buy-point alert (Worker only): users who turned it on.
-- Worker: POST /rest/v1/rpc/setup_alert_targets {} with service_role key.
create or replace function public.setup_alert_targets()
returns table (user_id uuid, endpoint text, p256dh text, auth text)
language sql stable security definer set search_path = '' as $$
  select s.user_id, s.endpoint, s.p256dh, s.auth
  from public.push_subscriptions s
  join public.notification_prefs p on p.user_id = s.user_id
  where p.setup_alerts;
$$;
revoke all on function public.setup_alert_targets() from public, anon, authenticated;
grant execute on function public.setup_alert_targets() to service_role;


-- ── 6. Explicit grants (needed when "expose new tables" is off in Data API) ───
grant select, insert, update, delete on public.watchlist_items    to authenticated;
grant select, insert, update         on public.notification_prefs to authenticated;
grant select, delete                 on public.push_subscriptions to authenticated;
grant select                         on public.notification_log   to authenticated;
grant all on public.watchlist_items, public.notification_prefs,
             public.push_subscriptions, public.notification_log to service_role;


-- ── 7. Chart drawings (added 2026-12-23) ─────────────────────────────────────
-- One row per drawing on the chart page (#chart/NVDA): trend lines, levels,
-- text … data = { t: tool, p: [[time, price], …], s: [color, width, dashed],
-- x: text }. The browser reads and writes it directly; the Worker never does.
create table if not exists public.chart_drawings (
  user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  id         text        not null check (id ~ '^[a-z0-9]{6,20}$'),
  symbol     text        not null check (symbol ~ '^[A-Z0-9^][A-Z0-9.=^-]{0,14}$'),
  data       jsonb       not null check (jsonb_typeof(data) = 'object' and octet_length(data::text) <= 2000),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
create index if not exists chart_drawings_user_symbol_idx
  on public.chart_drawings (user_id, symbol);
alter table public.chart_drawings enable row level security;

drop policy if exists "drawings: read own"   on public.chart_drawings;
drop policy if exists "drawings: insert own" on public.chart_drawings;
drop policy if exists "drawings: update own" on public.chart_drawings;
drop policy if exists "drawings: delete own" on public.chart_drawings;
create policy "drawings: read own"   on public.chart_drawings for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "drawings: insert own" on public.chart_drawings for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "drawings: update own" on public.chart_drawings for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "drawings: delete own" on public.chart_drawings for delete to authenticated
  using ((select auth.uid()) = user_id);

-- Max 1000 drawings per user (about 0.3 MB; the free plan has 500 MB). Saving
-- one again doesn't count as another.
create or replace function public.enforce_drawings_cap()
returns trigger language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from public.chart_drawings d
                 where d.user_id = new.user_id and d.id = new.id)
     and (select count(*) from public.chart_drawings d
          where d.user_id = new.user_id) >= 1000 then
    raise exception 'drawing limit reached (1000 per account)';
  end if;
  return new;
end $$;
drop trigger if exists drawings_cap on public.chart_drawings;
create trigger drawings_cap before insert on public.chart_drawings
  for each row execute function public.enforce_drawings_cap();

grant select, insert, update, delete on public.chart_drawings to authenticated;
grant all on public.chart_drawings to service_role;


-- ── 8. Settings in the account, alerts on each user's own list ───────────────
-- Added 2026-12-25. The site and the Worker also run without this section:
-- settings then stay on the device, and buy points come from the default list.

-- Language, theme, price colors, times, start page, account size and risk,
-- chart indicators, the Futures & Crypto list. The browser checks what it
-- reads. The Worker only reads the language, for the alerts.
create table if not exists public.user_settings (
  user_id    uuid        primary key default auth.uid() references auth.users (id) on delete cascade,
  settings   jsonb       not null default '{}'::jsonb
             check (jsonb_typeof(settings) = 'object' and octet_length(settings::text) <= 8000),
  updated_at timestamptz not null default now()
);
alter table public.user_settings enable row level security;

drop policy if exists "settings: read own"   on public.user_settings;
drop policy if exists "settings: insert own" on public.user_settings;
drop policy if exists "settings: update own" on public.user_settings;
create policy "settings: read own"   on public.user_settings for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "settings: insert own" on public.user_settings for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "settings: update own" on public.user_settings for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
grant select, insert, update on public.user_settings to authenticated;
grant all on public.user_settings to service_role;

-- Saves the settings given and keeps the others, so that two devices changing
-- different ones don't undo each other. null removes one.
-- Browser: supabase.rpc('save_settings', { p_settings: { theme: 'dark' } })
create or replace function public.save_settings(p_settings jsonb)
returns void
language sql security invoker set search_path = '' as $$
  insert into public.user_settings as s (user_id, settings)
  values (auth.uid(), jsonb_strip_nulls(p_settings))
  on conflict (user_id) do update
    set settings = jsonb_strip_nulls(s.settings || p_settings), updated_at = now();
$$;
revoke all on function public.save_settings(jsonb) from public, anon;
grant execute on function public.save_settings(jsonb) to authenticated;

-- The after-close summary, and quiet hours in the user's own time.
alter table public.notification_prefs add column if not exists summary_alerts boolean not null default false;
alter table public.notification_prefs add column if not exists quiet_hours    boolean not null default false;
alter table public.notification_prefs add column if not exists quiet_from     time    not null default '23:00';
alter table public.notification_prefs add column if not exists quiet_to       time    not null default '07:00';
alter table public.notification_prefs add column if not exists time_zone      text    not null default 'UTC';

-- A time zone Postgres doesn't know would stop everybody's alerts.
create or replace function public.check_time_zone()
returns trigger language plpgsql set search_path = '' as $$
begin
  perform now() at time zone new.time_zone;
  return new;
exception when others then
  new.time_zone := 'UTC';
  return new;
end $$;
drop trigger if exists prefs_time_zone on public.notification_prefs;
create trigger prefs_time_zone before insert or update on public.notification_prefs
  for each row execute function public.check_time_zone();

-- From 23:00 to 07:00, or from 13:00 to 15:00. The same time twice is never.
create or replace function public.in_quiet_hours(p_on boolean, p_from time, p_to time, p_zone text)
returns boolean
language sql stable set search_path = '' as $$
  select coalesce(p_on and case when p_from <= p_to then t.now >= p_from and t.now < p_to
                                else t.now >= p_from or t.now < p_to end, false)
  from (select (now() at time zone p_zone)::time as now) t;
$$;
revoke all on function public.in_quiet_hours(boolean, time, time, text) from public, anon, authenticated;

-- held: written down, its push still to come (at once, or after quiet hours).
alter table public.notification_log add column if not exists held boolean not null default false;
create index if not exists notification_log_held_idx on public.notification_log (user_id) where held;

-- The four below are for the Worker only. It passes the admins' addresses
-- because their watchlist is the default one, which is kept in D1.

-- The stocks to watch: on the lists of those who asked for alerts about them.
create or replace function public.alert_symbols(p_admins text[])
returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(x.symbol), '{}') from (
    select w.symbol
    from public.notification_prefs p
    join auth.users u on u.id = p.user_id
    join public.watchlist_items w on w.user_id = p.user_id and w.list = 'watchlist'
    where (p.setup_alerts or p.summary_alerts)
      and not coalesce(lower(u.email) = any (p_admins), false)
    group by w.symbol
    order by count(*) desc, w.symbol
    limit 300
  ) x;
$$;

-- Who gets an alert: 'regime' with the new band, 'setup' for p_symbols, or
-- 'summary'. symbols: those of p_symbols on their list; list_size: its length.
-- Without a device that takes pushes it is only listed on the site.
create or replace function public.alert_recipients(
  p_kind text, p_label text, p_symbols text[], p_default text[], p_admins text[]
) returns table (user_id uuid, symbols text[], list_size integer)
language sql stable security definer set search_path = '' as $$
  with who as (
    select u.id, coalesce(lower(u.email) = any (p_admins), false) as admin
    from auth.users u
    left join public.notification_prefs p on p.user_id = u.id
    where case p_kind
            when 'regime' then coalesce(p.regime_alerts, true)
              and p_label = any (coalesce(p.levels, array['Strong Buy','Buy','Cautious Buy','Risk','Strong Risk']))
            when 'setup' then coalesce(p.setup_alerts, false)
            when 'summary' then coalesce(p.summary_alerts, false)
            else false
          end
  ), listed as (
    select w.id, d.symbol from who w cross join unnest(p_default) as d(symbol) where w.admin
    union all
    select w.id, i.symbol from who w
    join public.watchlist_items i on i.user_id = w.id and i.list = 'watchlist' where not w.admin
  ), counted as (
    select w.id, count(l.symbol)::integer as size,
           coalesce(array_agg(l.symbol order by array_position(p_symbols, l.symbol))
                      filter (where l.symbol = any (p_symbols)), '{}') as hits
    from who w left join listed l on l.id = w.id
    group by w.id
  )
  select c.id, c.hits, c.size from counted c
  where p_kind <> 'setup' or c.hits <> '{}';
$$;

-- The alerts whose push may go out now, by user, for at most p_max pushes in
-- all (one per kind and device). They count as sent from here on, so that none
-- goes out twice; the rest waits for the next run. One that was read on the site
-- by then isn't pushed. Alerts older than 90 days are deleted.
create or replace function public.take_alerts(p_max integer)
returns table (user_id uuid, alerts jsonb, devices jsonb)
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.notification_log l where l.sent_at < now() - interval '90 days';
  return query
  with waiting as (
    select l.user_id, min(l.id) as first,
           least(p_max, count(distinct l.kind)
             * least(10, (select count(*) from public.push_subscriptions s where s.user_id = l.user_id))) as pushes
    from public.notification_log l
    left join public.notification_prefs p on p.user_id = l.user_id
    where l.held and not public.in_quiet_hours(p.quiet_hours, p.quiet_from, p.quiet_to, p.time_zone)
    group by l.user_id
  ), room as (
    select w.user_id, sum(w.pushes) over (order by w.first) as used from waiting w
  ), taken as (
    update public.notification_log l set held = false
    from room r
    where r.used <= p_max and l.user_id = r.user_id and l.held
    returning l.id, l.user_id, l.kind, l.title, l.body, l.url, l.read_at
  )
  select t.user_id,
         jsonb_agg(jsonb_build_object('id', t.id, 'kind', t.kind, 'title', t.title, 'body', t.body, 'url', t.url) order by t.id),
         coalesce((select jsonb_agg(jsonb_build_object('endpoint', d.endpoint, 'p256dh', d.p256dh, 'auth', d.auth))
                   from (select s.endpoint, s.p256dh, s.auth from public.push_subscriptions s
                         where s.user_id = t.user_id order by s.created_at desc limit 10) d), '[]'::jsonb)
  from taken t
  where t.read_at is null
    and exists (select 1 from public.push_subscriptions s where s.user_id = t.user_id)
  group by t.user_id;
end $$;

revoke all on function public.alert_symbols(text[]) from public, anon, authenticated;
revoke all on function public.alert_recipients(text, text, text[], text[], text[]) from public, anon, authenticated;
revoke all on function public.take_alerts(integer) from public, anon, authenticated;
grant execute on function public.alert_symbols(text[]) to service_role;
grant execute on function public.alert_recipients(text, text, text[], text[], text[]) to service_role;
grant execute on function public.take_alerts(integer) to service_role;


-- ── 9. Notifications on the site, thumbs up and down ─────────────────────────
-- Added 2026-12-25. Until this section is run the site lists the alerts, but
-- none can be marked as read, deleted or rated. take_alerts() above needs it.

-- read_at: when its user saw it on the site; those from before count as read.
-- data: what it was about, in numbers. A thumb up or down keeps a copy.
alter table public.notification_log add column if not exists read_at timestamptz default now();
alter table public.notification_log alter column read_at drop default;
alter table public.notification_log add column if not exists data jsonb;

drop policy if exists "log: mark own"   on public.notification_log;
drop policy if exists "log: delete own" on public.notification_log;
create policy "log: mark own"   on public.notification_log for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "log: delete own" on public.notification_log for delete to authenticated
  using ((select auth.uid()) = user_id);
revoke update on public.notification_log from authenticated;
grant update (read_at), delete on public.notification_log to authenticated;

-- What users think of the two algorithms, in a table for each, to improve them
-- with later: 1 is a thumb up, -1 a thumb down. Nothing reads these tables yet
-- but the page, which shows users their own. data is what the algorithm said
-- and its version ("model"); it stays when the alert is deleted. For example:
--   select label, count(*) filter (where vote = 1) as up, count(*) filter (where vote = -1) as down
--   from public.regime_ratings group by label;

-- The market regime: one per user, day (in New York) and band.
create table if not exists public.regime_ratings (
  user_id  uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  day      date        not null,
  label    text        not null check (char_length(label) between 1 and 40),
  vote     smallint    not null check (vote in (-1, 1)),
  data     jsonb       not null check (jsonb_typeof(data) = 'object' and octet_length(data::text) <= 2000),
  rated_at timestamptz not null default now(),
  primary key (user_id, day, label)
);

-- The stocks it picks: one per user, stock and rule. setup is what picked it: a
-- setup (EP, TIGHT_PB, PB21, IPO), a base (BASE) or a list of the market scan
-- (LEADERS, MOMENTUM). day: the one the setup formed on, as signal_date in the
-- signal log in D1, where the result of the trade is, or the one of the scan.
create table if not exists public.stock_ratings (
  user_id  uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  symbol   text        not null check (symbol ~ '^[A-Z0-9^][A-Z0-9.=^-]{0,14}$'),
  setup    text        not null check (setup ~ '^[A-Z0-9_]{2,12}$'),
  day      date        not null,
  vote     smallint    not null check (vote in (-1, 1)),
  data     jsonb       not null check (jsonb_typeof(data) = 'object' and octet_length(data::text) <= 2000),
  rated_at timestamptz not null default now(),
  primary key (user_id, symbol, setup, day)
);

alter table public.regime_ratings enable row level security;
alter table public.stock_ratings  enable row level security;
drop policy if exists "regime ratings: own" on public.regime_ratings;
drop policy if exists "stock ratings: own"  on public.stock_ratings;
create policy "regime ratings: own" on public.regime_ratings for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "stock ratings: own"  on public.stock_ratings  for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- Max 3000 per user in each (about 2 MB; the free plan has 500 MB). After the
-- insert, which a thumb given again isn't.
create or replace function public.enforce_ratings_cap()
returns trigger language plpgsql set search_path = '' as $$
declare
  given integer;
begin
  execute format('select count(*) from public.%I r where r.user_id = $1', tg_table_name) into given using new.user_id;
  if given > 3000 then
    raise exception 'rating limit reached (3000 per account)';
  end if;
  return null;
end $$;
drop trigger if exists regime_ratings_cap on public.regime_ratings;
drop trigger if exists stock_ratings_cap  on public.stock_ratings;
create trigger regime_ratings_cap after insert on public.regime_ratings
  for each row execute function public.enforce_ratings_cap();
create trigger stock_ratings_cap  after insert on public.stock_ratings
  for each row execute function public.enforce_ratings_cap();

grant select, insert, update, delete on public.regime_ratings, public.stock_ratings to authenticated;
grant all on public.regime_ratings, public.stock_ratings to service_role;
