-- =============================================================================
-- Migration 0023: Push Delivery Per-Device Reliability & Receipt Hardening
-- =============================================================================
-- Forward-only reliability upgrade applied on top of 0022_push_notifications.sql:
--   1. Separates outbox target-seeding retries (`seed_attempts`) from per-device
--      delivery retries (`push_delivery_targets.attempts`) so temporary database
--      errors or historical 0022 rows (`attempts >= 5`) never strand a
--      notification, and per-device backoffs cannot hit a parent cap.
--   2. Adds `public.push_delivery_targets` (`UNIQUE (outbox_id, expo_push_token)`)
--      to track sends, Expo tickets, retries, and receipts per device token
--      independently (at-least-once semantics per device; already-sent devices
--      are not resent when another device fails).
--   3. Recovers historical unseeded 0022 outbox rows (including `attempts >= 5`
--      and stranded `partial` / `failed` / `processing` rows).
--   4. Grants explicit `service_role` privileges and locks down `anon` /
--      `authenticated` on internal outbox and target tables.
--   5. Updates claim RPCs (`FOR UPDATE SKIP LOCKED` + stale 2-minute / 5-minute
--      leases) and retention cleanup (`prune_push_delivery_outbox`).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Extend Outbox Statuses, Seeding Counter, and Tracking Columns
-- -----------------------------------------------------------------------------
alter table public.push_delivery_outbox
  drop constraint if exists push_delivery_outbox_status_check;

alter table public.push_delivery_outbox
  add constraint push_delivery_outbox_status_check
  check (
    status in (
      'pending',
      'processing',
      'retry_pending',
      'sent',
      'partial',
      'skipped',
      'failed',
      'exhausted'
    )
  );

alter table public.push_delivery_outbox
  add column if not exists targets_seeded boolean not null default false,
  add column if not exists targets_total integer not null default 0,
  add column if not exists seed_attempts integer not null default 0,
  add column if not exists last_error_code text;

-- Legacy 0022 terminal rows already completed processing and should not be
-- re-seeded when 0023 is applied.
update public.push_delivery_outbox
set targets_seeded = true
where targets_seeded = false
  and status in ('sent', 'skipped');

-- Recover any historical unseeded 0022 rows (including rows that hit 0022's
-- `attempts >= 5` cap or were stranded in `partial`/`failed`/`processing`).
update public.push_delivery_outbox
set status = 'pending',
    seed_attempts = 0,
    next_attempt_at = timezone('utc', now()),
    processed_at = null
where targets_seeded = false
  and status in ('pending', 'failed', 'partial', 'processing', 'retry_pending');

drop index if exists idx_push_outbox_due;
drop index if exists idx_push_outbox_due_v2;
create index if not exists idx_push_outbox_due_v2
  on public.push_delivery_outbox (status, next_attempt_at, created_at)
  where status in ('pending', 'processing', 'retry_pending', 'partial', 'failed');

-- -----------------------------------------------------------------------------
-- 2. Per-Device Delivery Targets Table (server-only via service_role)
-- -----------------------------------------------------------------------------
create table if not exists public.push_delivery_targets (
  id uuid primary key default gen_random_uuid(),
  outbox_id uuid not null references public.push_delivery_outbox(id) on delete cascade,
  profile_id uuid references public.profiles(id) on delete set null,
  push_token_id uuid references public.push_tokens(id) on delete set null,
  expo_push_token text not null,
  status text not null default 'pending'
    check (
      status in (
        'pending',
        'processing',
        'sent',
        'failed',
        'exhausted',
        'cancelled'
      )
    ),
  attempts integer not null default 0,
  expo_ticket_id text,
  ticket_status text,
  receipt_status text not null default 'pending'
    check (
      receipt_status in (
        'pending',
        'ok',
        'error',
        'unavailable',
        'expired'
      )
    ),
  receipt_attempts integer not null default 0,
  receipt_checked_at timestamptz,
  next_receipt_check_at timestamptz,
  error_code text,
  last_error text,
  next_attempt_at timestamptz not null default timezone('utc', now()),
  sent_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint uq_push_delivery_targets_outbox_token unique (outbox_id, expo_push_token)
);

create index if not exists idx_push_targets_due
  on public.push_delivery_targets (outbox_id, status, next_attempt_at, created_at)
  where status in ('pending', 'processing', 'failed');

create index if not exists idx_push_targets_retry_queue
  on public.push_delivery_targets (next_attempt_at, created_at)
  where status in ('pending', 'processing', 'failed');

create index if not exists idx_push_targets_receipts_due
  on public.push_delivery_targets (next_receipt_check_at, created_at)
  where status = 'sent'
    and expo_ticket_id is not null
    and receipt_status in ('pending', 'unavailable');

drop trigger if exists trg_push_delivery_targets_updated_at on public.push_delivery_targets;
create trigger trg_push_delivery_targets_updated_at
  before update on public.push_delivery_targets
  for each row execute function public.set_updated_at();

alter table public.push_delivery_targets enable row level security;

-- Explicit least-privilege ACLs: clients cannot touch internal queues, while
-- `service_role` always retains direct PostgREST access (see 0016 pattern).
revoke all on table public.push_delivery_outbox from anon, authenticated;
revoke all on table public.push_delivery_targets from anon, authenticated;
grant all privileges on table public.push_tokens to service_role;
grant all privileges on table public.push_delivery_outbox to service_role;
grant all privileges on table public.push_delivery_targets to service_role;

