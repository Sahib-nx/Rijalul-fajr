import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { hasSupabaseServiceRole } from "@/lib/supabase/env";
import { moderatePostWithMedia } from "@/lib/media/post-moderation-service";
import { schedulePushOutboxFlush } from "@/lib/push/expo-push-service";
import type {
  AccountStatus,
  JoinRequestStatus,
  NotificationType,
  ReportStatus,
  UserRole,
} from "@/lib/types/database";

export interface AdminActor {
  userId: string;
  role: UserRole;
  status: AccountStatus;
  supabase: SupabaseClient;
}

export interface AdminMutationResult<T = Record<string, never>> {
  error?: string;
  statusCode?: number;
  data?: T;
}

async function writeModerationLog(
  supabase: SupabaseClient,
  params: {
    actorId: string;
    action: string;
    targetTable: string;
    targetId: string;
    reason?: string | null;
    metadata?: Record<string, unknown>;
  }
) {
  await supabase.from("moderation_logs").insert({
    actor_id: params.actorId,
    action: params.action,
    target_table: params.targetTable,
    target_id: params.targetId,
    reason: params.reason ?? null,
    metadata: params.metadata ?? {},
  });
}

async function sendNotifications(params: {
  recipientIds: string[];
  type: NotificationType;
  title: string;
  body: string;
  linkUrl?: string | null;
}) {
  if (!hasSupabaseServiceRole()) return;
  const uniqueIds = [...new Set(params.recipientIds.filter(Boolean))];
  if (uniqueIds.length === 0) return;

  try {
    const admin = createSupabaseAdminClient();
    const rows = uniqueIds.map((recipientId) => ({
      recipient_id: recipientId,
      type: params.type,
      title: params.title,
      body: params.body,
      link_url: params.linkUrl ?? null,
    }));

    const chunkSize = 200;
    for (let i = 0; i < rows.length; i += chunkSize) {
      await admin.from("notifications").insert(rows.slice(i, i + chunkSize));
    }
    schedulePushOutboxFlush();
  } catch (err) {
    console.error("Failed to dispatch admin notifications:", err);
  }
}

async function sendBroadcastNotification(
  supabase: SupabaseClient,
  params: {
    chapterId?: string | null;
    type: NotificationType;
    title: string;
    body: string;
    linkUrl?: string | null;
    createdBy: string;
  }
): Promise<boolean> {
  try {
    const db = hasSupabaseServiceRole() ? createSupabaseAdminClient() : supabase;
    const { error } = await db.from("broadcast_notifications").insert({
      chapter_id: params.chapterId ?? null,
      type: params.type,
      title: params.title,
      body: params.body,
      link_url: params.linkUrl ?? null,
      created_by: params.createdBy,
    });
    if (!error) {
      schedulePushOutboxFlush();
    }
    return !error;
  } catch {
    return false;
  }
}

function assertStaffRole(
  actor: AdminActor,
  allowedRoles: readonly UserRole[]
): AdminMutationResult | null {
  if (!actor.userId || actor.status !== "active") {
    return {
      error: "Active staff account required.",
      statusCode: 403,
    };
  }
  if (!allowedRoles.includes(actor.role)) {
    return {
      error: "You do not have permission to perform this administrative action.",
      statusCode: 403,
    };
  }
  return null;
}

export async function updateMemberRoleAdminService(
  actor: AdminActor,
  input: { memberId: string; newRole: UserRole }
): Promise<AdminMutationResult> {
  const denied = assertStaffRole(actor, ["super_admin"]);
  if (denied) return denied;

  if (input.memberId === actor.userId && input.newRole !== "super_admin") {
    return {
      error: "You cannot demote your own Super Admin account.",
      statusCode: 400,
    };
  }

  const { error } = await actor.supabase
    .from("profiles")
    .update({ role: input.newRole })
    .eq("id", input.memberId);

  if (error) return { error: error.message, statusCode: 400 };

  await writeModerationLog(actor.supabase, {
    actorId: actor.userId,
    action: "member_role_updated",
    targetTable: "profiles",
    targetId: input.memberId,
    metadata: { newRole: input.newRole },
  });

  if (input.memberId !== actor.userId) {
    await sendNotifications({
      recipientIds: [input.memberId],
      type: "system",
      title: "Account role updated",
      body: `Your community role has been updated to ${input.newRole.replace("_", " ")}.`,
      linkUrl: "/profile",
    });
  }

  return {};
}

