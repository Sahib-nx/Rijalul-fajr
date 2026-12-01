"use server";

import { revalidatePath, updateTag } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { hasSupabaseServiceRole } from "@/lib/supabase/env";
import { requireActiveMember } from "@/lib/auth/session";
import {
  commentSchema,
  createPostSchema,
  masjidRegistrationSchema,
  reportSchema,
} from "@/lib/validations/schemas";
import { KASHMIR_DISTRICTS, normalizeLocationText } from "@/lib/constants/districts";
import { deleteMemberPostWithMedia } from "@/lib/media/post-moderation-service";
import type { PostCategory } from "@/lib/types/database";

export async function createPendingPostAction(input: {
  chapterId: string;
  content: string;
  activityCategory?: PostCategory | null;
  containsMinorImagery: boolean;
  parentalConsentAttested: boolean;
}): Promise<{ postId?: string; error?: string }> {
  const session = await requireActiveMember("/community/create");
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { error: "Backend is not configured." };
  }

  const parsed = createPostSchema.safeParse(input);
  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "Invalid post details.",
    };
  }

  const { data, error } = await supabase
    .from("posts")
    .insert({
      author_id: session.userId,
      chapter_id: parsed.data.chapterId,
      content: parsed.data.content,
      activity_category: parsed.data.activityCategory ?? null,
      contains_minor_imagery: parsed.data.containsMinorImagery,
      parental_consent_attested: parsed.data.parentalConsentAttested,
      status: "pending",
    })
    .select("id")
    .single();

  if (error || !data) {
    return {
      error: error?.message ?? "Could not submit your post for moderation.",
    };
  }

  revalidatePath("/profile");
  return { postId: data.id as string };
}

export async function rollbackFailedPostAction(postId: string): Promise<void> {
  const session = await requireActiveMember("/community/create");
  const supabase = await createSupabaseServerClient();
  if (!supabase) return;

  const { data: post } = await supabase
    .from("posts")
    .select("id, author_id, status")
    .eq("id", postId)
    .single();

  if (!post || post.author_id !== session.userId || post.status !== "pending") {
    return;
  }

  await deleteMemberPostWithMedia(
    {
      postId,
      actorUserId: session.userId,
      actorRole: session.profile.role,
      actorStatus: session.profile.status,
    },
    { userSupabase: supabase }
  );
}

export async function editOwnPendingPostAction(
  postId: string,
  content: string
): Promise<{ error?: string }> {
  const session = await requireActiveMember("/profile");
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Backend not configured." };

  const trimmed = content.trim();
  if (trimmed.length < 5 || trimmed.length > 2500) {
    return {
      error: "Post content must be between 5 and 2500 characters.",
    };
  }

  const { data: post } = await supabase
    .from("posts")
    .select("id, author_id, status")
    .eq("id", postId)
    .single();

  if (!post || post.author_id !== session.userId) {
    return { error: "Not authorized to edit this post." };
  }
  if (post.status !== "pending") {
    return { error: "Only pending posts may be edited before moderation." };
  }

  const { error } = await supabase
    .from("posts")
    .update({ content: trimmed })
    .eq("id", postId)
    .eq("author_id", session.userId)
    .eq("status", "pending");

  if (error) return { error: error.message };

  revalidatePath("/profile");
  return {};
}

export async function deleteOwnPostAction(
  postId: string
): Promise<{ error?: string }> {
  const session = await requireActiveMember("/profile");
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Backend not configured." };

  const res = await deleteMemberPostWithMedia(
    {
      postId,
      actorUserId: session.userId,
      actorRole: session.profile.role,
      actorStatus: session.profile.status,
    },
    { userSupabase: supabase }
  );

  if (res.error) return { error: res.error };

  revalidatePath("/profile");
  revalidatePath("/community");
  revalidatePath("/gallery");
  updateTag("gallery");
  updateTag("public-highlights");
  return {};
}

export async function toggleReactionAction(
  postId: string
): Promise<{ reacted?: boolean; error?: string }> {
  const session = await requireActiveMember("/community");
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Backend not configured." };

  const { data: existing } = await supabase
    .from("reactions")
    .select("id")
    .eq("post_id", postId)
    .eq("profile_id", session.userId)
    .maybeSingle();

  if (existing) {
    await supabase.from("reactions").delete().eq("id", existing.id);
    revalidatePath("/community");
    return { reacted: false };
  }

  const { error } = await supabase.from("reactions").insert({
    post_id: postId,
    profile_id: session.userId,
  });

  if (error) {
    return { error: "Unable to record appreciation right now." };
  }

  revalidatePath("/community");
  return { reacted: true };
}

