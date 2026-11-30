-- =============================================================================
-- Rijāl al-Fajr Kashmir — Scalability Optimizations, 5-Day Notification Retention
-- & Security Hardening
-- Migration: 0010_scalability_optimizations.sql (Idempotent)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 0. Supporting Indexes for Retention Cleanup & Reference-Safe Media Checks
-- -----------------------------------------------------------------------------
create index if not exists idx_notifications_created_at
  on public.notifications(created_at);

create index if not exists idx_post_images_storage_path
  on public.post_images(storage_path);

create index if not exists idx_post_images_thumbnail_path
  on public.post_images(thumbnail_path);

alter table public.events
  add column if not exists reminder_days_before integer[] not null default '{5,1}'::integer[],
  add column if not exists reminder_sent_days integer[] not null default '{}'::integer[],
  add column if not exists last_reminder_sent_at timestamptz;

create index if not exists idx_events_published_reminders
  on public.events(starts_at)
  where status = 'published';

create or replace function public.is_active_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid())
      and status = 'active'
      and role in ('chapter_coordinator', 'moderator', 'super_admin')
  );
$$;

revoke all on function public.is_active_staff() from public;
grant execute on function public.is_active_staff() to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 1. Broadcast Notifications (1 row per announcement/event/resource vs N rows)
-- -----------------------------------------------------------------------------
create table if not exists public.broadcast_notifications (
  id uuid primary key default gen_random_uuid(),
  chapter_id uuid references public.chapters(id) on delete cascade,
  type public.notification_type not null,
  title text not null,
  body text not null,
  link_url text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_broadcast_notifications_created
  on public.broadcast_notifications(created_at desc);

create index if not exists idx_broadcast_notifications_chapter_created
  on public.broadcast_notifications(chapter_id, created_at desc);

create table if not exists public.broadcast_notification_reads (
  broadcast_id uuid not null references public.broadcast_notifications(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  read_at timestamptz not null default timezone('utc', now()),
  primary key (broadcast_id, profile_id)
);

create index if not exists idx_broadcast_reads_profile
  on public.broadcast_notification_reads(profile_id, broadcast_id);

create index if not exists idx_broadcast_reads_read_at
  on public.broadcast_notification_reads(read_at);

alter table public.broadcast_notifications enable row level security;
alter table public.broadcast_notification_reads enable row level security;

grant select, insert on public.broadcast_notifications to authenticated;
grant select, insert, delete on public.broadcast_notification_reads to authenticated;
grant all privileges on public.broadcast_notifications, public.broadcast_notification_reads to service_role;

drop policy if exists "Active members can view eligible broadcast notifications" on public.broadcast_notifications;
create policy "Active members can view eligible broadcast notifications"
  on public.broadcast_notifications for select
  to authenticated
  using (
    public.is_active_member()
    and broadcast_notifications.created_at >= timezone('utc', now()) - interval '5 days'
    and (created_by is null or created_by <> (select auth.uid()))
    and exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid())
        and broadcast_notifications.created_at >= p.created_at
    )
    and (
      chapter_id is null
      or exists (
        select 1 from public.chapter_members cm
        where cm.chapter_id = broadcast_notifications.chapter_id
          and cm.profile_id = (select auth.uid())
      )
    )
  );

drop policy if exists "Coordinators and admins can create broadcast notifications" on public.broadcast_notifications;
create policy "Coordinators and admins can create broadcast notifications"
  on public.broadcast_notifications for insert
  to authenticated
  with check (
    (created_by is null or created_by = (select auth.uid()))
    and (
      public.is_moderator_or_admin()
      or (chapter_id is not null and public.is_chapter_coordinator(chapter_id))
    )
  );

drop policy if exists "Users can view their own broadcast read receipts" on public.broadcast_notification_reads;
create policy "Users can view their own broadcast read receipts"
  on public.broadcast_notification_reads for select
  to authenticated
  using (profile_id = (select auth.uid()));

drop policy if exists "Users can record their own broadcast read receipts" on public.broadcast_notification_reads;
create policy "Users can record their own broadcast read receipts"
  on public.broadcast_notification_reads for insert
  to authenticated
  with check (profile_id = (select auth.uid()) and public.is_active_member());

-- -----------------------------------------------------------------------------
-- 2. O(1) Scalar RPC for Total Media Storage Bytes (Staff / Service-Role Only)
-- -----------------------------------------------------------------------------
create or replace function public.get_total_media_storage_bytes()
returns bigint
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role'
     and current_user not in ('postgres', 'supabase_admin')
     and not public.is_active_staff() then
    raise exception 'Unauthorized: staff or service_role access required.' using errcode = '42501';
  end if;

  return (select coalesce(sum(file_size_bytes), 0)::bigint from public.post_images);