export async function updateMemberStatusAdminService(
  actor: AdminActor,
  input: { memberId: string; newStatus: AccountStatus; reason?: string }
): Promise<AdminMutationResult> {
  const denied = assertStaffRole(actor, ["super_admin"]);
  if (denied) return denied;

  if (input.memberId === actor.userId && input.newStatus === "suspended") {
    return {
      error: "You cannot suspend your own account.",
      statusCode: 400,
    };
  }

  const { error } = await actor.supabase
    .from("profiles")
    .update({ status: input.newStatus })
    .eq("id", input.memberId);

  if (error) return { error: error.message, statusCode: 400 };

  await writeModerationLog(actor.supabase, {
    actorId: actor.userId,
    action: `member_status_${input.newStatus}`,
    targetTable: "profiles",
    targetId: input.memberId,
    reason: input.reason,
  });

  if (input.newStatus === "active" && input.memberId !== actor.userId) {
    await sendNotifications({
      recipientIds: [input.memberId],
      type: "system",
      title: "Your account is now active",
      body: "You can now participate in local Masjids, community discussions, and events.",
      linkUrl: "/profile",
    });
  }

  return {};
}

export async function reviewMasjidRegistrationAdminService(
  actor: AdminActor,
  input: {
    chapterId: string;
    decision: "approved" | "rejected";
    reviewNote?: string;
    assignSubmitterAsCoordinator?: boolean;
  }
): Promise<AdminMutationResult> {
  const denied = assertStaffRole(actor, ["moderator", "super_admin"]);
  if (denied) return denied;

  const { data: masjid, error: fetchErr } = await actor.supabase
    .from("chapters")
    .select("id, name, slug, area, district, status, submitted_by, coordinator_id")
    .eq("id", input.chapterId)
    .single();

  if (fetchErr || !masjid) {
    return { error: "Masjid registration request not found.", statusCode: 404 };
  }

  const trimmedNote = input.reviewNote?.trim() || "";
  if (input.decision === "rejected" && trimmedNote.length < 3) {
    return {
      error:
        "Please provide a brief rejection reason for internal review records.",
      statusCode: 400,
    };
  }

  const nextStatus = input.decision === "approved" ? "active" : "rejected";
  const nowIso = new Date().toISOString();
  const submittedBy = (masjid.submitted_by as string | null) ?? null;

  const canAssignCoord =
    input.decision === "approved" &&
    Boolean(input.assignSubmitterAsCoordinator) &&
    actor.role === "super_admin" &&
    Boolean(submittedBy);

  const { error: updErr } = await actor.supabase
    .from("chapters")
    .update({
      status: nextStatus,
      reviewed_by: actor.userId,
      reviewed_at: nowIso,
      rejection_reason: input.decision === "rejected" ? trimmedNote : null,
      legacy_needs_review: false,
      ...(canAssignCoord ? { coordinator_id: submittedBy } : {}),
    })
    .eq("id", input.chapterId);

  if (updErr) return { error: updErr.message, statusCode: 400 };

  const dbWriter = hasSupabaseServiceRole()
    ? createSupabaseAdminClient()
    : actor.supabase;

  if (input.decision === "approved" && submittedBy) {
    if (canAssignCoord) {
      await dbWriter
        .from("profiles")
        .update({ role: "chapter_coordinator" })
        .eq("id", submittedBy)
        .eq("role", "member");
    }

    const { data: existingMem } = await dbWriter
      .from("chapter_members")
      .select("chapter_id")
      .eq("profile_id", submittedBy);

    if ((existingMem ?? []).length === 0) {
      await dbWriter.from("chapter_members").upsert(
        {
          chapter_id: masjid.id,
          profile_id: submittedBy,
        },
        { onConflict: "chapter_id,profile_id", ignoreDuplicates: true }
      );
    }
  }

  if (submittedBy && hasSupabaseServiceRole()) {
    const admin = createSupabaseAdminClient();
    const title =
      input.decision === "approved"
        ? "Masjid registration approved"
        : "Masjid registration rejected";
    const body =
      input.decision === "approved"
        ? `${masjid.name as string} (${masjid.area as string}, ${masjid.district as string}) is now approved and listed in the Masjids directory.`
        : `Your registration for ${masjid.name as string} was not approved.${trimmedNote ? ` Reason: ${trimmedNote}` : ""}`;
    const linkUrl =
      input.decision === "approved"
        ? `/masjids/${masjid.slug as string}`
        : "/settings#masjids";

    await admin.from("notifications").insert({
      recipient_id: submittedBy,
      type: "system",
      title,
      body,
      link_url: linkUrl,
    });
    schedulePushOutboxFlush();
  }

  await writeModerationLog(actor.supabase, {
    actorId: actor.userId,
    action: `masjid_registration_${input.decision}`,
    targetTable: "chapters",
    targetId: input.chapterId,
    reason: trimmedNote || null,
    metadata: {
      name: masjid.name,
      district: masjid.district,
      area: masjid.area,
    },
  });

  return {};
}

