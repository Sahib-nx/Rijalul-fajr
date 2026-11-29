-- =============================================================================
-- Rijāl al-Fajr Kashmir — Migration 0008
-- Enforce a maximum of 2 photographs per post in PostgreSQL trigger.
-- =============================================================================

create or replace function public.enforce_max_post_images()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  img_count integer;
begin
  select count(*) into img_count from public.post_images where post_id = new.post_id;
  if img_count >= 2 then
    raise exception 'A post may contain at most 2 photographs.';
  end if;
  return new;
end;
$$;