end;
$$;

revoke all on function public.get_total_media_storage_bytes() from public;
grant execute on function public.get_total_media_storage_bytes() to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 3. SQL Aggregation RPC for Post Reaction & Comment Counts
-- -----------------------------------------------------------------------------
create or replace function public.get_post_engagement_counts(p_post_ids uuid[])
returns table (
  post_id uuid,
  reaction_count bigint,
  comment_count bigint,
  viewer_has_reacted boolean
)
language sql
stable
security definer
set search_path = public
as $$
  with bounded_ids as (
    select unnest(coalesce(p_post_ids[1:100], '{}'::uuid[])) as id
  ),
  target_posts as (
    select p.id
    from public.posts p
    join bounded_ids bi on bi.id = p.id
    where p.status = 'approved'
  ),
  reaction_agg as (
    select
      r.post_id,
      count(*)::bigint as reaction_count,
      coalesce(bool_or(r.profile_id = (select auth.uid())), false) as viewer_has_reacted
    from public.reactions r
    join target_posts tp on tp.id = r.post_id
    group by r.post_id
  ),
  comment_agg as (
    select
      c.post_id,
      count(*)::bigint as comment_count
    from public.comments c
    join target_posts tp on tp.id = c.post_id
    where c.status = 'approved'
    group by c.post_id
  )
  select
    tp.id as post_id,
    coalesce(ra.reaction_count, 0)::bigint as reaction_count,
    coalesce(ca.comment_count, 0)::bigint as comment_count,
    coalesce(ra.viewer_has_reacted, false) as viewer_has_reacted
  from target_posts tp
  left join reaction_agg ra on ra.post_id = tp.id
  left join comment_agg ca on ca.post_id = tp.id;
$$;

revoke all on function public.get_post_engagement_counts(uuid[]) from public;
grant execute on function public.get_post_engagement_counts(uuid[]) to anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 4. Combined 5-Day Unread Notification Count & Mark-All-Read RPCs
-- -----------------------------------------------------------------------------
create or replace function public.get_user_unread_notification_count()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select (
    (
      select count(*)::integer
      from public.notifications n
      where n.recipient_id = (select auth.uid())
        and n.is_read = false
        and n.created_at >= timezone('utc', now()) - interval '5 days'
    )
    +
    (
      select count(*)::integer
      from public.broadcast_notifications bn
      join public.profiles p on p.id = (select auth.uid())
      where p.status = 'active'
        and bn.created_at >= p.created_at
        and bn.created_at >= timezone('utc', now()) - interval '5 days'
        and (bn.created_by is null or bn.created_by <> p.id)
        and (
          bn.chapter_id is null
          or exists (
            select 1 from public.chapter_members cm
            where cm.chapter_id = bn.chapter_id
              and cm.profile_id = p.id
          )
        )
        and not exists (
          select 1 from public.broadcast_notification_reads bnr
          where bnr.broadcast_id = bn.id
            and bnr.profile_id = p.id
        )
    )
  )::integer;
$$;

revoke all on function public.get_user_unread_notification_count() from public;
grant execute on function public.get_user_unread_notification_count() to authenticated;

create or replace function public.mark_all_notifications_read()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    return;
  end if;

  update public.notifications
  set is_read = true
  where recipient_id = v_uid
    and is_read = false
    and created_at >= timezone('utc', now()) - interval '5 days';

  insert into public.broadcast_notification_reads (broadcast_id, profile_id)
  select bn.id, v_uid
  from public.broadcast_notifications bn
  join public.profiles p on p.id = v_uid
  where p.status = 'active'
    and bn.created_at >= p.created_at
    and bn.created_at >= timezone('utc', now()) - interval '5 days'
    and (bn.created_by is null or bn.created_by <> v_uid)
    and (
      bn.chapter_id is null
      or exists (
        select 1 from public.chapter_members cm
        where cm.chapter_id = bn.chapter_id
          and cm.profile_id = v_uid
      )
    )
  on conflict (broadcast_id, profile_id) do nothing;
end;
$$;

revoke all on function public.mark_all_notifications_read() from public;
grant execute on function public.mark_all_notifications_read() to authenticated;

