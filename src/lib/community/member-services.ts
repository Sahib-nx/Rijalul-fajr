import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { hasSupabaseServiceRole } from "@/lib/supabase/env";
import {
  commentSchema,
  joinRequestSchema,
  masjidRegistrationSchema,
} from "@/lib/validations/schemas";
import { normalizeLocationText } from "@/lib/constants/districts";
import { schedulePushOutboxFlush } from "@/lib/push/expo-push-service";
import type { CommentItem } from "@/lib/types/database";

export async function createCommentService(
  input: {
    postId: string;
    content: string;
    authorId: string;
    authorDisplayName: string;
  },
  deps: { userSupabase: SupabaseClient }
): Promise<{
  error?: string;
  statusCode?: number;
  comment?: CommentItem;
}> {
  const parsed = commentSchema.safeParse({
    postId: input.postId,
    content: input.content,
  });
  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "Invalid comment.",
      statusCode: 400,
    };
  }

  const { data: inserted, error } = await deps.userSupabase
    .from("comments")
    .insert({
      post_id: parsed.data.postId,
      author_id: input.authorId,
      content: parsed.data.content,
      status: "approved",
    })
    .select("id, post_id, author_id, content, status, created_at, updated_at")
    .single();

  if (error || !inserted) {
    return {
      error: "Unable to post comment right now.",
      statusCode: 400,
    };
  }

  // Notify post author when someone else comments (never via client insert)
  if (hasSupabaseServiceRole()) {
    const admin = createSupabaseAdminClient();
    const { data: post } = await admin
      .from("posts")
      .select("author_id")
      .eq("id", parsed.data.postId)
      .single();

    if (post && post.author_id !== input.authorId) {
      await admin.from("notifications").insert({
        recipient_id: post.author_id,
        type: "new_comment",
        title: "New comment on your community reflection",
        body: `${input.authorDisplayName} commented on your post.`,
        link_url: `/community/post/${parsed.data.postId}`,
      });
      schedulePushOutboxFlush();
    }
  }

  return { comment: inserted as CommentItem };
}

export async function submitJoinRequestService(
  params: {
    userId: string;
    input: {
      requestType: unknown;
      applicantName: unknown;
      email: unknown;
      phone?: unknown;
      district: unknown;
      area: unknown;
      chapterId?: unknown;
      proposedChapterName?: unknown;
      guardianRelationship?: unknown;
      guardianConsent?: unknown;
      notes?: unknown;
    };
  },
  deps: { userSupabase: SupabaseClient }
): Promise<{
  error?: string;
  success?: string;
  statusCode?: number;
}> {
  const parsed = joinRequestSchema.safeParse({
    requestType: params.input.requestType,
    applicantName: params.input.applicantName,
    email: params.input.email,
    phone: typeof params.input.phone === "string" ? params.input.phone : "",
    district: params.input.district,
    area: params.input.area,
    chapterId:
      typeof params.input.chapterId === "string" ? params.input.chapterId : "",
    proposedChapterName:
      typeof params.input.proposedChapterName === "string"
        ? params.input.proposedChapterName
        : "",
    guardianRelationship:
      typeof params.input.guardianRelationship === "string"
        ? params.input.guardianRelationship
        : "",
    guardianConsent: Boolean(params.input.guardianConsent),
    notes: typeof params.input.notes === "string" ? params.input.notes : "",
  });

  if (!parsed.success) {
    return {
      error:
        parsed.error.issues[0]?.message ??
        "Please check the fields in your application.",
      statusCode: 400,
    };
  }

  if (parsed.data.requestType === "general_member") {
    const [{ data: anyMembership }, { data: anyPendingGeneral }] =
      await Promise.all([
        deps.userSupabase
          .from("chapter_members")
          .select("id")
          .eq("profile_id", params.userId)
          .limit(1),
        deps.userSupabase
          .from("join_requests")
          .select("id")
          .eq("applicant_id", params.userId)
          .eq("request_type", "general_member")
          .eq("status", "pending")
          .limit(1),
      ]);

    if ((anyMembership ?? []).length > 0) {
      return {
        error:
          "You are already a member of a Masjid. You may belong to only one Masjid at a time — leave your current Masjid in Profile or Settings before applying to another.",
        statusCode: 409,
      };
    }

    if ((anyPendingGeneral ?? []).length > 0) {
      return {
        error:
          "You already have a pending Masjid membership request. Check or cancel it in Settings.",
        statusCode: 409,
      };
    }
  }

  if (parsed.data.chapterId) {
    const [{ data: targetMasjid }, { data: existingPending }] =
      await Promise.all([
        deps.userSupabase
          .from("chapters")
          .select("id, status")
          .eq("id", parsed.data.chapterId)
          .maybeSingle(),
        deps.userSupabase
          .from("join_requests")
          .select("id")
          .eq("applicant_id", params.userId)
          .eq("chapter_id", parsed.data.chapterId)
          .eq("status", "pending")
          .maybeSingle(),
      ]);

    if (!targetMasjid || targetMasjid.status !== "active") {
      return {
        error:
          "This Masjid is not currently approved or accepting new membership requests.",
        statusCode: 400,
      };
    }

    if (existingPending) {
      return {
        error:
          "You already have a pending request for this Masjid. You can check or cancel it in Settings.",
        statusCode: 409,
      };
    }
  }

  const { error } = await deps.userSupabase.from("join_requests").insert({
    applicant_id: params.userId,
    request_type: parsed.data.requestType,
    applicant_name: parsed.data.applicantName,
    email: parsed.data.email,
    phone: parsed.data.phone || null,
    district: parsed.data.district,
    area: parsed.data.area,
    chapter_id: parsed.data.chapterId || null,
    proposed_chapter_name: parsed.data.proposedChapterName || null,
    guardian_relationship: parsed.data.guardianRelationship || null,
    guardian_consent: parsed.data.guardianConsent,
    notes: parsed.data.notes || null,
  });

  if (error) {
    return {
      error: "Unable to submit your request right now. Please try again.",
      statusCode: 400,
    };
  }

  return {
    success:
      "JazākAllāhu Khayran. Your application has been received. You can track its status in Settings, and you will be notified once reviewed.",
  };
}