export async function reviewJoinRequestAdminService(
  actor: AdminActor,
  input: {
    requestId: string;
    decision: JoinRequestStatus;
    reviewNote?: string;
  }
): Promise<{ error?: string; statusCode?: number; autoEnrolled?: boolean }> {
  const denied = assertStaffRole(actor, ["moderator", "super_admin"]);
  if (denied) return denied;

  const { data: req, error: fetchErr } = await actor.supabase
    .from("join_requests")
    .select(
      "id, applicant_id, request_type, chapter_id, proposed_chapter_name, status"
    )
    .eq("id", input.requestId)
    .single();

  if (fetchErr || !req) {
    return { error: "Request not found.", statusCode: 404 };
  }

  if (req.status !== "pending") {
    return { error: "This request has already been reviewed.", statusCode: 409 };
  }

  const trimmedNote = input.reviewNote?.trim() || null;
  const applicantId = (req.applicant_id as string | null) ?? null;

  const dbWriter = hasSupabaseServiceRole()
    ? createSupabaseAdminClient()
    : actor.supabase;

  let chapterInfo: {
    id: string;
    name: string;
    slug: string;
    status: string;
  } | null = null;

  if (req.chapter_id) {
    const { data: chap } = await actor.supabase
      .from("chapters")
      .select("id, name, slug, status")
      .eq("id", req.chapter_id)
      .maybeSingle();
    if (chap) {
      chapterInfo = {
        id: chap.id as string,
        name: chap.name as string,
        slug: chap.slug as string,
        status: chap.status as string,
      };
    }
  }

  let canEnrollInChapter = false;
  if (
    input.decision === "approved" &&
    applicantId &&
    req.chapter_id &&
    req.request_type !== "new_chapter"
  ) {
    if (!chapterInfo || chapterInfo.status !== "active") {
      return {
        error:
          "Cannot approve Masjid membership because the target Masjid is not approved/active.",
        statusCode: 400,
      };
    }

    const { data: existingMemberships } = await dbWriter
      .from("chapter_members")
      .select("chapter_id")
      .eq("profile_id", applicantId);

    const hasOtherChapter = (existingMemberships ?? []).some(
      (m) => m.chapter_id !== req.chapter_id
    );

    if (hasOtherChapter) {
      if (req.request_type === "general_member") {
        return {
          error:
            "This user is already a member of another Masjid (one Masjid per member). They must leave their current Masjid before joining a new one.",
          statusCode: 409,
        };
      }
      canEnrollInChapter = false;
    } else {
      canEnrollInChapter = true;
    }
  }

  const { error } = await actor.supabase
    .from("join_requests")
    .update({
      status: input.decision,
      reviewed_by: actor.userId,
      review_note: trimmedNote,
      reviewed_at: new Date().toISOString(),
    })
    .eq("id", input.requestId);

  if (error) return { error: error.message, statusCode: 400 };

  let autoEnrolled = false;
  if (canEnrollInChapter && applicantId && req.chapter_id) {
    const { error: enrollErr } = await dbWriter.from("chapter_members").upsert(
      {
        chapter_id: req.chapter_id,
        profile_id: applicantId,
      },
      { onConflict: "chapter_id,profile_id", ignoreDuplicates: true }
    );
    if (enrollErr) {
      return {
        error: `Request approved, but auto-enrolment failed: ${enrollErr.message}`,
        statusCode: 500,
      };
    }
    autoEnrolled = true;
  }

  if (applicantId && hasSupabaseServiceRole()) {
    const admin = createSupabaseAdminClient();
    let title = "Update on your Masjid request";
    let body = "Your request status has been updated.";
    let linkUrl = "/settings#applications";

    if (input.decision === "approved") {
      if (autoEnrolled && chapterInfo) {
        title = "Masjid membership approved";
        body = `Your join Masjid request was approved, and you are now a member of ${chapterInfo.name}.${trimmedNote ? ` Note: ${trimmedNote}` : ""}`;
        linkUrl = `/masjids/${chapterInfo.slug}`;
      } else if (req.request_type === "new_chapter") {
        title = "Masjid registration approved";
        body = `Your request regarding ${
          (req.proposed_chapter_name as string | null) ?? "your local Masjid"
        } has been approved.${trimmedNote ? ` Note: ${trimmedNote}` : ""}`;
      } else {
        title = "Masjid request approved";
        body = `Your application has been approved.${trimmedNote ? ` Note: ${trimmedNote}` : ""}`;
      }
    } else if (req.request_type === "general_member" && chapterInfo) {
      title = "Join Masjid request not approved";
      body = trimmedNote
        ? `Your request to join ${chapterInfo.name} was not approved. Reason: ${trimmedNote}`
        : `Your request to join ${chapterInfo.name} was not approved. Please check Settings or contact us for guidance.`;
    } else if (req.request_type === "new_chapter") {
      const proposedChapterName =
        (req.proposed_chapter_name as string | null) ?? "a local Masjid";
      title = "Masjid registration rejected";
      body = trimmedNote
        ? `Your request regarding ${proposedChapterName} was not approved. Reason: ${trimmedNote}`
        : `Your request regarding ${proposedChapterName} was not approved. Please check Settings or contact us for guidance.`;
    } else {
      title = "Application update";
      body = trimmedNote
        ? `Your membership application was not approved. Reason: ${trimmedNote}`
        : "Your membership application was not approved. Please check Settings or contact us for guidance.";
    }

    await admin.from("notifications").insert({
      recipient_id: applicantId,
      type: "system",
      title,
      body,
      link_url: linkUrl,
    });
    schedulePushOutboxFlush();
  }

  await writeModerationLog(actor.supabase, {
    actorId: actor.userId,
    action: `join_request_${input.decision}`,
    targetTable: "join_requests",
    targetId: input.requestId,
    reason: trimmedNote,
    metadata: {
      autoEnrolled,
      chapterId: req.chapter_id ?? null,
    },
  });

  return { autoEnrolled };
}