-- -----------------------------------------------------------------------------
-- 5. Strict 5-Day Notification Retention Cleanup (Read + Unread, Batched)
-- Permanently deletes notifications, broadcast_notifications, and associated
-- broadcast_notification_reads older than p_keep_days (default: 5 days) in
-- bounded batches without touching posts, events, resources, or profiles.
-- -----------------------------------------------------------------------------
drop function if exists public.prune_old_read_notifications(integer);
create or replace function public.prune_old_read_notifications(p_keep_days integer default 5)
returns table (
  notifications_deleted integer,
  broadcasts_deleted integer,
  reads_deleted integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cutoff timestamptz := timezone('utc', now()) - make_interval(days => greatest(1, coalesce(p_keep_days, 5)));
  v_batch integer;
  v_notif_total integer := 0;
  v_broadcast_total integer := 0;
  v_reads_total integer := 0;
begin
  -- 1. Delete expired individual notifications (both read and unread) in batches of 5000
  loop
    delete from public.notifications
    where ctid in (
      select ctid
      from public.notifications
      where created_at < v_cutoff
      limit 5000
    );
    get diagnostics v_batch = row_count;
    v_notif_total := v_notif_total + v_batch;
    exit when v_batch < 5000;
  end loop;

  -- 2. Delete associated broadcast read receipts first in batches (and any stale >5d read receipts)
  loop
    delete from public.broadcast_notification_reads
    where ctid in (
      select bnr.ctid
      from public.broadcast_notification_reads bnr
      left join public.broadcast_notifications bn on bn.id = bnr.broadcast_id
      where bn.id is null
         or bn.created_at < v_cutoff
         or bnr.read_at < v_cutoff
      limit 5000
    );
    get diagnostics v_batch = row_count;
    v_reads_total := v_reads_total + v_batch;
    exit when v_batch < 5000;
  end loop;

  -- 3. Delete expired broadcast notifications (cascades any concurrent read receipts)
  loop
    delete from public.broadcast_notifications
    where ctid in (
      select ctid
      from public.broadcast_notifications
      where created_at < v_cutoff
      limit 5000
    );
    get diagnostics v_batch = row_count;
    v_broadcast_total := v_broadcast_total + v_batch;
    exit when v_batch < 5000;
  end loop;

  return query select v_notif_total, v_broadcast_total, v_reads_total;
end;
$$;

revoke all on function public.prune_old_read_notifications(integer) from public;
grant execute on function public.prune_old_read_notifications(integer) to service_role;

-- -----------------------------------------------------------------------------
-- 5b. Automated Pre-Event Reminder Dispatcher (Runs daily at 02:00 UTC / 07:30 IST)
-- Sends 1 broadcast notification row per due offset (in Asia/Kolkata date)
-- and records the offset in events.reminder_sent_days for strict idempotency.
-- -----------------------------------------------------------------------------
create or replace function public.dispatch_due_event_reminders()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ev record;
  v_days_until integer;
  v_label text;
  v_when text;
  v_chap_label text;
  v_sent_count integer := 0;
  v_today_ist date := timezone('Asia/Kolkata', timezone('utc', now()))::date;
begin
  for v_ev in
    select
      e.id,
      e.slug,
      e.title,
      e.starts_at,
      e.location_summary,
      e.chapter_id,
      e.created_by,
      e.reminder_days_before,
      e.reminder_sent_days,
      c.name as chapter_name
    from public.events e
    left join public.chapters c on c.id = e.chapter_id
    where e.status = 'published'
      and e.starts_at > timezone('utc', now())
      and e.starts_at <= timezone('utc', now()) + interval '31 days'
      and e.created_at < timezone('utc', now()) - interval '6 hours'
      and cardinality(e.reminder_days_before) > 0
  loop
    v_days_until := timezone('Asia/Kolkata', v_ev.starts_at)::date - v_today_ist;
    if v_days_until < 0 then
      continue;
    end if;

    if v_days_until = any(v_ev.reminder_days_before)
       and not (v_days_until = any(v_ev.reminder_sent_days)) then
      v_label := case
        when v_days_until = 0 then 'Today'
        when v_days_until = 1 then 'Tomorrow'
        else format('In %s days', v_days_until)
      end;
      v_when := to_char(timezone('Asia/Kolkata', v_ev.starts_at), 'DD Mon, FMHH12:MI AM');
      v_chap_label := case
        when v_ev.chapter_name is not null then ' · ' || v_ev.chapter_name
        else ''
      end;

      insert into public.broadcast_notifications (
        chapter_id,
        type,
        title,
        body,
        link_url,
        created_by
      ) values (
        null,
        'event_update',
        format('Reminder (%s): %s', v_label, v_ev.title),
        format('%s IST · %s%s', v_when, v_ev.location_summary, v_chap_label),
        '/events/' || v_ev.slug,
        null
      );

      update public.events
      set reminder_sent_days = array_append(reminder_sent_days, v_days_until),
          last_reminder_sent_at = timezone('utc', now())
      where id = v_ev.id;

      v_sent_count := v_sent_count + 1;
    end if;
  end loop;

  return v_sent_count;
end;
$$;

revoke all on function public.dispatch_due_event_reminders() from public;
grant execute on function public.dispatch_due_event_reminders() to service_role;

-- Register daily pg_cron job at 02:00 UTC (07:30 AM IST) if pg_cron is enabled
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid)
    from cron.job
    where jobname = 'rijal_cleanup_expired_notifications_daily';

    perform cron.schedule(
      'rijal_cleanup_expired_notifications_daily',
      '0 2 * * *',
      'select * from public.prune_old_read_notifications(5); select public.dispatch_due_event_reminders();'
    );
  end if;