function slugifyMasjid(name: string, area: string): string {
  const base = `${name}-${area}`
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72);
  return base || `masjid-${Date.now()}`;
}

export async function submitMasjidRegistrationService(
  params: {
    userId: string;
    input: {
      masjidName: unknown;
      area: unknown;
      district: unknown;
      address?: unknown;
      landmark?: unknown;
      description?: unknown;
      representativeName: unknown;
      representativePhone: unknown;
      representativeEmail: unknown;
      authorizationConfirmed: unknown;
    };
  },
  deps: { userSupabase: SupabaseClient }
): Promise<{ chapterId?: string; error?: string; statusCode?: number }> {
  const parsed = masjidRegistrationSchema.safeParse(params.input);
  if (!parsed.success) {
    return {
      error:
        parsed.error.issues[0]?.message ??
        "Please check all required Masjid registration fields.",
      statusCode: 400,
    };
  }

  const normalizedName = normalizeLocationText(parsed.data.masjidName);
  const normalizedDistrict = normalizeLocationText(parsed.data.district);
  const normalizedArea = normalizeLocationText(parsed.data.area);

  const dbReader = hasSupabaseServiceRole()
    ? createSupabaseAdminClient()
    : deps.userSupabase;

  const { data: existingDistrictMasjids } = await dbReader
    .from("chapters")
    .select("id, name, area, district, status, slug")
    .eq("district", parsed.data.district)
    .neq("status", "rejected")
    .limit(200);

  const duplicate = (existingDistrictMasjids ?? []).find(
    (c) =>
      normalizeLocationText(c.district as string) === normalizedDistrict &&
      normalizeLocationText(c.area as string) === normalizedArea &&
      normalizeLocationText(c.name as string) === normalizedName
  );

  if (duplicate) {
    return {
      error:
        duplicate.status === "pending"
          ? `A registration for ${parsed.data.masjidName} in ${parsed.data.area} (${parsed.data.district}) is already pending review.`
          : `${parsed.data.masjidName} in ${parsed.data.area} (${parsed.data.district}) is already registered in the directory.`,
      statusCode: 409,
    };
  }

  const baseSlug = slugifyMasjid(parsed.data.masjidName, parsed.data.area);
  let finalSlug = baseSlug;
  const { data: slugRows } = await dbReader
    .from("chapters")
    .select("slug")
    .ilike("slug", `${baseSlug}%`)
    .limit(50);

  const existingSlugs = new Set(
    (slugRows ?? []).map((r) => String(r.slug).toLowerCase())
  );
  if (existingSlugs.has(finalSlug)) {
    let suffix = 2;
    while (existingSlugs.has(`${baseSlug}-${suffix}`) && suffix < 100) {
      suffix++;
    }
    finalSlug = existingSlugs.has(`${baseSlug}-${suffix}`)
      ? `${baseSlug}-${Date.now().toString(36)}`
      : `${baseSlug}-${suffix}`;
  }

  const { data: createdChapter, error: chapErr } = await deps.userSupabase
    .from("chapters")
    .insert({
      slug: finalSlug,
      name: parsed.data.masjidName,
      district: parsed.data.district,
      area: parsed.data.area,
      address: parsed.data.address || null,
      landmark: parsed.data.landmark || null,
      description: parsed.data.description || "",
      approved_contact: null,
      coordinator_id: null,
      status: "pending",
      submitted_by: params.userId,
      reviewed_by: null,
      reviewed_at: null,
    })
    .select("id")
    .single();

  if (chapErr || !createdChapter) {
    return {
      error:
        chapErr?.code === "23505"
          ? `A Masjid with this name already exists or is pending review in ${parsed.data.area} (${parsed.data.district}).`
          : chapErr?.message ?? "Could not submit your Masjid registration.",
      statusCode: chapErr?.code === "23505" ? 409 : 400,
    };
  }

  const { error: detailsErr } = await deps.userSupabase
    .from("masjid_registration_details")
    .insert({
      chapter_id: createdChapter.id,
      submitted_by: params.userId,
      representative_name: parsed.data.representativeName,
      representative_phone: parsed.data.representativePhone,
      representative_email: parsed.data.representativeEmail,
      authorization_confirmed: true,
    });

  if (detailsErr) {
    const dbCleaner = hasSupabaseServiceRole()
      ? createSupabaseAdminClient()
      : deps.userSupabase;
    await dbCleaner.from("chapters").delete().eq("id", createdChapter.id);
    return {
      error:
        detailsErr.message ||
        "Could not save representative details. Please verify the Masjid migration is applied.",
      statusCode: 400,
    };
  }

  return { chapterId: createdChapter.id as string };
}