export async function addCommentAction(
  postId: string,
  content: string
): Promise<{ error?: string }> {
  const session = await requireActiveMember("/community");
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Backend not configured." };

  const parsed = commentSchema.safeParse({ postId, content });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid comment." };
  }

  const { error } = await supabase.from("comments").insert({
    post_id: parsed.data.postId,
    author_id: session.userId,
    content: parsed.data.content,
    status: "approved",
  });

  if (error) {
    return { error: "Unable to post comment right now." };
  }

  // Notify post author when someone else comments
  if (hasSupabaseServiceRole()) {
    const admin = createSupabaseAdminClient();
    const { data: post } = await admin
      .from("posts")
      .select("author_id")
      .eq("id", parsed.data.postId)
      .single();

    if (post && post.author_id !== session.userId) {
      await admin.from("notifications").insert({
        recipient_id: post.author_id,
        type: "new_comment",
        title: "New comment on your community reflection",
        body: `${session.profile.display_name} commented on your post.`,
        link_url: `/community/post/${parsed.data.postId}`,
      });
    }
  }

  revalidatePath("/community");
  return {};
}

export async function editCommentAction(
  commentId: string,
  content: string
): Promise<{ error?: string }> {
  const session = await requireActiveMember("/community");
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Backend not configured." };

  const trimmed = content.trim();
  if (trimmed.length < 1 || trimmed.length > 1000) {
    return { error: "Comment must be between 1 and 1000 characters." };
  }

  const { data: comment } = await supabase
    .from("comments")
    .select("id, author_id")
    .eq("id", commentId)
    .single();

  if (!comment || comment.author_id !== session.userId) {
    return { error: "Not authorized to edit this comment." };
  }

  const { error } = await supabase
    .from("comments")
    .update({ content: trimmed })
    .eq("id", commentId)
    .eq("author_id", session.userId);

  if (error) return { error: error.message };

  revalidatePath("/community");
  return {};
}

export async function deleteCommentAction(
  commentId: string
): Promise<{ error?: string }> {
  const session = await requireActiveMember("/community");
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Backend not configured." };

  const isMod = ["moderator", "super_admin"].includes(session.profile.role);

  const { data: comment } = await supabase
    .from("comments")
    .select("id, author_id")
    .eq("id", commentId)
    .single();

  if (!comment) return { error: "Comment not found." };
  if (comment.author_id !== session.userId && !isMod) {
    return { error: "Not authorized to remove this comment." };
  }

  const { error } = await supabase
    .from("comments")
    .delete()
    .eq("id", commentId);

  if (error) return { error: "Could not delete comment." };

  revalidatePath("/community");
  return {};
}

export async function submitReportAction(input: {
  targetType: "post" | "comment";
  targetId: string;
  reasonCategory: string;
  details?: string;
}): Promise<{ error?: string }> {
  const session = await requireActiveMember("/community");
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Backend not configured." };

  const parsed = reportSchema.safeParse(input);
  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "Invalid report submission.",
    };
  }

  const { error } = await supabase.from("reports").insert({
    reporter_id: session.userId,
    target_type: parsed.data.targetType,
    post_id: parsed.data.targetType === "post" ? parsed.data.targetId : null,
    comment_id:
      parsed.data.targetType === "comment" ? parsed.data.targetId : null,
    reason_category: parsed.data.reasonCategory,
    details: parsed.data.details || null,
  });

  if (error) {
    return { error: "Could not submit report. Please try again." };
  }

  return {};
}

export async function toggleChapterMembershipAction(
  chapterId: string
): Promise<{ joined?: boolean; error?: string }> {
  const session = await requireActiveMember("/settings");
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Backend not configured." };

  const { data: existing } = await supabase
    .from("chapter_members")
    .select("id")
    .eq("chapter_id", chapterId)
    .eq("profile_id", session.userId)
    .maybeSingle();

  if (existing) {
    const { error: leaveErr } = await supabase
      .from("chapter_members")
      .delete()
      .eq("id", existing.id);
    if (leaveErr) {
      return { error: leaveErr.message };
    }
    revalidatePath("/community");
    revalidatePath("/settings");
    revalidatePath("/profile");
    revalidatePath("/masjids");
    revalidatePath("/chapters");
    revalidatePath("/join");
    return { joined: false };
  }

  return {
    error:
      "Joining a Masjid requires approval. Please submit a request from the Masjid page or Join page.",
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

export async function submitMasjidRegistrationAction(input: {
  masjidName: string;
  area: string;
  district: string;
  address?: string;
  landmark?: string;
  description?: string;
  representativeName: string;
  representativePhone: string;
  representativeEmail: string;
  authorizationConfirmed: boolean;
}): Promise<{ chapterId?: string; error?: string }> {
  const session = await requireActiveMember("/masjids/register");
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { error: "Backend is not configured." };
  }

  const parsed = masjidRegistrationSchema.safeParse(input);
  if (!parsed.success) {
    return {
      error:
        parsed.error.issues[0]?.message ??
        "Please check all required Masjid registration fields.",
    };
  }

  const normalizedName = normalizeLocationText(parsed.data.masjidName);
  const normalizedDistrict = normalizeLocationText(parsed.data.district);
  const normalizedArea = normalizeLocationText(parsed.data.area);

  // Prevent duplicate pending/approved/suspended Masjid registrations in same district + area
  const dbReader = hasSupabaseServiceRole()
    ? createSupabaseAdminClient()
    : supabase;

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
    };
  }

  // Generate unique slug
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

  // Insert Masjid listing as strictly 'pending' — cannot self-approve
  const { data: createdChapter, error: chapErr } = await supabase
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
      submitted_by: session.userId,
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
    };
  }

  const { error: detailsErr } = await supabase
    .from("masjid_registration_details")
    .insert({
      chapter_id: createdChapter.id,
      submitted_by: session.userId,
      representative_name: parsed.data.representativeName,
      representative_phone: parsed.data.representativePhone,
      representative_email: parsed.data.representativeEmail,
      authorization_confirmed: true,
    });

  if (detailsErr) {
    // Clean up orphaned pending chapter if private rep details insert failed
    const dbCleaner = hasSupabaseServiceRole()
      ? createSupabaseAdminClient()
      : supabase;
    await dbCleaner.from("chapters").delete().eq("id", createdChapter.id);
    return {
      error:
        detailsErr.message ||
        "Could not save representative details. Please verify the Masjid migration is applied.",
    };
  }

  revalidatePath("/admin/masjids");
  revalidatePath("/admin");
  revalidatePath("/masjids");
  revalidatePath("/settings");
  return { chapterId: createdChapter.id as string };
}