exception when others then
  raise notice 'pg_cron schedule skipped (%). Enable pg_cron in Supabase Dashboard or use Vercel Cron.', sqlerrm;
end $$;

-- -----------------------------------------------------------------------------
-- 6. Single-Round-Trip Admin Overview Metrics RPC (Staff-Gated + Caller RLS)
-- -----------------------------------------------------------------------------
create or replace function public.get_admin_overview_stats()
returns table (
  total_members bigint,
  active_chapters bigint,
  total_chapters bigint,
  pending_posts bigint,
  upcoming_events bigint,
  pending_join_requests bigint,
  open_reports bigint,
  storage_bytes_used bigint
)
language plpgsql
stable
security invoker
set search_path = public
as $$
begin
  if not public.is_active_staff() then
    raise exception 'Unauthorized: staff access required.' using errcode = '42501';
  end if;

  return query
  select
    (select count(*)::bigint from public.profiles),
    (select count(*)::bigint from public.chapters where status = 'active'),
    (select count(*)::bigint from public.chapters),
    (select count(*)::bigint from public.posts where status = 'pending'),
    (
      select count(*)::bigint
      from public.events
      where status = 'published'
        and starts_at >= timezone('utc', now())
    ),
    (select count(*)::bigint from public.join_requests where status = 'pending'),
    (select count(*)::bigint from public.reports where status in ('open', 'under_review')),
    public.get_total_media_storage_bytes();
end;
$$;

revoke all on function public.get_admin_overview_stats() from public;
grant execute on function public.get_admin_overview_stats() to authenticated;

-- -----------------------------------------------------------------------------
-- 7. PostgreSQL-Paginated Public Gallery RPC (Replaces 60-post JS slicing)
-- -----------------------------------------------------------------------------
create or replace function public.get_public_gallery_page(
  p_chapter_slug text default null,
  p_category text default null,
  p_since timestamptz default null,
  p_limit integer default 12,
  p_offset integer default 0
)
returns table (
  image_id uuid,
  post_id uuid,
  storage_path text,
  thumbnail_path text,
  width integer,
  height integer,
  published_at timestamptz,
  caption text,
  activity_category public.post_category,
  chapter_id uuid,
  chapter_slug text,
  chapter_name text,
  chapter_district text,
  author_name text,
  total_count bigint
)
language sql
stable
security definer
set search_path = public
as $$
  with filtered as (
    select
      pi.id as image_id,
      p.id as post_id,
      pi.storage_path,
      pi.thumbnail_path,
      pi.width,
      pi.height,
      coalesce(p.published_at, p.created_at) as published_at,
      p.content as caption,
      p.activity_category,
      c.id as chapter_id,
      c.slug as chapter_slug,
      c.name as chapter_name,
      c.district as chapter_district,
      coalesce(pp.safe_display_name, 'Community Member') as author_name,
      pi.display_order
    from public.post_images pi
    join public.posts p on p.id = pi.post_id
    join public.chapters c on c.id = p.chapter_id
    left join public.public_profiles pp on pp.id = p.author_id
    where p.status = 'approved'
      and c.status = 'active'
      and pi.storage_bucket = 'community-media-public'
      and (nullif(p_chapter_slug, '') is null or c.slug = p_chapter_slug)
      and (nullif(p_category, '') is null or p.activity_category::text = p_category)
      and (p_since is null or p.published_at >= p_since)
  )
  select
    f.image_id,
    f.post_id,
    f.storage_path,
    f.thumbnail_path,
    f.width,
    f.height,
    f.published_at,
    f.caption,
    f.activity_category,
    f.chapter_id,
    f.chapter_slug,
    f.chapter_name,
    f.chapter_district,
    f.author_name,
    count(*) over()::bigint as total_count
  from filtered f
  order by f.published_at desc, f.display_order asc
  limit greatest(1, least(coalesce(p_limit, 12), 48))
  offset greatest(0, coalesce(p_offset, 0));
