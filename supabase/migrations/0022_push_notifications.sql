-- =============================================================================
-- Migration 0022: Android Push Notifications Infrastructure (Expo + FCM)
-- =============================================================================
-- Creates:
--   1. Extension to `public.notification_type` enum ('post_reaction')
--   2. `public.push_tokens` table (per-device Expo push token registry + strict RLS)
--   3. `public.push_delivery_outbox` durable outbox queue (service_role only)
--   4. `AFTER INSERT` triggers on `public.notifications` and
--      `public.broadcast_notifications` so EVERY in-app notification created
--      anywhere (RPC, SQL trigger, Next.js action, or API route) queues push
--      delivery automatically with zero type exclusions
--   5. `AFTER INSERT` trigger on `public.reactions` so community post likes and
--      appreciation reactions generate both in-app notifications and push alerts
--   6. Atomic claim/pruning RPCs and advisory locking for scheduled reminders
-- =============================================================================

-- 1. Notification enum extension for post reactions
alter type public.notification_type add value if not exists 'post_reaction';

-- Ensure reference_key exists (idempotent safety in case 0019 was skipped)
alter table public.notifications
  add column if not exists reference_key text;

create unique index if not exists idx_notifications_recipient_ref_unique
  on public.notifications (recipient_id, reference_key)
  where reference_key is not null;

-- -----------------------------------------------------------------------------
-- 2. Device Push Token Registry
-- -----------------------------------------------------------------------------
create table if not exists public.push_tokens (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  expo_push_token text not null unique
    check (expo_push_token ~ '^(Exponent|Expo)PushToken\[.+\]$'),
  platform text not null default 'android'
    check (platform in ('android', 'ios', 'web')),
  device_id text,
  app_version text,
  is_active boolean not null default true,
  failure_count integer not null default 0,
  last_error text,
  last_seen_at timestamptz not null default timezone('utc', now()),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_push_tokens_profile_active
  on public.push_tokens (profile_id, is_active)
  where is_active = true;

create index if not exists idx_push_tokens_last_seen
  on public.push_tokens (last_seen_at);

drop trigger if exists trg_push_tokens_updated_at on public.push_tokens;
create trigger trg_push_tokens_updated_at
  before update on public.push_tokens
  for each row execute function public.set_updated_at();

alter table public.push_tokens enable row level security;

drop policy if exists "push_tokens_select_own" on public.push_tokens;
create policy "push_tokens_select_own"
  on public.push_tokens
  for select
  to authenticated
  using (profile_id = (select auth.uid()));

drop policy if exists "push_tokens_insert_own" on public.push_tokens;
create policy "push_tokens_insert_own"
  on public.push_tokens
  for insert
  to authenticated
  with check (profile_id = (select auth.uid()));

drop policy if exists "push_tokens_update_own" on public.push_tokens;
create policy "push_tokens_update_own"
  on public.push_tokens
  for update
  to authenticated
  using (profile_id = (select auth.uid()))
  with check (profile_id = (select auth.uid()));

drop policy if exists "push_tokens_delete_own" on public.push_tokens;
create policy "push_tokens_delete_own"
  on public.push_tokens
  for delete
  to authenticated
  using (profile_id = (select auth.uid()));

-- -----------------------------------------------------------------------------
-- 3. Durable Push Delivery Outbox (server-only via service_role)
-- -----------------------------------------------------------------------------
create table if not exists public.push_delivery_outbox (
  id uuid primary key default gen_random_uuid(),
  source_table text not null
    check (source_table in ('notifications', 'broadcast_notifications')),
  source_id uuid not null,
  recipient_id uuid references public.profiles(id) on delete cascade,
  chapter_id uuid references public.chapters(id) on delete cascade,
  excluded_actor_id uuid,
  notification_type text not null,
  title text not null,
  body text not null,
  link_url text,
  channel_id text not null default 'default',
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'sent', 'partial', 'skipped', 'failed')),
  attempts integer not null default 0,
  targeted_tokens integer not null default 0,
  sent_count integer not null default 0,
  failed_count integer not null default 0,
  expo_ticket_ids jsonb not null default '[]'::jsonb,
  receipts_checked_at timestamptz,
  last_error text,
  next_attempt_at timestamptz not null default timezone('utc', now()),
  processed_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint uq_push_delivery_outbox_source unique (source_table, source_id)
);

