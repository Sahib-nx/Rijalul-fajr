-- =============================================================================
-- Rijāl al-Fajr Kashmir — Atomic Post Approval & Cloudinary Media Publication RPC
-- Migration: 0014_atomic_post_approval_rpc.sql (Additive & Idempotent)
-- =============================================================================
-- Architectural Guarantees:
--   1. Executable strictly by `service_role`; revoked from `PUBLIC`, `anon`, and
--      `authenticated`. Caller role (`request.jwt.claim.role`) is validated inside
--      the SECURITY DEFINER function before any state read or write.
--   2. Server action authenticates the human moderator first and passes
--      `p_moderator_id`; this RPC independently verifies `public.profiles` role
--      (`'moderator'` or `'super_admin'`) and `status = 'active'`, plus enforces
--      non-self-approval (`post.author_id <> p_moderator_id` unless `'super_admin'`).
--   3. Locks the target `public.posts` row (`FOR UPDATE`) and all `post_images`
--      rows for that post (`FOR UPDATE`) in a single PostgreSQL transaction,
--      preventing concurrent or duplicate approvals and partial media commits.
--   4. Strictly validates every item in `p_media_updates` (allowed keys, no
--      duplicates, exact set equality against `community-media-pending` rows,
--      authenticated Cloudinary delivery metadata) while preserving legacy
--      `community-media-public` Supabase rows and never mutating `file_size_bytes`.
--   5. Publishes `public.posts` (`status = 'approved'`) and records the audit row
--      in `public.moderation_logs` inside the same atomic transaction.
-- =============================================================================