-- -----------------------------------------------------------------------------
-- 3. Atomic Outbox, Target, and Receipt Claim RPCs (service_role only)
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
      -- Phase A: unseeded entries bounded strictly by `seed_attempts` (never `attempts`)
      (
        o.targets_seeded = false
        and o.seed_attempts < 5
        and (
          (
            o.status in ('pending', 'retry_pending', 'partial', 'failed')
            and o.next_attempt_at <= timezone('utc', now())
          )
          or (
            o.status = 'processing'
            and o.updated_at < timezone('utc', now()) - interval '2 minutes'
          )
        )
      )
      or
      -- Phase B: already-seeded entries with due or stale targets (no parent attempt cap;
      -- also recovers if a receipt-triggered retry could not update parent status).
      (
        o.targets_seeded = true
        and (
          o.status <> 'processing'
          or o.updated_at < timezone('utc', now()) - interval '2 minutes'
        )
        and exists (
          select 1
          from public.push_delivery_targets t
          where t.outbox_id = o.id
            and t.attempts < 5
            and (
              (t.status in ('pending', 'failed') and t.next_attempt_at <= timezone('utc', now()))
              or (t.status = 'processing' and t.updated_at < timezone('utc', now()) - interval '2 minutes')
            )
        )
      )
    )
    order by o.created_at asc
    limit greatest(1, least(coalesce(p_batch_size, 25), 100))
    for update of o skip locked
  )
  update public.push_delivery_outbox o
  set status = 'processing',
      seed_attempts = case
        when o.targets_seeded = false then o.seed_attempts + 1
        else o.seed_attempts
      end,
      updated_at = timezone('utc', now())
  from due
  where o.id = due.id
  returning o.*;
end;
$$;

revoke all on function public.claim_pending_push_outbox(integer) from public;
grant execute on function public.claim_pending_push_outbox(integer) to service_role;

create or replace function public.claim_pending_push_targets(
  p_outbox_id uuid,
  p_batch_size integer default 100
)
returns setof public.push_delivery_targets
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  with due as (
    select t.id
    from public.push_delivery_targets t
    where t.outbox_id = p_outbox_id
      and t.attempts < 5
      and (
        (t.status in ('pending', 'failed') and t.next_attempt_at <= timezone('utc', now()))
        or (t.status = 'processing' and t.updated_at < timezone('utc', now()) - interval '2 minutes')
      )
    order by t.created_at asc
    limit greatest(1, least(coalesce(p_batch_size, 100), 250))
    for update of t skip locked
  )
  update public.push_delivery_targets t
  set status = 'processing',
      attempts = t.attempts + 1,
      updated_at = timezone('utc', now())
  from due
  where t.id = due.id
  returning t.*;
end;
$$;

revoke all on function public.claim_pending_push_targets(uuid, integer) from public;
grant execute on function public.claim_pending_push_targets(uuid, integer) to service_role;

create or replace function public.claim_pending_push_receipt_targets(
  p_limit integer default 100
)
returns setof public.push_delivery_targets
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  with due as (
    select t.id
    from public.push_delivery_targets t
    where t.status = 'sent'
      and t.expo_ticket_id is not null
      and t.receipt_status in ('pending', 'unavailable')
      and coalesce(
        t.next_receipt_check_at,
        t.sent_at + interval '15 minutes',
        t.created_at + interval '15 minutes'
      ) <= timezone('utc', now())
    order by coalesce(t.next_receipt_check_at, t.sent_at, t.created_at) asc
    limit greatest(1, least(coalesce(p_limit, 100), 300))
    for update of t skip locked
  )
  update public.push_delivery_targets t
  set receipt_attempts = t.receipt_attempts + 1,
      -- Short lease prevents duplicate concurrent polling while keeping the
      -- target recoverable if the caller crashes before recording the outcome.
      next_receipt_check_at = timezone('utc', now()) + interval '5 minutes',
      updated_at = timezone('utc', now())
  from due
  where t.id = due.id
  returning t.*;
end;
$$;

revoke all on function public.claim_pending_push_receipt_targets(integer) from public;
grant execute on function public.claim_pending_push_receipt_targets(integer) to service_role;

-- -----------------------------------------------------------------------------
-- 4. Safe Retention Pruning (Never Drops Recoverable or Receipt-Active Rows)
-- -----------------------------------------------------------------------------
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
  delete from public.push_delivery_outbox o
  where o.created_at < v_cutoff
    and (
      o.targets_seeded = true
      or o.seed_attempts >= 5
    )
    and o.status in ('sent', 'skipped', 'exhausted', 'partial', 'failed', 'retry_pending')
    and not exists (
      select 1
      from public.push_delivery_targets t
      where t.outbox_id = o.id
        and (
          (t.status in ('pending', 'processing', 'failed') and t.attempts < 5)
          or (
            t.status = 'sent'
            and t.expo_ticket_id is not null
            and t.receipt_status in ('pending', 'unavailable')
            and coalesce(t.sent_at, t.created_at) > timezone('utc', now()) - interval '25 hours'
          )
        )
    );

  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function public.prune_push_delivery_outbox(integer) from public;
grant execute on function public.prune_push_delivery_outbox(integer) to service_role;