export async function toggleChapterStatusAdminService(
  actor: AdminActor,
  input: { chapterId: string; status: "active" | "suspended" | "inactive" }
): Promise<AdminMutationResult> {
  const denied = assertStaffRole(actor, ["moderator", "super_admin"]);
  if (denied) return denied;

  const targetStatus = input.status === "inactive" ? "suspended" : input.status;

  const { data: chapterInfo } = await actor.supabase
    .from("chapters")
    .select("name, slug, coordinator_id, status")
    .eq("id", input.chapterId)
    .maybeSingle();

  const { error } = await actor.supabase
    .from("chapters")
    .update({
      status: targetStatus,
      reviewed_by: actor.userId,
      reviewed_at: new Date().toISOString(),
    })
    .eq("id", input.chapterId);

  if (error) return { error: error.message, statusCode: 400 };

  await writeModerationLog(actor.supabase, {
    actorId: actor.userId,
    action: `masjid_${targetStatus}`,
    targetTable: "chapters",
    targetId: input.chapterId,
  });

  if (
    chapterInfo?.coordinator_id &&
    chapterInfo.coordinator_id !== actor.userId &&
    chapterInfo.status !== targetStatus
  ) {
    await sendNotifications({
      recipientIds: [chapterInfo.coordinator_id as string],
      type: "system",
      title:
        targetStatus === "active"
          ? `Masjid reactivated: ${chapterInfo.name as string}`
          : `Masjid status updated: ${chapterInfo.name as string}`,
      body:
        targetStatus === "active"
          ? "Your Masjid chapter has been reactivated by administrators."
          : "Your Masjid chapter has been temporarily suspended by administrators.",
      linkUrl:
        targetStatus === "active" && chapterInfo.slug
          ? `/chapters/${chapterInfo.slug as string}`
          : "/notifications",
    });
  }

  return {};
}

