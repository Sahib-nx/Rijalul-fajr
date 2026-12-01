-- =============================================================================
-- Rijāl al-Fajr Kashmir — Contact Messages, Email Audit & Reply System
-- Migration: 0019_contact_system.sql (Additive & Idempotent)
-- =============================================================================
-- Run sequentially after migrations 0001..0018.
-- Adds:
--   1. `contact_message` value to `public.notification_type`
--   2. Deduplication key on `public.notifications` (`reference_key`)
--   3. Read/reply/email-audit/dedup columns & indexes on `public.contact_messages`
--   4. `public.contact_message_replies` table + strict RLS + indexes
--   5. `public.contact_rate_limits` table + `public.consume_contact_rate_limit`
--   6. Explicit `service_role` grants and strict RLS for active mods/super admins
-- =============================================================================

-- 1. Notification type enum extension (must be outside explicit tx blocks)
alter type public.notification_type add value if not exists 'contact_message';

-- 2. Deduplication column & unique partial index on `public.notifications`
alter table public.notifications
  add column if not exists reference_key text;

create unique index if not exists idx_notifications_recipient_ref_unique
  on public.notifications (recipient_id, reference_key)
  where reference_key is not null;

-- 3. Extend `public.contact_messages` with read, reply, audit & dedup columns
alter table public.contact_messages
  add column if not exists is_read boolean not null default false,
  add column if not exists read_at timestamptz,
  add column if not exists read_by uuid references public.profiles(id) on delete set null,
  add column if not exists reply_status text not null default 'pending',
  add column if not exists replied_at timestamptz,
  add column if not exists replied_by uuid references public.profiles(id) on delete set null,
  add column if not exists reply_count integer not null default 0,
  add column if not exists admin_email_status text not null default 'pending',
  add column if not exists admin_email_sent_at timestamptz,
  add column if not exists admin_email_error text,
  add column if not exists admin_email_provider_id text,
  add column if not exists submission_fingerprint text,
  add column if not exists submit_idempotency_key text,
  add column if not exists updated_at timestamptz not null default timezone('utc', now());

alter table public.contact_messages
  drop constraint if exists contact_messages_reply_status_check;
alter table public.contact_messages
  add constraint contact_messages_reply_status_check
  check (reply_status in ('pending', 'replied', 'reply_failed'));

alter table public.contact_messages
  drop constraint if exists contact_messages_reply_count_check;
alter table public.contact_messages
  add constraint contact_messages_reply_count_check
  check (reply_count >= 0);

alter table public.contact_messages
  drop constraint if exists contact_messages_admin_email_status_check;
alter table public.contact_messages
  add constraint contact_messages_admin_email_status_check
  check (admin_email_status in ('pending', 'sent', 'failed'));

alter table public.contact_messages
  drop constraint if exists contact_messages_email_length_check;
alter table public.contact_messages
  add constraint contact_messages_email_length_check
  check (char_length(trim(email)) between 5 and 254);

drop trigger if exists trg_contact_messages_updated_at on public.contact_messages;
create trigger trg_contact_messages_updated_at
  before update on public.contact_messages
  for each row execute function public.set_updated_at();

create index if not exists idx_contact_messages_created_at
  on public.contact_messages (created_at desc);

create index if not exists idx_contact_messages_is_read_created_at
  on public.contact_messages (is_read, created_at desc);

create index if not exists idx_contact_messages_reply_status_created_at
  on public.contact_messages (reply_status, created_at desc);

create unique index if not exists idx_contact_messages_idempotency
  on public.contact_messages (submit_idempotency_key)
  where submit_idempotency_key is not null;

create index if not exists idx_contact_messages_fingerprint_created_at
  on public.contact_messages (submission_fingerprint, created_at desc)
  where submission_fingerprint is not null;