create index if not exists idx_push_outbox_due
  on public.push_delivery_outbox (status, next_attempt_at, created_at)
  where status in ('pending', 'processing', 'failed');

create index if not exists idx_push_outbox_receipts_pending
  on public.push_delivery_outbox (processed_at)
  where receipts_checked_at is null and jsonb_array_length(expo_ticket_ids) > 0;

drop trigger if exists trg_push_delivery_outbox_updated_at on public.push_delivery_outbox;
create trigger trg_push_delivery_outbox_updated_at
  before update on public.push_delivery_outbox
  for each row execute function public.set_updated_at();

-- Strict lock-down: clients cannot read, insert, update, or delete outbox rows
alter table public.push_delivery_outbox enable row level security;

-- -----------------------------------------------------------------------------
-- 4. Helper Functions & Outbox Triggers
-- -----------------------------------------------------------------------------
create or replace function public.resolve_push_channel(p_type text)
returns text
language sql
immutable
as $$
  select case p_type
    when 'post_approved' then 'moderation'
    when 'post_rejected' then 'moderation'
    when 'event_update' then 'events'
    when 'chapter_announcement' then 'announcements'
    when 'contact_message' then 'announcements'
    when 'new_comment' then 'community'
    when 'post_reaction' then 'community'
    else 'default'
  end;
$$;

create or replace function public.sanitize_push_body(p_type text, p_body text)
returns text
language sql
immutable
as $$
  select left(
    case
      when p_type = 'contact_message' then
        trim(regexp_replace(coalesce(p_body, ''), '\s*\([^)]*@[^)]*\)', '', 'g'))
      else
        coalesce(p_body, '')
    end,
    240
  );
$$;

create or replace function public.enqueue_push_from_notification()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_type text := new.type::text;
  v_channel text := public.resolve_push_channel(new.type::text);
  v_body text := public.sanitize_push_body(new.type::text, new.body);
begin
  insert into public.push_delivery_outbox (
    source_table,
    source_id,
    recipient_id,
    chapter_id,
    excluded_actor_id,
    notification_type,
    title,
    body,
    link_url,
    channel_id,
    payload
  ) values (
    'notifications',
    new.id,
    new.recipient_id,
    null,
    null,
    v_type,
    left(coalesce(new.title, 'Rijal al-Fajr Kashmir'), 140),
    v_body,
    new.link_url,
    v_channel,
    jsonb_build_object(
      'notificationId', new.id,
      'sourceTable', 'notifications',
      'type', v_type,
      'linkUrl', new.link_url,
      'channelId', v_channel
    )
  )
  on conflict (source_table, source_id) do nothing;

  return new;
end;
$$;

drop trigger if exists trg_notifications_enqueue_push on public.notifications;
create trigger trg_notifications_enqueue_push
  after insert on public.notifications
  for each row execute function public.enqueue_push_from_notification();

create or replace function public.enqueue_push_from_broadcast()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_type text := new.type::text;
  v_channel text := public.resolve_push_channel(new.type::text);
  v_body text := public.sanitize_push_body(new.type::text, new.body);
begin
  insert into public.push_delivery_outbox (
    source_table,
    source_id,
    recipient_id,
    chapter_id,
    excluded_actor_id,
    notification_type,
    title,
    body,
    link_url,
    channel_id,
    payload
  ) values (
    'broadcast_notifications',
    new.id,
    null,
    new.chapter_id,
    new.created_by,
    v_type,
    left(coalesce(new.title, 'Rijal al-Fajr Kashmir'), 140),
    v_body,
    new.link_url,
    v_channel,
    jsonb_build_object(
      'notificationId', new.id,
      'sourceTable', 'broadcast_notifications',
      'type', v_type,
      'linkUrl', new.link_url,
      'channelId', v_channel
    )
  )
  on conflict (source_table, source_id) do nothing;

  return new;
end;
$$;