export async function publishChapterAnnouncementAdminService(
  actor: AdminActor,
  input: { chapterId: string; content: string }
): Promise<AdminMutationResult> {
  const denied = assertStaffRole(actor, [
    "chapter_coordinator",
    "moderator",
    "super_admin",
  ]);
  if (denied) return denied;

  const trimmed = input.content.trim();
  if (trimmed.length < 5 || trimmed.length > 2500) {
    return {
      error: "Announcement must be between 5 and 2500 characters.",
      statusCode: 400,
    };
  }

  const { data: chapInfo } = await actor.supabase
    .from("chapters")
    .select("coordinator_id, name, slug")
    .eq("id", input.chapterId)
    .single();

  if (actor.role === "chapter_coordinator") {
    if (!chapInfo || chapInfo.coordinator_id !== actor.userId) {
      return {
        error: "You may only post announcements for your assigned Masjid.",
        statusCode: 403,
      };
    }
  }

  const { data, error } = await actor.supabase
    .from("posts")
    .insert({
      author_id: actor.userId,
      chapter_id: input.chapterId,
      content: trimmed,
      activity_category: "community_announcement",
      status: "approved",
      moderated_by: actor.userId,
      moderated_at: new Date().toISOString(),
      published_at: new Date().toISOString(),
    })
    .select("id")
    .single();

  if (error || !data) {
    return {
      error: error?.message ?? "Failed to publish announcement.",
      statusCode: 400,
    };
  }

  await writeModerationLog(actor.supabase, {
    actorId: actor.userId,
    action: "masjid_announcement_published",
    targetTable: "posts",
    targetId: data.id as string,
    metadata: { chapterId: input.chapterId },
  });

  if (hasSupabaseServiceRole() && chapInfo) {
    const title = `Masjid Announcement · ${chapInfo.name as string}`;
    const body = trimmed.length > 140 ? `${trimmed.slice(0, 137)}...` : trimmed;
    const linkUrl = `/community/${chapInfo.slug as string}`;

    const broadcasted = await sendBroadcastNotification(actor.supabase, {
      chapterId: input.chapterId,
      type: "chapter_announcement",
      title,
      body,
      linkUrl,
      createdBy: actor.userId,
    });

    if (!broadcasted) {
      const admin = createSupabaseAdminClient();
      const { data: members } = await admin
        .from("chapter_members")
        .select("profile_id")
        .eq("chapter_id", input.chapterId);
      const recipientIds = (members ?? [])
        .map((m) => m.profile_id as string)
        .filter((id) => id !== actor.userId);

      await sendNotifications({
        recipientIds,
        type: "chapter_announcement",
        title,
        body,
        linkUrl,
      });
    }
  }

  return {};
}

export async function removeChapterAnnouncementAdminService(
  actor: AdminActor,
  input: { postId: string; chapterId: string }
): Promise<AdminMutationResult> {
  const denied = assertStaffRole(actor, [
    "chapter_coordinator",
    "moderator",
    "super_admin",
  ]);
  if (denied) return denied;

  if (actor.role === "chapter_coordinator") {
    const { data: chap } = await actor.supabase
      .from("chapters")
      .select("coordinator_id")
      .eq("id", input.chapterId)
      .single();
    if (!chap || chap.coordinator_id !== actor.userId) {
      return {
        error: "You may only manage announcements for your assigned Masjid.",
        statusCode: 403,
      };
    }
  }

  const { error } = await actor.supabase
    .from("posts")
    .update({ status: "removed" })
    .eq("id", input.postId)
    .eq("chapter_id", input.chapterId)
    .eq("activity_category", "community_announcement");

  if (error) return { error: error.message, statusCode: 400 };

  await writeModerationLog(actor.supabase, {
    actorId: actor.userId,
    action: "masjid_announcement_removed",
    targetTable: "posts",
    targetId: input.postId,
  });

  return {};
}