-- 4. Contact Message Replies Audit & History Table
create table if not exists public.contact_message_replies (
  id uuid primary key default gen_random_uuid(),
  contact_message_id uuid not null references public.contact_messages(id) on delete cascade,
  admin_id uuid not null references public.profiles(id) on delete restrict,
  sender_email text not null check (char_length(trim(sender_email)) between 5 and 320),
  recipient_email text not null check (char_length(trim(recipient_email)) between 5 and 254),
  subject text not null check (char_length(trim(subject)) between 2 and 200),
  body text not null check (char_length(trim(body)) between 2 and 5000),
  delivery_status text not null check (delivery_status in ('sent', 'failed')),
  provider_message_id text,
  error_message text,
  sent_at timestamptz,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_contact_message_replies_message_created
  on public.contact_message_replies (contact_message_id, created_at desc);

-- 5. Rate-Limit State Table + Atomic SECURITY DEFINER RPC
create table if not exists public.contact_rate_limits (
  scope_key text not null,
  action text not null,
  window_started_at timestamptz not null default timezone('utc', now()),
  attempt_count integer not null default 0,
  primary key (scope_key, action)
);

create or replace function public.consume_contact_rate_limit(
  p_scope_key text,
  p_action text,
  p_max_attempts integer,
  p_window_seconds integer
)
returns table (
  allowed boolean,
  remaining integer,
  reset_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_now timestamptz := pg_catalog.now();
  v_window interval := pg_catalog.make_interval(secs => greatest(1, coalesce(p_window_seconds, 900)));
  v_row public.contact_rate_limits%rowtype;
begin
  insert into public.contact_rate_limits (scope_key, action, window_started_at, attempt_count)
  values (p_scope_key, p_action, v_now, 0)
  on conflict (scope_key, action) do nothing;

  select *
  into v_row
  from public.contact_rate_limits
  where scope_key = p_scope_key and action = p_action
  for update;

  if v_row.window_started_at + v_window <= v_now then
    update public.contact_rate_limits
    set window_started_at = v_now,
        attempt_count = 1
    where scope_key = p_scope_key and action = p_action
    returning * into v_row;

    return query
    select true, greatest(0, p_max_attempts - 1), v_row.window_started_at + v_window;
    return;
  end if;

  if v_row.attempt_count >= p_max_attempts then
    return query
    select false, 0, v_row.window_started_at + v_window;
    return;
  end if;

  update public.contact_rate_limits
  set attempt_count = v_row.attempt_count + 1
  where scope_key = p_scope_key and action = p_action
  returning * into v_row;

  return query
  select true, greatest(0, p_max_attempts - v_row.attempt_count), v_row.window_started_at + v_window;
end;
$$;

revoke all on function public.consume_contact_rate_limit(text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_contact_rate_limit(text, text, integer, integer) to service_role;

-- 6. Strict RLS Policies & Table Grants
alter table public.contact_messages enable row level security;
alter table public.contact_message_replies enable row level security;
alter table public.contact_rate_limits enable row level security;

-- Public visitors can never select/update/delete contact submissions or replies
revoke select, update, delete on table public.contact_messages from anon;
revoke all on table public.contact_message_replies from anon;
revoke all on table public.contact_rate_limits from public, anon, authenticated;

-- Authenticated role needs table-level privileges for RLS-gated submit, inbox & replies
grant insert on table public.contact_messages to anon, authenticated;
grant select, update on table public.contact_messages to authenticated;
grant select, insert on table public.contact_message_replies to authenticated;

-- Tighten public insert policy on contact_messages so default audit flags cannot be spoofed
drop policy if exists "Anyone can send a contact message" on public.contact_messages;
create policy "Anyone can send a contact message"
  on public.contact_messages for insert
  with check (
    is_resolved = false
    and is_read = false
    and reply_status = 'pending'
    and reply_count = 0
    and read_by is null
    and replied_by is null
    and admin_email_status = 'pending'
  );

drop policy if exists "Admins and moderators can view and resolve contact messages" on public.contact_messages;
create policy "Admins and moderators can view and resolve contact messages"
  on public.contact_messages for select
  using (public.is_moderator_or_admin());

drop policy if exists "Admins and moderators can update contact messages" on public.contact_messages;
create policy "Admins and moderators can update contact messages"
  on public.contact_messages for update
  using (public.is_moderator_or_admin())
  with check (public.is_moderator_or_admin());

drop policy if exists "Admins and moderators can view contact replies" on public.contact_message_replies;
create policy "Admins and moderators can view contact replies"
  on public.contact_message_replies for select
  using (public.is_moderator_or_admin());

drop policy if exists "Admins and moderators can create contact replies" on public.contact_message_replies;
create policy "Admins and moderators can create contact replies"
  on public.contact_message_replies for insert
  with check (
    public.is_moderator_or_admin()
    and admin_id = (select auth.uid())
  );

-- Explicit service_role table privileges (matches migration 0016 convention)
grant all privileges on table public.contact_messages to service_role;
grant all privileges on table public.contact_message_replies to service_role;
grant all privileges on table public.contact_rate_limits to service_role;

-- =============================================================================
-- Safe Rollback Reference (Manual only — DO NOT execute automatically)
-- =============================================================================
-- drop table if exists public.contact_message_replies;
-- drop function if exists public.consume_contact_rate_limit(text, text, integer, integer);
-- drop table if exists public.contact_rate_limits;
-- drop index if exists public.idx_notifications_recipient_ref_unique;
-- alter table public.notifications drop column if exists reference_key;
-- =============================================================================