drop trigger if exists trg_broadcast_notifications_enqueue_push on public.broadcast_notifications;
create trigger trg_broadcast_notifications_enqueue_push
  after insert on public.broadcast_notifications
  for each row execute function public.enqueue_push_from_broadcast();

-- -----------------------------------------------------------------------------
-- 5. Community Post Reactions -> In-App Notification + Outbox Push
-- -----------------------------------------------------------------------------
create or replace function public.notify_post_author_on_reaction()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_author_id uuid;
  v_post_status public.moderation_status;
  v_actor_name text;
  v_reaction text;
  v_verb text;
begin
  select p.author_id, p.status
    into v_author_id, v_post_status
  from public.posts p
  where p.id = new.post_id;

  if v_author_id is null
     or v_author_id = new.profile_id
     or v_post_status <> 'approved' then
    return new;
  end if;

  select coalesce(nullif(trim(pr.display_name), ''), 'A community member')
    into v_actor_name
  from public.profiles pr
  where pr.id = new.profile_id;

  v_reaction := coalesce(to_jsonb(new) ->> 'reaction_type', 'heart');
  v_verb := case v_reaction
    when 'dua' then 'offered a dua for'
    when 'mashaallah' then 'appreciated (MashaAllah)'
    when 'subhanallah' then 'appreciated (SubhanAllah)'
    when 'ameen' then 'said Ameen to'
    else 'liked'
  end;

  insert into public.notifications (
    recipient_id,
    type,
    title,
    body,
    link_url,
    reference_key
  ) values (
    v_author_id,
    'post_reaction'::public.notification_type,
    'New appreciation on your reflection',
    format('%s %s your community post.', coalesce(v_actor_name, 'A community member'), v_verb),
    '/community/post/' || new.post_id::text,
    format('reaction:%s:%s', new.post_id::text, new.profile_id::text)
  )
  on conflict (recipient_id, reference_key) where reference_key is not null do nothing;

  return new;
end;
$$;

drop trigger if exists trg_reactions_notify_author on public.reactions;
create trigger trg_reactions_notify_author
  after insert on public.reactions
  for each row execute function public.notify_post_author_on_reaction();

-- -----------------------------------------------------------------------------
-- 6. Atomic Outbox Claim & Maintenance RPCs (service_role only)
-- -----------------------------------------------------------------------------
create or replace function public.claim_pending_push_outbox(
  p_batch_size integer default 25
)
returns setof public.push_delivery_outbox
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  with due as (
    select o.id
    from public.push_delivery_outbox o
    where (
      (o.status in ('pending', 'failed') and o.next_attempt_at <= timezone('utc', now()))
      or (o.status = 'processing' and o.updated_at < timezone('utc', now()) - interval '2 minutes')
    )
      and o.attempts < 5
    order by o.created_at asc
    limit greatest(1, least(coalesce(p_batch_size, 25), 100))
    for update skip locked
  )
  update public.push_delivery_outbox o
  set status = 'processing',
      attempts = o.attempts + 1,
      updated_at = timezone('utc', now())
  from due
  where o.id = due.id
  returning o.*;
end;
$$;

revoke all on function public.claim_pending_push_outbox(integer) from public;
grant execute on function public.claim_pending_push_outbox(integer) to service_role;

create or replace function public.prune_push_delivery_outbox(
  p_keep_days integer default 14
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted integer := 0;
  v_cutoff timestamptz := timezone('utc', now()) - make_interval(days => greatest(1, coalesce(p_keep_days, 14)));
begin
  delete from public.push_delivery_outbox
  where status in ('sent', 'partial', 'skipped', 'failed')
    and created_at < v_cutoff;

  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function public.prune_push_delivery_outbox(integer) from public;
grant execute on function public.prune_push_delivery_outbox(integer) to service_role;

-- -----------------------------------------------------------------------------
-- 7. Harden Scheduled Event Reminder Dispatcher with Advisory Transaction Lock
-- Prevents duplicate broadcast rows if Vercel Cron and pg_cron overlap.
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
  if not pg_try_advisory_xact_lock(92014402) then
    return 0;
  end if;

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