$$;

revoke all on function public.get_public_gallery_page(text, text, timestamptz, integer, integer) from public;
grant execute on function public.get_public_gallery_page(text, text, timestamptz, integer, integer) to anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 8. Fix Trigger Conflict Between sync_profile_storage_bytes and Profile Guard
-- Allows the internal post_images trigger to update profiles.storage_bytes_used
-- when called under an authenticated user session while keeping direct user
-- edits to storage_bytes_used, role, and status strictly blocked.
-- -----------------------------------------------------------------------------
create or replace function public.sync_profile_storage_bytes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform set_config('app.internal_storage_sync', 'on', true);

  if tg_op = 'INSERT' then
    update public.profiles
    set storage_bytes_used = storage_bytes_used + new.file_size_bytes
    where id = new.uploader_id;
    perform set_config('app.internal_storage_sync', 'off', true);
    return new;
  elsif tg_op = 'DELETE' then
    update public.profiles
    set storage_bytes_used = greatest(0, storage_bytes_used - old.file_size_bytes)
    where id = old.uploader_id;
    perform set_config('app.internal_storage_sync', 'off', true);
    return old;
  end if;

  perform set_config('app.internal_storage_sync', 'off', true);
  return null;
end;
$$;

create or replace function public.guard_profile_privileged_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  caller_role public.user_role;
  is_internal_storage_sync boolean :=
    pg_trigger_depth() >= 2
    and current_setting('app.internal_storage_sync', true) = 'on';
begin
  if auth.uid() is null then
    return new;
  end if;

  select role into caller_role from public.profiles where id = auth.uid();

  if caller_role is distinct from 'super_admin' then
    if new.role is distinct from old.role then
      raise exception 'Only a Super Admin may modify account roles.';
    end if;
    if new.status is distinct from old.status then
      raise exception 'Only a Super Admin may modify account status.';
    end if;
    if new.storage_bytes_used is distinct from old.storage_bytes_used
       and not is_internal_storage_sync then
      raise exception 'Storage usage is managed by the system.';
    end if;
  end if;

  return new;
end;
$$;

-- =============================================================================
-- Safe Rollback Reference (Manual only — DO NOT execute automatically)
-- =============================================================================
-- WARNING: Dropping broadcast_notifications & broadcast_notification_reads
-- permanently deletes any broadcast announcements/events/resources notifications
-- and read receipts created AFTER migration 0010 was applied.
--
-- If you want to preserve active (<5-day) broadcasts before rolling back:
--   1) Export/backfill into public.notifications (for targeted chapters/members), OR
--      take a snapshot: create table public._backup_broadcasts as select * from public.broadcast_notifications;
--   2) Unschedule pg_cron job first:
--      select cron.unschedule(jobid) from cron.job where jobname = 'rijal_cleanup_expired_notifications_daily';
--   3) Drop functions before tables (dependency order):
--      drop function if exists public.get_public_gallery_page(text, text, timestamptz, integer, integer);
--      drop function if exists public.get_admin_overview_stats();
--      drop function if exists public.dispatch_due_event_reminders();
--      drop function if exists public.prune_old_read_notifications(integer);
--      drop function if exists public.mark_all_notifications_read();
--      drop function if exists public.get_user_unread_notification_count();
--      drop function if exists public.get_post_engagement_counts(uuid[]);
--      drop function if exists public.get_total_media_storage_bytes();
--      drop table if exists public.broadcast_notification_reads;
--      drop table if exists public.broadcast_notifications;
--      drop function if exists public.is_active_staff();
--      drop index if exists public.idx_events_published_reminders;
--      alter table public.events drop column if exists last_reminder_sent_at, drop column if exists reminder_sent_days, drop column if exists reminder_days_before;
--      drop index if exists public.idx_notifications_created_at;
--      drop index if exists public.idx_post_images_storage_path;
--      drop index if exists public.idx_post_images_thumbnail_path;