export async function cancelJoinRequestAction(
  requestId: string
): Promise<{ error?: string }> {
  const session = await requireActiveMember("/settings");
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Backend not configured." };

  const { data: reqRow } = await supabase
    .from("join_requests")
    .select("id, applicant_id, status")
    .eq("id", requestId)
    .maybeSingle();

  if (!reqRow || reqRow.applicant_id !== session.userId) {
    return { error: "Membership request not found." };
  }
  if (reqRow.status !== "pending") {
    return { error: "Only pending membership requests can be cancelled." };
  }

  const { error } = await supabase
    .from("join_requests")
    .delete()
    .eq("id", requestId)
    .eq("applicant_id", session.userId)
    .eq("status", "pending");

  if (error) return { error: error.message };

  revalidatePath("/settings");
  revalidatePath("/join");
  revalidatePath("/masjids");
  revalidatePath("/admin/masjids");
  revalidatePath("/admin");
  return {};
}

export async function updateProfileSettingsAction(
  _prev: { error?: string; success?: string },
  formData: FormData
): Promise<{ error?: string; success?: string }> {
  const session = await requireActiveMember("/settings");
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Backend not configured." };

  const displayName = formData.get("displayName")?.toString().trim() ?? "";
  const district = formData.get("district")?.toString().trim() ?? "";
  const area = formData.get("area")?.toString().trim() ?? "";
  const bio = formData.get("bio")?.toString().trim() ?? "";

  if (displayName.length < 2 || displayName.length > 60) {
    return { error: "Display name must be between 2 and 60 characters." };
  }
  if (
    district &&
    !KASHMIR_DISTRICTS.includes(district as (typeof KASHMIR_DISTRICTS)[number])
  ) {
    return { error: "Please select a valid Kashmir district." };
  }

  const { error } = await supabase
    .from("profiles")
    .update({
      display_name: displayName,
      district: district || null,
      area: area || null,
      bio: bio.slice(0, 400) || null,
    })
    .eq("id", session.userId);

  if (error) {
    return { error: error.message };
  }

  revalidatePath("/profile");
  revalidatePath("/settings");
  return { success: "Your profile settings have been updated." };
}

export async function markNotificationReadAction(
  notificationId: string
): Promise<{ error?: string }> {
  const session = await requireActiveMember("/notifications");
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Backend not configured." };

  const { data: updatedPersonal, error } = await supabase
    .from("notifications")
    .update({ is_read: true })
    .eq("id", notificationId)
    .eq("recipient_id", session.userId)
    .select("id");

  if (error) {
    return { error: error.message };
  }

  if (!updatedPersonal || updatedPersonal.length === 0) {
    const { error: readErr } = await supabase
      .from("broadcast_notification_reads")
      .upsert(
        {
          broadcast_id: notificationId,
          profile_id: session.userId,
        },
        { onConflict: "broadcast_id,profile_id", ignoreDuplicates: true }
      );
    if (readErr && !readErr.message.includes("broadcast_notification_reads")) {
      return { error: readErr.message };
    }
  }

  revalidatePath("/notifications");
  return {};
}

export async function markAllNotificationsReadAction(): Promise<{
  error?: string;
}> {
  const session = await requireActiveMember("/notifications");
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Backend not configured." };

  const rpcRes = await supabase.rpc("mark_all_notifications_read");
  if (rpcRes.error) {
    const { error } = await supabase
      .from("notifications")
      .update({ is_read: true })
      .eq("recipient_id", session.userId)
      .eq("is_read", false);

    if (error) {
      return { error: error.message };
    }
  }

  revalidatePath("/notifications");
  return {};
}