create or replace function public.approve_post_with_cloudinary_media(
  p_post_id uuid,
  p_moderator_id uuid,
  p_reason text default null,
  p_media_updates jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_jwt_role text := coalesce(
    nullif(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
    nullif((nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'), ''),
    nullif(auth.role(), '')
  );
  v_now timestamptz := pg_catalog.now();
  v_clean_reason text := nullif(pg_catalog.btrim(coalesce(p_reason, '')), '');

  v_mod_role public.user_role;
  v_mod_status public.account_status;
  v_post public.posts%rowtype;

  v_pending_count integer := 0;
  v_input_count integer := 0;
  v_remaining_pending integer := 0;

  v_allowed_keys constant text[] := array[
    'image_id',
    'cloudinary_public_id',
    'cloudinary_delivery_type',
    'cloudinary_version',
    'cloudinary_format',
    'cloudinary_master_bytes',
    'cloudinary_derived_bytes',
    'cloudinary_eager_transform',
    'width',
    'height'
  ];
  v_unknown_keys text[];
  v_seen_image_ids uuid[] := '{}'::uuid[];
  v_seen_public_ids text[] := '{}'::text[];

  v_elem jsonb;
  v_image_id_text text;
  v_image_id uuid;
  v_public_id text;
  v_delivery_type text;
  v_version_text text;
  v_version bigint;
  v_format text;
  v_master_text text;
  v_master_bytes integer;
  v_derived_text text;
  v_derived_bytes integer;
  v_eager_transform text;
  v_width_text text;
  v_width integer;
  v_height_text text;
  v_height integer;

  v_img public.post_images%rowtype;
begin
  -- 1. Enforce strict service_role execution context
  if v_jwt_role is distinct from 'service_role' then
    raise exception 'Unauthorized: service_role execution context required.'
      using errcode = '42501';
  end if;

  if p_post_id is null then
    raise exception 'p_post_id is required.' using errcode = '22023';
  end if;
  if p_moderator_id is null then
    raise exception 'p_moderator_id is required.' using errcode = '22023';
  end if;
  if p_media_updates is null or jsonb_typeof(p_media_updates) <> 'array' then
    raise exception 'p_media_updates must be a JSON array.' using errcode = '22023';
  end if;

  -- 2. Independently verify moderator profile authorization and active status (null-safe)
  select p.role, p.status
  into v_mod_role, v_mod_status
  from public.profiles p
  where p.id = p_moderator_id;

  if not found
     or v_mod_status is null
     or v_mod_status is distinct from 'active'::public.account_status then
    raise exception 'Unauthorized: moderator profile not found or account is not active.'
      using errcode = '42501';
  end if;
  if v_mod_role is null
     or not (v_mod_role = any(array['moderator'::public.user_role, 'super_admin'::public.user_role])) then
    raise exception 'Unauthorized: active moderator or super_admin role required.'
      using errcode = '42501';
  end if;

  -- 3. Lock target post FOR UPDATE inside this transaction
  select *
  into v_post
  from public.posts
  where id = p_post_id
  for update;

  if not found then
    raise exception 'Post not found.' using errcode = 'P0002';
  end if;
  if v_post.status is null or v_post.status is distinct from 'pending'::public.moderation_status then
    raise exception 'Only pending posts may be approved (current status: %).', v_post.status
      using errcode = 'P0001';
  end if;

  -- Preserve existing non-self-approval rule from moderatePostAction()
  if v_post.author_id is not distinct from p_moderator_id
     and v_mod_role is distinct from 'super_admin'::public.user_role then
    raise exception 'Moderators cannot approve their own submissions. Another moderator must review it.'
      using errcode = '42501';
  end if;

  -- 4. Lock all existing post_images rows for this post and count pending items
  perform 1
  from public.post_images
  where post_id = p_post_id
  order by display_order asc, id asc
  for update;

  select count(*)::integer
  into v_pending_count
  from public.post_images
  where post_id = p_post_id
    and storage_provider = 'supabase'
    and storage_bucket = 'community-media-pending';

  v_input_count := jsonb_array_length(p_media_updates);

  -- 5. Fully validate the entire media-update payload BEFORE mutating any row
  for v_elem in select * from jsonb_array_elements(p_media_updates)
  loop
    if v_elem is null or jsonb_typeof(v_elem) <> 'object' then
      raise exception 'Each element of p_media_updates must be a JSON object.'
        using errcode = '22023';
    end if;

    -- Reject unknown or immutable fields (including explicit attempts to alter file_size_bytes)
    select coalesce(array_agg(k), '{}'::text[])
    into v_unknown_keys
    from jsonb_object_keys(v_elem) as k
    where k <> all(v_allowed_keys);

    if coalesce(array_length(v_unknown_keys, 1), 0) > 0 then
      if 'file_size_bytes' = any(v_unknown_keys) then
        raise exception 'Original file_size_bytes cannot be modified during Cloudinary promotion.'
          using errcode = '22023';
      end if;
      raise exception 'Unexpected JSON field(s) in p_media_updates: %.',
        array_to_string(v_unknown_keys, ', ')
        using errcode = '22023';
    end if;

    -- Validate image_id
    if not (v_elem ? 'image_id') or jsonb_typeof(v_elem -> 'image_id') <> 'string' then
      raise exception 'Each media update requires a valid string image_id.' using errcode = '22023';
    end if;
    v_image_id_text := trim(v_elem ->> 'image_id');
    if v_image_id_text !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
      raise exception 'Invalid UUID format for image_id: %.', v_image_id_text using errcode = '22023';
    end if;
    v_image_id := v_image_id_text::uuid;

    if v_image_id = any(v_seen_image_ids) then
      raise exception 'Duplicate image_id in p_media_updates: %.', v_image_id using errcode = '22023';
    end if;
    v_seen_image_ids := array_append(v_seen_image_ids, v_image_id);

    -- Validate target post_images row exists, belongs to p_post_id, and is still pending
    select *
    into v_img
    from public.post_images
    where id = v_image_id
    for update;

    if not found then
      raise exception 'Target post_images row not found: %.', v_image_id using errcode = '22023';
    end if;
    if v_img.post_id is distinct from p_post_id then
      raise exception 'Cross-post image_id % does not belong to post %.', v_image_id, p_post_id
        using errcode = '22023';
    end if;
    if v_img.storage_provider is distinct from 'supabase'
       or v_img.storage_bucket is distinct from 'community-media-pending' then
      raise exception 'Image % is not in pending state (provider: %, bucket: %).',
        v_image_id, v_img.storage_provider, v_img.storage_bucket
        using errcode = '22023';
    end if;

    -- Validate Cloudinary public ID & uniqueness within update payload
    if not (v_elem ? 'cloudinary_public_id') or jsonb_typeof(v_elem -> 'cloudinary_public_id') <> 'string' then
      raise exception 'cloudinary_public_id must be a non-empty string for image %.', v_image_id
        using errcode = '22023';
    end if;
    v_public_id := trim(v_elem ->> 'cloudinary_public_id');
    if char_length(v_public_id) = 0
       or char_length(v_public_id) > 500
       or v_public_id ~ '\s'
       or position('..' in v_public_id) > 0
       or position('//' in v_public_id) > 0
       or v_public_id !~ '^rijal-al-fajr/gallery/[A-Za-z0-9_.-]+$' then
      raise exception 'Invalid cloudinary_public_id format for image %: %.', v_image_id, v_public_id
        using errcode = '22023';
    end if;
    if v_public_id = any(v_seen_public_ids) then
      raise exception 'Duplicate cloudinary_public_id in p_media_updates: %.', v_public_id
        using errcode = '22023';
    end if;
    v_seen_public_ids := array_append(v_seen_public_ids, v_public_id);

    -- Validate delivery type strictly
    if not (v_elem ? 'cloudinary_delivery_type') or jsonb_typeof(v_elem -> 'cloudinary_delivery_type') <> 'string' then
      raise exception 'cloudinary_delivery_type is required for image %.', v_image_id using errcode = '22023';
    end if;
    v_delivery_type := trim(v_elem ->> 'cloudinary_delivery_type');
    if v_delivery_type <> 'authenticated' then
      raise exception 'cloudinary_delivery_type must be ''authenticated'' (received ''%'').', v_delivery_type
        using errcode = '22023';
    end if;

    -- Validate version
    if not (v_elem ? 'cloudinary_version') or jsonb_typeof(v_elem -> 'cloudinary_version') <> 'number' then
      raise exception 'cloudinary_version must be a positive integer for image %.', v_image_id
        using errcode = '22023';
    end if;
    v_version_text := v_elem ->> 'cloudinary_version';
    if v_version_text !~ '^\d+$' or v_version_text::bigint <= 0 then
      raise exception 'cloudinary_version must be a positive integer for image %.', v_image_id
        using errcode = '22023';
    end if;
    v_version := v_version_text::bigint;

    -- Validate format
    if not (v_elem ? 'cloudinary_format') or jsonb_typeof(v_elem -> 'cloudinary_format') <> 'string' then
      raise exception 'cloudinary_format must be a valid image format for image %.', v_image_id
        using errcode = '22023';
    end if;
    v_format := lower(trim(v_elem ->> 'cloudinary_format'));
    if v_format not in ('webp', 'jpeg', 'jpg', 'png') then
      raise exception 'Unsupported cloudinary_format ''%'' for image %.', v_format, v_image_id
        using errcode = '22023';
    end if;

    -- Validate Cloudinary master & derived byte telemetry
    if not (v_elem ? 'cloudinary_master_bytes') or jsonb_typeof(v_elem -> 'cloudinary_master_bytes') <> 'number' then
      raise exception 'cloudinary_master_bytes must be a positive integer for image %.', v_image_id
        using errcode = '22023';
    end if;
    v_master_text := v_elem ->> 'cloudinary_master_bytes';
    if v_master_text !~ '^\d+$' or v_master_text::bigint <= 0 or v_master_text::bigint > 2147483647 then
      raise exception 'Invalid cloudinary_master_bytes for image %.', v_image_id using errcode = '22023';
    end if;

    if not (v_elem ? 'cloudinary_derived_bytes') or jsonb_typeof(v_elem -> 'cloudinary_derived_bytes') <> 'number' then
      raise exception 'cloudinary_derived_bytes must be a non-negative integer for image %.', v_image_id
        using errcode = '22023';
    end if;
    v_derived_text := v_elem ->> 'cloudinary_derived_bytes';
    if v_derived_text !~ '^\d+$' or v_derived_text::bigint < 0 or v_derived_text::bigint > 2147483647 then
      raise exception 'Invalid cloudinary_derived_bytes for image %.', v_image_id using errcode = '22023';
    end if;

    -- Validate eager transformation string
    if not (v_elem ? 'cloudinary_eager_transform') or jsonb_typeof(v_elem -> 'cloudinary_eager_transform') <> 'string' then
      raise exception 'cloudinary_eager_transform is required for image %.', v_image_id using errcode = '22023';
    end if;
    v_eager_transform := trim(v_elem ->> 'cloudinary_eager_transform');
    if char_length(v_eager_transform) = 0
       or char_length(v_eager_transform) > 200
       or v_eager_transform !~ '^c_[A-Za-z0-9_,:/-]+$' then
      raise exception 'Invalid cloudinary_eager_transform for image %.', v_image_id using errcode = '22023';
    end if;

    -- Validate optional dimensions
    if (v_elem ? 'width') and jsonb_typeof(v_elem -> 'width') <> 'null' then
      if jsonb_typeof(v_elem -> 'width') <> 'number' then
        raise exception 'width must be an integer or null for image %.', v_image_id using errcode = '22023';
      end if;
      v_width_text := v_elem ->> 'width';
      if v_width_text !~ '^\d+$' or v_width_text::integer < 1 or v_width_text::integer > 10000 then
        raise exception 'width out of range (1..10000) for image %.', v_image_id using errcode = '22023';
      end if;
    end if;

    if (v_elem ? 'height') and jsonb_typeof(v_elem -> 'height') <> 'null' then
      if jsonb_typeof(v_elem -> 'height') <> 'number' then
        raise exception 'height must be an integer or null for image %.', v_image_id using errcode = '22023';
      end if;
      v_height_text := v_elem ->> 'height';
      if v_height_text !~ '^\d+$' or v_height_text::integer < 1 or v_height_text::integer > 10000 then
        raise exception 'height out of range (1..10000) for image %.', v_image_id using errcode = '22023';
      end if;
    end if;
  end loop;

  -- Enforce exact 1-to-1 coverage of all pending images (0 for text-only or legacy-only posts)
  if v_input_count < v_pending_count then
    raise exception 'Missing media update: expected % pending image(s), received %.',
      v_pending_count, v_input_count
      using errcode = '22023';
  elsif v_input_count > v_pending_count then
    raise exception 'Extra media update: expected % pending image(s), received %.',
      v_pending_count, v_input_count
      using errcode = '22023';
  end if;

  -- 6. Perform atomic updates across post_images (without ever changing file_size_bytes)
  for v_elem in select * from jsonb_array_elements(p_media_updates)
  loop
    v_image_id := trim(v_elem ->> 'image_id')::uuid;
    v_public_id := trim(v_elem ->> 'cloudinary_public_id');
    v_version := (v_elem ->> 'cloudinary_version')::bigint;
    v_format := lower(trim(v_elem ->> 'cloudinary_format'));
    v_master_bytes := (v_elem ->> 'cloudinary_master_bytes')::integer;
    v_derived_bytes := (v_elem ->> 'cloudinary_derived_bytes')::integer;
    v_eager_transform := trim(v_elem ->> 'cloudinary_eager_transform');
    v_width := case
      when (v_elem ? 'width') and jsonb_typeof(v_elem -> 'width') = 'number'
        then (v_elem ->> 'width')::integer
      else null
    end;
    v_height := case
      when (v_elem ? 'height') and jsonb_typeof(v_elem -> 'height') = 'number'
        then (v_elem ->> 'height')::integer
      else null
    end;

    update public.post_images
    set
      storage_provider = 'cloudinary',
      storage_bucket = 'cloudinary',
      cloudinary_public_id = v_public_id,
      cloudinary_delivery_type = 'authenticated',
      cloudinary_version = v_version,
      cloudinary_format = v_format,
      cloudinary_master_bytes = v_master_bytes,
      cloudinary_derived_bytes = v_derived_bytes,
      cloudinary_eager_transform = v_eager_transform,
      width = coalesce(v_width, width),
      height = coalesce(v_height, height)
    where id = v_image_id
      and post_id = p_post_id
      and storage_provider = 'supabase'
      and storage_bucket = 'community-media-pending';

    if not found then
      raise exception 'Failed updating pending image % atomically.', v_image_id
        using errcode = 'P0001';
    end if;
  end loop;

  -- 7. Verify zero pending Supabase images remain on this post after update
  select count(*)::integer
  into v_remaining_pending
  from public.post_images
  where post_id = p_post_id
    and storage_provider = 'supabase'
    and storage_bucket = 'community-media-pending';

  if v_remaining_pending <> 0 then
    raise exception 'Atomic invariant failed: % pending image(s) still remain on post %.',
      v_remaining_pending, p_post_id
      using errcode = 'P0001';
  end if;

  -- 8. Publish the post using actual schema columns
  update public.posts
  set
    status = 'approved',
    moderation_reason = v_clean_reason,
    moderated_by = p_moderator_id,
    moderated_at = v_now,
    published_at = v_now
  where id = p_post_id
    and status = 'pending';

  if not found then
    raise exception 'Failed updating post % to approved.', p_post_id
      using errcode = 'P0001';
  end if;

  -- 9. Insert immutable moderation audit log entry
  insert into public.moderation_logs (
    actor_id,
    action,
    target_table,
    target_id,
    reason,
    metadata
  ) values (
    p_moderator_id,
    'post_approved',
    'posts',
    p_post_id,
    v_clean_reason,
    jsonb_build_object(
      'promoted_image_count', v_input_count,
      'approved_via', 'approve_post_with_cloudinary_media'
    )
  );

  return jsonb_build_object(
    'post_id', p_post_id,
    'status', 'approved',
    'promoted_images_count', v_input_count,
    'moderated_by', p_moderator_id,
    'published_at', v_now
  );
end;
$$;

revoke all on function public.approve_post_with_cloudinary_media(uuid, uuid, text, jsonb) from public;
revoke all on function public.approve_post_with_cloudinary_media(uuid, uuid, text, jsonb) from anon, authenticated;
grant execute on function public.approve_post_with_cloudinary_media(uuid, uuid, text, jsonb) to service_role;

-- =============================================================================
-- Safe Rollback Reference (Manual only — DO NOT execute automatically)
-- =============================================================================
-- 1. Verify no application deployment depends on approve_post_with_cloudinary_media().
-- 2. Execute:
--    revoke all on function public.approve_post_with_cloudinary_media(uuid, uuid, text, jsonb) from service_role;
--    drop function if exists public.approve_post_with_cloudinary_media(uuid, uuid, text, jsonb);
-- =============================================================================