export async function moderatePostAdminService(
  actor: AdminActor,
  input: {
    postId: string;
    decision: "approved" | "rejected" | "removed";
    reason?: string;
  }
): Promise<AdminMutationResult<{ warning?: string }>> {
  const denied = assertStaffRole(actor, ["moderator", "super_admin"]);
  if (denied) return denied;

  const modRes = await moderatePostWithMedia(
    {
      postId: input.postId,
      decision: input.decision,
      reason: input.reason,
      moderatorId: actor.userId,
      moderatorRole: actor.role,
      moderatorStatus: actor.status,
    },
    { userSupabase: actor.supabase }
  );

  if (modRes.error) {
    return { error: modRes.error, statusCode: 400 };
  }

  if (modRes.authorId && hasSupabaseServiceRole()) {
    const admin = createSupabaseAdminClient();
    await admin.from("notifications").insert({
      recipient_id: modRes.authorId,
      type: input.decision === "approved" ? "post_approved" : "post_rejected",
      title:
        input.decision === "approved"
          ? "Your community post has been approved"
          : input.decision === "rejected"
          ? "Your community post has been rejected"
          : "Your community post was removed by moderators",
      body:
        input.decision === "approved"
          ? "Your reflection is now visible in the community feed."
          : input.decision === "rejected"
          ? input.reason
            ? `Your submission was rejected. Reason: ${input.reason}`
            : "Your submission was rejected following moderation review. Please review our community and safeguarding guidelines."
          : input.reason
          ? `Your post was removed by moderators. Reason: ${input.reason}`
          : "Your post was removed following moderation review. Please review our community and safeguarding guidelines.",
      link_url: input.decision === "approved" ? "/community" : "/profile",
    });
    schedulePushOutboxFlush();
  }

  if (!(input.decision === "approved" && modRes.approvedViaRpc)) {
    await writeModerationLog(actor.supabase, {
      actorId: actor.userId,
      action: `post_${input.decision}`,
      targetTable: "posts",
      targetId: input.postId,
      reason: input.reason,
    });
  }

  return { data: modRes.warning ? { warning: modRes.warning } : undefined };
}

export async function resolveReportAdminService(
  actor: AdminActor,
  input: {
    reportId: string;
    status: ReportStatus;
    resolutionNote: string;
    removeTargetContent?: boolean;
  }
): Promise<AdminMutationResult> {
  const denied = assertStaffRole(actor, ["moderator", "super_admin"]);
  if (denied) return denied;

  const { data: report } = await actor.supabase
    .from("reports")
    .select("*")
    .eq("id", input.reportId)
    .single();

  if (!report) return { error: "Report not found.", statusCode: 404 };

  if (input.removeTargetContent) {
    if (report.target_type === "post" && report.post_id) {
      const modRes = await moderatePostAdminService(actor, {
        postId: report.post_id as string,
        decision: "removed",
        reason:
          input.resolutionNote || "Removed following community report.",
      });
      if (modRes.error) {
        return {
          error: `Could not remove reported post: ${modRes.error}`,
          statusCode: 400,
        };
      }
    } else if (report.target_type === "comment" && report.comment_id) {
      const { data: removedComment, error: commentErr } = await actor.supabase
        .from("comments")
        .update({ status: "removed" })
        .eq("id", report.comment_id)
        .select("author_id, post_id")
        .maybeSingle();
      if (commentErr) {
        return {
          error: `Could not remove reported comment: ${commentErr.message}`,
          statusCode: 400,
        };
      }
      if (
        removedComment?.author_id &&
        removedComment.author_id !== actor.userId
      ) {
        await sendNotifications({
          recipientIds: [removedComment.author_id as string],
          type: "post_rejected",
          title: "Your community comment was removed",
          body: input.resolutionNote?.trim()
            ? `Moderator note: ${input.resolutionNote.trim()}`
            : "Your comment was removed following a community report review.",
          linkUrl: removedComment.post_id
            ? `/community/post/${removedComment.post_id as string}`
            : "/community",
        });
      }
    }
  }

  const { error } = await actor.supabase
    .from("reports")
    .update({
      status: input.status,
      resolved_by: actor.userId,
      resolution_note: input.resolutionNote || null,
      resolved_at: new Date().toISOString(),
    })
    .eq("id", input.reportId);

  if (error) return { error: error.message, statusCode: 400 };

  await writeModerationLog(actor.supabase, {
    actorId: actor.userId,
    action: `report_${input.status}`,
    targetTable: "reports",
    targetId: input.reportId,
    reason: input.resolutionNote,
    metadata: { removeTargetContent: Boolean(input.removeTargetContent) },
  });

  if (
    (input.status === "resolved" || input.status === "dismissed") &&
    report.reporter_id &&
    report.reporter_id !== actor.userId
  ) {
    await sendNotifications({
      recipientIds: [report.reporter_id as string],
      type: "system",
      title: `Your community report was ${input.status}`,
      body: input.resolutionNote?.trim()
        ? `Moderator update: ${input.resolutionNote.trim()}`
        : "Thank you for helping safeguard Rijāl al-Fajr Kashmir. Moderators have completed reviewing your report.",
      linkUrl: "/community",
    });
  }

  return {};
}
