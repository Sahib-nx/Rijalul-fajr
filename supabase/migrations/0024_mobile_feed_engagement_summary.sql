-- =============================================================================
-- Rijāl al-Fajr Kashmir — SQL Feed Engagement Summary RPC (Additive & Idempotent)
-- Migration: 0024_mobile_feed_engagement_summary.sql
-- =============================================================================
-- Replaces raw per-row reaction and comment downloads in /api/mobile/feed with
-- single-pass PostgreSQL aggregation returning reaction counts, comment counts,
-- viewer reaction status/type, and reaction_breakdown JSONB.
-- =============================================================================

create or replace function public.get_post_engagement_summary(p_post_ids uuid[])
returns table (
  post_id uuid,
  reaction_count bigint,
  comment_count bigint,
  viewer_has_reacted boolean,
  viewer_reaction text,
  reaction_breakdown jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  with bounded_ids as (
    select distinct unnest(coalesce(p_post_ids[1:100], '{}'::uuid[])) as id
  ),
  target_posts as (
    select p.id
    from public.posts p
    join bounded_ids bi on bi.id = p.id
    where p.status = 'approved'
  ),
  reaction_by_type as (
    select
      r.post_id,
      coalesce(nullif(r.reaction_type, ''), 'heart') as reaction_type,
      count(*)::bigint as type_count
    from public.reactions r
    join target_posts tp on tp.id = r.post_id
    group by r.post_id, coalesce(nullif(r.reaction_type, ''), 'heart')
  ),
  reaction_agg as (
    select
      r.post_id,
      count(*)::bigint as reaction_count,
      coalesce(bool_or(r.profile_id = (select auth.uid())), false) as viewer_has_reacted,
      max(
        case
          when r.profile_id = (select auth.uid())
          then coalesce(nullif(r.reaction_type, ''), 'heart')
          else null
        end
      ) as viewer_reaction
    from public.reactions r
    join target_posts tp on tp.id = r.post_id
    group by r.post_id
  ),
  breakdown_agg as (
    select
      rbt.post_id,
      jsonb_object_agg(rbt.reaction_type, rbt.type_count) as reaction_breakdown
    from reaction_by_type rbt
    group by rbt.post_id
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
    coalesce(ra.viewer_has_reacted, false) as viewer_has_reacted,
    ra.viewer_reaction,
    coalesce(ba.reaction_breakdown, '{}'::jsonb) as reaction_breakdown
  from target_posts tp
  left join reaction_agg ra on ra.post_id = tp.id
  left join breakdown_agg ba on ba.post_id = tp.id
  left join comment_agg ca on ca.post_id = tp.id;
$$;

revoke all on function public.get_post_engagement_summary(uuid[]) from public;
grant execute on function public.get_post_engagement_summary(uuid[]) to anon, authenticated, service_role;
