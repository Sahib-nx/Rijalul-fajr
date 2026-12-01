"use server";

import { revalidatePath, updateTag } from "next/cache";
import { headers } from "next/headers";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { hasSupabaseServiceRole } from "@/lib/supabase/env";
import { requireRole } from "@/lib/auth/session";
import {
  chapterSchema,
  eventReminderSchema,
  eventSchema,
  resourceSchema,
} from "@/lib/validations/schemas";
import { moderatePostWithMedia } from "@/lib/media/post-moderation-service";
import {
  deleteCuratedEvent,
  upsertCuratedEvent,
} from "@/lib/media/curated-media-service";
import {
  retryContactAdminEmailService,
  sendContactReplyService,
  toggleContactMessageReadService,
} from "@/lib/contact/contact-service";
import type {
  AccountStatus,
  ContactMessageReply,
  JoinRequestStatus,
  NotificationType,
  ReportStatus,
  UserRole,
} from "@/lib/types/database";

async function writeModerationLog(params: {
  actorId: string;
  action: string;
  targetTable: string;
  targetId: string;
  reason?: string | null;
  metadata?: Record<string, unknown>;
}) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return;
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
  } catch (err) {
    console.error("Failed to dispatch notifications:", err);
  }
}

async function sendBroadcastNotification(params: {
  chapterId?: string | null;
  type: NotificationType;
  title: string;
  body: string;
  linkUrl?: string | null;
  createdBy: string;
}): Promise<boolean> {
  try {
    const db = hasSupabaseServiceRole()
      ? createSupabaseAdminClient()
      : await createSupabaseServerClient();
    if (!db) return false;
    const { error } = await db.from("broadcast_notifications").insert({
      chapter_id: params.chapterId ?? null,
      type: params.type,
      title: params.title,
      body: params.body,
      link_url: params.linkUrl ?? null,
      created_by: params.createdBy,
    });
    return !error;
  } catch {
    return false;
  }
}

async function deleteCuratedAssetByUrl(url: string | null | undefined) {
  if (!url) return;
  const marker = "/storage/v1/object/public/curated-assets/";
  const idx = url.indexOf(marker);
  if (idx === -1) return;
  const objectPath = decodeURIComponent(
    url.slice(idx + marker.length).split("?")[0] ?? ""
  );
  if (!objectPath) return;

  try {
    const db = hasSupabaseServiceRole()
      ? createSupabaseAdminClient()
      : await createSupabaseServerClient();
    if (!db) return;

    // Verify no remaining event cover or resource document references this URL
    const [{ count: eventRefs, error: evErr }, { count: resRefs, error: resErr }] =
      await Promise.all([
        db
          .from("events")
          .select("id", { count: "exact", head: true })
          .eq("cover_image_url", url),
        db
          .from("resources")
          .select("id", { count: "exact", head: true })
          .eq("document_url", url),
      ]);

    if (evErr || resErr || (eventRefs ?? 0) > 0 || (resRefs ?? 0) > 0) {
      return;
    }

    await db.storage.from("curated-assets").remove([objectPath]);
  } catch (err) {
    console.error("Failed to remove curated asset:", err);
  }
}

async function notifyEventLifecycle(params: {
  eventId: string;
  slug: string;
  title: string;
  startsAt: string;
  locationSummary: string;
  chapterId?: string | null;
  actorId: string;
  mode: "published" | "updated" | "cancelled";
}) {
  if (!hasSupabaseServiceRole()) return;
  try {
    const admin = createSupabaseAdminClient();
    let chapterLabel = "";
    if (params.chapterId) {
      const { data: chap } = await admin
        .from("chapters")
        .select("name")
        .eq("id", params.chapterId)
        .maybeSingle();
      if (chap?.name) {
        chapterLabel = ` · ${chap.name as string}`;
      }
    }

    const formattedDate = new Intl.DateTimeFormat("en-IN", {
      day: "numeric",
      month: "short",
      hour: "numeric",
      minute: "2-digit",
      timeZone: "Asia/Kolkata",
    }).format(new Date(params.startsAt));

    if (params.mode === "published") {
      const title = `New event: ${params.title}`;
      const body = `${formattedDate} · ${params.locationSummary}${chapterLabel}`;
      const linkUrl = `/events/${params.slug}`;

      const broadcasted = await sendBroadcastNotification({
        chapterId: null,
        type: "event_update",
        title,
        body,
        linkUrl,
        createdBy: params.actorId,
      });

      if (!broadcasted) {
        const { data: activeProfiles } = await admin
          .from("profiles")
          .select("id")
          .eq("status", "active");

        const recipientIds = (activeProfiles ?? [])
          .map((p) => p.id as string)
          .filter((id) => id !== params.actorId);

        await sendNotifications({
          recipientIds,
          type: "event_update",
          title,
          body,
          linkUrl,
        });
      }
    } else {
      const title =
        params.mode === "cancelled"
          ? `Event cancelled: ${params.title}`
          : `Event schedule updated: ${params.title}`;
      const body =
        params.mode === "cancelled"
          ? `Scheduled for ${formattedDate} at ${params.locationSummary}${chapterLabel} has been cancelled.`
          : `Updated details: ${formattedDate} · ${params.locationSummary}${chapterLabel}.`;
      const linkUrl = `/events/${params.slug}`;

      const broadcasted = await sendBroadcastNotification({
        chapterId: params.chapterId ?? null,
        type: "event_update",
        title,
        body,
        linkUrl,
        createdBy: params.actorId,
      });

      if (broadcasted) {
        if (params.chapterId) {
          const [{ data: registrations }, { data: chapterMembers }] =
            await Promise.all([
              admin
                .from("event_registrations")
                .select("profile_id")
                .eq("event_id", params.eventId)
                .not("profile_id", "is", null),
              admin
                .from("chapter_members")
                .select("profile_id")
                .eq("chapter_id", params.chapterId),
            ]);

          const chapterMemberSet = new Set(
            (chapterMembers ?? []).map((m) => m.profile_id as string)
          );
          const regIds = (registrations ?? [])
            .map((r) => r.profile_id as string)
            .filter(
              (id) => id !== params.actorId && !chapterMemberSet.has(id)
            );

          await sendNotifications({
            recipientIds: regIds,
            type: "event_update",
            title,
            body,
            linkUrl,
          });
        }
      } else {
        const [
          { data: registrations },
          { data: chapterMembers },
          { data: activeProfiles },
        ] = await Promise.all([
          admin
            .from("event_registrations")
            .select("profile_id")
            .eq("event_id", params.eventId)
            .not("profile_id", "is", null),
          params.chapterId
            ? admin
                .from("chapter_members")
                .select("profile_id")
                .eq("chapter_id", params.chapterId)
            : Promise.resolve({ data: [] }),
          !params.chapterId
            ? admin.from("profiles").select("id").eq("status", "active")
            : Promise.resolve({ data: [] }),
        ]);

        const recipientIds = [
          ...(registrations ?? []).map((r) => r.profile_id as string),
          ...(chapterMembers ?? []).map((m) => m.profile_id as string),
          ...(activeProfiles ?? []).map((p) => p.id as string),
        ].filter((id) => id !== params.actorId);

        await sendNotifications({
          recipientIds,
          type: "event_update",
          title,
          body,
          linkUrl,
        });
      }
    }
  } catch (err) {
    console.error("Failed to send event notification:", err);
  }
}

async function notifyPublishedResource(params: {
  title: string;
  summary: string;
  resourceType: string;
  actorId: string;
}) {
  if (!hasSupabaseServiceRole()) return;
  try {
    const typeLabel = params.resourceType.replace(/_/g, " ");
    const shortSummary =
      params.summary.length > 130
        ? `${params.summary.slice(0, 127)}...`
        : params.summary;
    const title = `New resource: ${params.title}`;
    const body = `${typeLabel.charAt(0).toUpperCase() + typeLabel.slice(1)} — ${shortSummary}`;
    const linkUrl = `/resources?type=${encodeURIComponent(params.resourceType)}`;

    const broadcasted = await sendBroadcastNotification({
      chapterId: null,
      type: "system",
      title,
      body,
      linkUrl,
      createdBy: params.actorId,
    });

    if (broadcasted) return;

    const admin = createSupabaseAdminClient();
    const { data: activeProfiles } = await admin
      .from("profiles")
      .select("id")
      .eq("status", "active");

    const recipientIds = (activeProfiles ?? [])
      .map((p) => p.id as string)
      .filter((id) => id !== params.actorId);

    await sendNotifications({
      recipientIds,
      type: "system",
      title,
      body,
      linkUrl,
    });
  } catch (err) {
    console.error("Failed to send resource notification:", err);
  }
}

// -----------------------------------------------------------------------------
// Member Management
// -----------------------------------------------------------------------------
export async function updateMemberRoleAction(
  memberId: string,
  newRole: UserRole
): Promise<{ error?: string }> {
  const session = await requireRole(["super_admin"], "/admin/members");

  if (memberId === session.userId && newRole !== "super_admin") {
    return { error: "You cannot demote your own Super Admin account." };
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Backend not configured." };

  const { error } = await supabase
    .from("profiles")
    .update({ role: newRole })
    .eq("id", memberId);

  if (error) return { error: error.message };

  await writeModerationLog({
    actorId: session.userId,
    action: "member_role_updated",
    targetTable: "profiles",
    targetId: memberId,
    metadata: { newRole },
  });

  if (memberId !== session.userId) {
    await sendNotifications({
      recipientIds: [memberId],
      type: "system",
      title: "Account role updated",
      body: `Your community role has been updated to ${newRole.replace("_", " ")}.`,
      linkUrl: "/profile",
    });
  }

  revalidatePath("/admin/members");
  revalidatePath("/notifications");
  return {};
}

export async function updateMemberStatusAction(
  memberId: string,
  newStatus: AccountStatus,
  reason?: string
): Promise<{ error?: string }> {
  const session = await requireRole(["super_admin"], "/admin/members");

  if (memberId === session.userId && newStatus === "suspended") {
    return { error: "You cannot suspend your own account." };
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Backend not configured." };

  const { error } = await supabase
    .from("profiles")
    .update({ status: newStatus })
    .eq("id", memberId);

  if (error) return { error: error.message };

  await writeModerationLog({
    actorId: session.userId,
    action: `member_status_${newStatus}`,
    targetTable: "profiles",
    targetId: memberId,
    reason,
  });

  if (newStatus === "active" && memberId !== session.userId) {
    await sendNotifications({
      recipientIds: [memberId],
      type: "system",
      title: "Your account is now active",
      body: "You can now participate in local Masjids, community discussions, and events.",
      linkUrl: "/profile",
    });
  }

  revalidatePath("/admin/members");
  revalidatePath("/notifications");
  return {};
}

// -----------------------------------------------------------------------------
// Masjid & Membership Request Management
// -----------------------------------------------------------------------------
export async function upsertChapterAction(input: {
  id?: string;
  name: string;
  slug: string;
  district: string;
  area: string;
  address?: string;
  landmark?: string;
  description?: string;
  approvedContact?: string;
  coordinatorId?: string;
  status: "pending" | "active" | "rejected" | "suspended" | "inactive";
}): Promise<{ error?: string }> {
  const session = await requireRole(
    ["chapter_coordinator", "moderator", "super_admin"],
    "/admin/masjids"
  );
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Backend not configured." };

  // Masjid Coordinators can only update description & approved contact on their assigned active Masjid
  if (session.profile.role === "chapter_coordinator") {
    if (!input.id) {
      return {
        error: "Only Valley administrators may directly create Masjid listings.",
      };
    }
    const { data: owned } = await supabase
      .from("chapters")
      .select("id, coordinator_id, status")
      .eq("id", input.id)
      .single();

    if (!owned || owned.coordinator_id !== session.userId) {
      return { error: "You may only update Masjids assigned to you." };
    }
    if (owned.status !== "active") {
      return { error: "Suspended or pending Masjids cannot be edited here." };
    }

    const trimmedDesc = (input.description ?? "").trim();
    if (trimmedDesc.length > 2000) {
      return {
        error: "Description must be 2000 characters or fewer.",
      };
    }

    const { error } = await supabase
      .from("chapters")
      .update({
        description: trimmedDesc,
        approved_contact: input.approvedContact?.trim() || null,
      })
      .eq("id", input.id)
      .eq("coordinator_id", session.userId);

    if (error) return { error: error.message };

    await writeModerationLog({
      actorId: session.userId,
      action: "coordinator_masjid_updated",
      targetTable: "chapters",
      targetId: input.id,
    });

    revalidatePath("/admin/masjids");
    revalidatePath("/admin/chapters");
    revalidatePath("/masjids");
    revalidatePath("/chapters");
    updateTag("chapters");
    updateTag("public-highlights");
    return {};
  }

  const parsed = chapterSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid Masjid details." };
  }

  const isSuperAdmin = session.profile.role === "super_admin";
  if (!parsed.data.id && !isSuperAdmin) {
    return { error: "Only Super Admins may create Masjid listings directly." };
  }

  const payload = {
    name: parsed.data.name,
    slug: parsed.data.slug,
    district: parsed.data.district,
    area: parsed.data.area,
    address: parsed.data.address || null,
    landmark: parsed.data.landmark || null,
    description: parsed.data.description ?? "",
    approved_contact: parsed.data.approvedContact || null,
    ...(isSuperAdmin
      ? { coordinator_id: parsed.data.coordinatorId || null }
      : {}),
    status: parsed.data.status,
    legacy_needs_review: false,
  };

  if (parsed.data.id) {
    const { data: prevChap } = await supabase
      .from("chapters")
      .select("coordinator_id")
      .eq("id", parsed.data.id)
      .maybeSingle();

    const { error } = await supabase
      .from("chapters")
      .update(payload)
      .eq("id", parsed.data.id);
    if (error) return { error: error.message };

    await writeModerationLog({
      actorId: session.userId,
      action: "masjid_updated",
      targetTable: "chapters",
      targetId: parsed.data.id,
      metadata: { status: payload.status },
    });

    const nextCoordId = isSuperAdmin ? (parsed.data.coordinatorId || null) : null;
    if (
      nextCoordId &&
      nextCoordId !== prevChap?.coordinator_id &&
      nextCoordId !== session.userId
    ) {
      await sendNotifications({
        recipientIds: [nextCoordId],
        type: "system",
        title: `Assigned as Masjid Coordinator · ${payload.name}`,
        body: `You have been assigned as local coordinator for ${payload.name} (${payload.area}, ${payload.district}).`,
        linkUrl: "/admin/masjids",
      });
    }
  } else {
    const { data, error } = await supabase
      .from("chapters")
      .insert(payload)
      .select("id")
      .single();
    if (error || !data) return { error: error?.message ?? "Insert failed." };

    await writeModerationLog({
      actorId: session.userId,
      action: "masjid_created",
      targetTable: "chapters",
      targetId: data.id as string,
      metadata: { name: payload.name },
    });

    const nextCoordId = parsed.data.coordinatorId || null;
    if (nextCoordId && nextCoordId !== session.userId) {
      await sendNotifications({
        recipientIds: [nextCoordId],
        type: "system",
        title: `Assigned as Masjid Coordinator · ${payload.name}`,
        body: `You have been assigned as local coordinator for ${payload.name} (${payload.area}, ${payload.district}).`,
        linkUrl: "/admin/masjids",
      });
    }
  }

  revalidatePath("/admin/masjids");
  revalidatePath("/admin/chapters");
  revalidatePath("/masjids");
  revalidatePath("/chapters");
  revalidatePath("/");
  updateTag("chapters");
  updateTag("public-highlights");
  return {};
}

export async function reviewMasjidRegistrationAction(input: {
  chapterId: string;
  decision: "approved" | "rejected";
  reviewNote?: string;
  assignSubmitterAsCoordinator?: boolean;
}): Promise<{ error?: string }> {
  const session = await requireRole(
    ["moderator", "super_admin"],
    "/admin/masjids"
  );
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Backend not configured." };

  const { data: masjid, error: fetchErr } = await supabase
    .from("chapters")
    .select("id, name, slug, area, district, status, submitted_by, coordinator_id")
    .eq("id", input.chapterId)
    .single();

  if (fetchErr || !masjid) {
    return { error: "Masjid registration request not found." };
  }

  const trimmedNote = input.reviewNote?.trim() || "";
  if (input.decision === "rejected" && trimmedNote.length < 3) {
    return {
      error: "Please provide a brief rejection reason for internal review records.",
    };
  }

  const nextStatus = input.decision === "approved" ? "active" : "rejected";
  const nowIso = new Date().toISOString();
  const submittedBy = (masjid.submitted_by as string | null) ?? null;

  const canAssignCoord =
    input.decision === "approved" &&
    Boolean(input.assignSubmitterAsCoordinator) &&
    session.profile.role === "super_admin" &&
    Boolean(submittedBy);

  const { error: updErr } = await supabase
    .from("chapters")
    .update({
      status: nextStatus,
      reviewed_by: session.userId,
      reviewed_at: nowIso,
      rejection_reason: input.decision === "rejected" ? trimmedNote : null,
      legacy_needs_review: false,
      ...(canAssignCoord ? { coordinator_id: submittedBy } : {}),
    })
    .eq("id", input.chapterId);

  if (updErr) {
    return { error: updErr.message };
  }

  const dbWriter = hasSupabaseServiceRole()
    ? createSupabaseAdminClient()
    : supabase;

  if (input.decision === "approved" && submittedBy) {
    // Optionally elevate role only if explicitly assigning coordinator & user is currently plain member
    if (canAssignCoord) {
      await dbWriter
        .from("profiles")
        .update({ role: "chapter_coordinator" })
        .eq("id", submittedBy)
        .eq("role", "member");
    }

    // Auto-enrol submitter in this Masjid if they do not already belong to another Masjid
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

  // Send privacy-preserving notification to the applicant (never expose private contact details)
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
  }

  await writeModerationLog({
    actorId: session.userId,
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

  revalidatePath("/admin/masjids");
  revalidatePath("/admin/chapters");
  revalidatePath("/admin");
  revalidatePath("/masjids");
  revalidatePath("/chapters");
  revalidatePath("/community");
  revalidatePath("/settings");
  revalidatePath("/notifications");
  revalidatePath("/");
  updateTag("chapters");
  updateTag("public-highlights");
  return {};
}

export async function reviewJoinRequestAction(
  requestId: string,
  decision: JoinRequestStatus,
  reviewNote?: string
): Promise<{ error?: string; autoEnrolled?: boolean }> {
  const session = await requireRole(
    ["moderator", "super_admin"],
    "/admin/masjids"
  );
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Backend not configured." };

  const { data: req, error: fetchErr } = await supabase
    .from("join_requests")
    .select(
      "id, applicant_id, request_type, chapter_id, proposed_chapter_name, status"
    )
    .eq("id", requestId)
    .single();

  if (fetchErr || !req) {
    return { error: "Request not found." };
  }

  if (req.status !== "pending") {
    return { error: "This request has already been reviewed." };
  }

  const trimmedNote = reviewNote?.trim() || null;
  const applicantId = (req.applicant_id as string | null) ?? null;

  const dbWriter = hasSupabaseServiceRole()
    ? createSupabaseAdminClient()
    : supabase;

  let chapterInfo: {
    id: string;
    name: string;
    slug: string;
    status: string;
  } | null = null;

  if (req.chapter_id) {
    const { data: chap } = await supabase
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
    decision === "approved" &&
    applicantId &&
    req.chapter_id &&
    req.request_type !== "new_chapter"
  ) {
    if (!chapterInfo || chapterInfo.status !== "active") {
      return {
        error:
          "Cannot approve Masjid membership because the target Masjid is not approved/active.",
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
        };
      }
      canEnrollInChapter = false;
    } else {
      canEnrollInChapter = true;
    }
  }

  const { error } = await supabase
    .from("join_requests")
    .update({
      status: decision,
      reviewed_by: session.userId,
      review_note: trimmedNote,
      reviewed_at: new Date().toISOString(),
    })
    .eq("id", requestId);

  if (error) return { error: error.message };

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
      };
    }
    autoEnrolled = true;
  }

  if (applicantId && hasSupabaseServiceRole()) {
    const admin = createSupabaseAdminClient();
    let title = "Update on your Masjid request";
    let body = "Your request status has been updated.";
    let linkUrl = "/settings#applications";

    if (decision === "approved") {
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
  }

  await writeModerationLog({
    actorId: session.userId,
    action: `join_request_${decision}`,
    targetTable: "join_requests",
    targetId: requestId,
    reason: trimmedNote,
    metadata: {
      autoEnrolled,
      chapterId: req.chapter_id ?? null,
    },
  });

  revalidatePath("/admin/masjids");
  revalidatePath("/admin/chapters");
  revalidatePath("/admin");
  revalidatePath("/settings");
  revalidatePath("/notifications");
  revalidatePath("/community");
  revalidatePath("/masjids");
  revalidatePath("/chapters");
  return { autoEnrolled };
}

export async function toggleChapterStatusAction(
  chapterId: string,
  status: "active" | "suspended" | "inactive"
): Promise<{ error?: string }> {
  const session = await requireRole(
    ["moderator", "super_admin"],
    "/admin/masjids"
  );
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Backend not configured." };

  const targetStatus = status === "inactive" ? "suspended" : status;

  const { error } = await supabase
    .from("chapters")
    .update({
      status: targetStatus,
      reviewed_by: session.userId,
      reviewed_at: new Date().toISOString(),
    })
    .eq("id", chapterId);

  if (error) return { error: error.message };

  await writeModerationLog({
    actorId: session.userId,
    action: `masjid_${targetStatus}`,
    targetTable: "chapters",
    targetId: chapterId,
  });

  revalidatePath("/admin/masjids");
  revalidatePath("/admin/chapters");
  revalidatePath("/admin");
  revalidatePath("/masjids");
  revalidatePath("/chapters");
  revalidatePath("/");
  updateTag("chapters");
  updateTag("public-highlights");
  return {};
}

export async function addChapterMemberAction(
  chapterId: string,
  profileId: string
): Promise<{ error?: string }> {
  const session = await requireRole(
    ["chapter_coordinator", "super_admin"],
    "/admin/masjids"
  );
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Backend not configured." };

  const { data: chap } = await supabase
    .from("chapters")
    .select("coordinator_id, name, slug, status")
    .eq("id", chapterId)
    .single();

  if (!chap || chap.status !== "active") {
    return {
      error: "Members can only be added to an approved Masjid listing.",
    };
  }

  if (session.profile.role === "chapter_coordinator") {
    if (chap.coordinator_id !== session.userId) {
      return { error: "You may only manage membership for your assigned Masjid." };
    }
  }

  const dbReader = hasSupabaseServiceRole()
    ? createSupabaseAdminClient()
    : supabase;
  const { data: existingMemberships } = await dbReader
    .from("chapter_members")
    .select("chapter_id")
    .eq("profile_id", profileId);

  if ((existingMemberships ?? []).some((m) => m.chapter_id !== chapterId)) {
    return {
      error:
        "This member already belongs to another Masjid. Members may belong to only one Masjid at a time.",
    };
  }

  const { error } = await supabase.from("chapter_members").insert({
    chapter_id: chapterId,
    profile_id: profileId,
  });

  if (error) return { error: error.message };

  await writeModerationLog({
    actorId: session.userId,
    action: "masjid_member_added",
    targetTable: "chapter_members",
    targetId: chapterId,
    metadata: { profileId },
  });

  if (profileId !== session.userId) {
    await sendNotifications({
      recipientIds: [profileId],
      type: "system",
      title: "Masjid membership approved",
      body: `You are now a member of ${chap.name as string}.`,
      linkUrl: `/masjids/${chap.slug as string}`,
    });
  }

  revalidatePath("/admin/masjids");
  revalidatePath("/admin/chapters");
  revalidatePath("/profile");
  revalidatePath("/settings");
  revalidatePath("/masjids");
  revalidatePath("/notifications");
  return {};
}

export async function removeChapterMemberAction(
  membershipId: string,
  chapterId: string
): Promise<{ error?: string }> {
  const session = await requireRole(
    ["chapter_coordinator", "super_admin"],
    "/admin/masjids"
  );
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Backend not configured." };

  const { data: chap } = await supabase
    .from("chapters")
    .select("coordinator_id, name")
    .eq("id", chapterId)
    .single();

  if (session.profile.role === "chapter_coordinator") {
    if (!chap || chap.coordinator_id !== session.userId) {
      return { error: "You may only manage membership for your assigned Masjid." };
    }
  }

  const { data: existingMembership } = await supabase
    .from("chapter_members")
    .select("profile_id")
    .eq("id", membershipId)
    .maybeSingle();

  const { error } = await supabase
    .from("chapter_members")
    .delete()
    .eq("id", membershipId);

  if (error) return { error: error.message };

  await writeModerationLog({
    actorId: session.userId,
    action: "masjid_member_removed",
    targetTable: "chapter_members",
    targetId: membershipId,
  });

  if (
    existingMembership?.profile_id &&
    existingMembership.profile_id !== session.userId
  ) {
    await sendNotifications({
      recipientIds: [existingMembership.profile_id as string],
      type: "system",
      title: "Masjid membership updated",
      body: `Your membership with ${(chap?.name as string | undefined) ?? "a Masjid"} was removed by administration.`,
      linkUrl: "/settings",
    });
  }

  revalidatePath("/admin/masjids");
  revalidatePath("/admin/chapters");
  revalidatePath("/profile");
  revalidatePath("/settings");
  revalidatePath("/masjids");
  revalidatePath("/notifications");
  return {};
}

export async function publishChapterAnnouncementAction(
  chapterId: string,
  content: string
): Promise<{ error?: string }> {
  const session = await requireRole(
    ["chapter_coordinator", "moderator", "super_admin"],
    "/admin/masjids"
  );
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Backend not configured." };

  const trimmed = content.trim();
  if (trimmed.length < 5 || trimmed.length > 2500) {
    return {
      error: "Announcement must be between 5 and 2500 characters.",
    };
  }

  const { data: chapInfo } = await supabase
    .from("chapters")
    .select("coordinator_id, name, slug")
    .eq("id", chapterId)
    .single();

  if (session.profile.role === "chapter_coordinator") {
    if (!chapInfo || chapInfo.coordinator_id !== session.userId) {
      return {
        error: "You may only post announcements for your assigned Masjid.",
      };
    }
  }

  const { data, error } = await supabase
    .from("posts")
    .insert({
      author_id: session.userId,
      chapter_id: chapterId,
      content: trimmed,
      activity_category: "community_announcement",
      status: "approved",
      moderated_by: session.userId,
      moderated_at: new Date().toISOString(),
      published_at: new Date().toISOString(),
    })
    .select("id")
    .single();

  if (error || !data) {
    return { error: error?.message ?? "Failed to publish announcement." };
  }

  await writeModerationLog({
    actorId: session.userId,
    action: "masjid_announcement_published",
    targetTable: "posts",
    targetId: data.id as string,
    metadata: { chapterId },
  });

  if (hasSupabaseServiceRole() && chapInfo) {
    const title = `Masjid Announcement · ${chapInfo.name as string}`;
    const body = trimmed.length > 140 ? `${trimmed.slice(0, 137)}...` : trimmed;
    const linkUrl = `/community/${chapInfo.slug as string}`;

    const broadcasted = await sendBroadcastNotification({
      chapterId,
      type: "chapter_announcement",
      title,
      body,
      linkUrl,
      createdBy: session.userId,
    });

    if (!broadcasted) {
      const admin = createSupabaseAdminClient();
      const { data: members } = await admin
        .from("chapter_members")
        .select("profile_id")
        .eq("chapter_id", chapterId);
      const recipientIds = (members ?? [])
        .map((m) => m.profile_id as string)
        .filter((id) => id !== session.userId);

      await sendNotifications({
        recipientIds,
        type: "chapter_announcement",
        title,
        body,
        linkUrl,
      });
    }
  }

  revalidatePath("/admin/masjids");
  revalidatePath("/admin/chapters");
  revalidatePath("/community");
  revalidatePath("/notifications");
  return {};
}

export async function removeChapterAnnouncementAction(
  postId: string,
  chapterId: string
): Promise<{ error?: string }> {
  const session = await requireRole(
    ["chapter_coordinator", "moderator", "super_admin"],
    "/admin/masjids"
  );
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Backend not configured." };

  if (session.profile.role === "chapter_coordinator") {
    const { data: chap } = await supabase
      .from("chapters")
      .select("coordinator_id")
      .eq("id", chapterId)
      .single();
    if (!chap || chap.coordinator_id !== session.userId) {
      return {
        error: "You may only manage announcements for your assigned Masjid.",
      };
    }
  }

  const { error } = await supabase
    .from("posts")
    .update({ status: "removed" })
    .eq("id", postId)
    .eq("chapter_id", chapterId)
    .eq("activity_category", "community_announcement");

  if (error) return { error: error.message };

  await writeModerationLog({
    actorId: session.userId,
    action: "masjid_announcement_removed",
    targetTable: "posts",
    targetId: postId,
  });

  revalidatePath("/admin/masjids");
  revalidatePath("/admin/chapters");
  revalidatePath("/community");
  return {};
}

// -----------------------------------------------------------------------------
// Post Moderation (With Private -> Public Storage Promotion)
// -----------------------------------------------------------------------------
export async function moderatePostAction(
  postId: string,
  decision: "approved" | "rejected" | "removed",
  reason?: string
): Promise<{ error?: string }> {
  const session = await requireRole(
    ["moderator", "super_admin"],
    "/admin/posts"
  );
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Backend not configured." };

  const modRes = await moderatePostWithMedia(
    {
      postId,
      decision,
      reason,
      moderatorId: session.userId,
      moderatorRole: session.profile.role,
      moderatorStatus: session.profile.status,
    },
    { userSupabase: supabase }
  );

  if (modRes.error) {
    return { error: modRes.error };
  }

  // Send in-app notification to the author
  if (modRes.authorId && hasSupabaseServiceRole()) {
    const admin = createSupabaseAdminClient();
    await admin.from("notifications").insert({
      recipient_id: modRes.authorId,
      type: decision === "approved" ? "post_approved" : "post_rejected",
      title:
        decision === "approved"
          ? "Your community post has been approved"
          : decision === "rejected"
          ? "Your community post has been rejected"
          : "Your community post was removed by moderators",
      body:
        decision === "approved"
          ? "Your reflection is now visible in the community feed."
          : decision === "rejected"
          ? reason
            ? `Your submission was rejected. Reason: ${reason}`
            : "Your submission was rejected following moderation review. Please review our community and safeguarding guidelines."
          : reason
          ? `Your post was removed by moderators. Reason: ${reason}`
          : "Your post was removed following moderation review. Please review our community and safeguarding guidelines.",
      link_url: decision === "approved" ? "/community" : "/profile",
    });
  }

  // approve_post_with_cloudinary_media RPC writes the post_approved audit row atomically inside DB tx.
  if (!(decision === "approved" && modRes.approvedViaRpc)) {
    await writeModerationLog({
      actorId: session.userId,
      action: `post_${decision}`,
      targetTable: "posts",
      targetId: postId,
      reason,
    });
  }

  revalidatePath("/admin/posts");
  revalidatePath("/admin");
  revalidatePath("/community");
  revalidatePath("/gallery");
  revalidatePath("/");
  updateTag("gallery");
  updateTag("public-highlights");
  return {};
}

// -----------------------------------------------------------------------------
// Events Management
// -----------------------------------------------------------------------------
export async function upsertEventAction(input: {
  id?: string;
  title: string;
  slug: string;
  chapterId?: string;
  summary: string;
  description: string;
  startsAt: string;
  endsAt?: string;
  locationSummary: string;
  coverImageUrl?: string;
  coverMediaAssetId?: string | null;
  registrationRequired: boolean;
  maxCapacity?: number;
  status: "draft" | "published" | "cancelled";
  reminderDaysBefore?: number[];
}): Promise<{ error?: string; warning?: string }> {
  const session = await requireRole(
    ["chapter_coordinator", "moderator", "super_admin"],
    "/admin/events"
  );
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Backend not configured." };

  const parsed = eventSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid event fields." };
  }

  const res = await upsertCuratedEvent(
    {
      actorUserId: session.userId,
      actorRole: session.profile.role,
      actorStatus: session.profile.status,
      data: parsed.data,
    },
    { userSupabase: supabase }
  );

  if (res.error || !res.eventId || !res.persistedPayload) {
    return { error: res.error ?? "Unable to save event." };
  }

  const basePayload = res.persistedPayload;
  const normalizedReminderDays = basePayload.reminderDaysBefore;

  if (res.mode === "updated" && res.previousEvent) {
    const existingEvent = res.previousEvent;
    await writeModerationLog({
      actorId: session.userId,
      action: "event_updated",
      targetTable: "events",
      targetId: res.eventId,
      metadata: {
        status: basePayload.status,
        reminderDaysBefore: normalizedReminderDays,
        coverMediaAssetId: basePayload.cover_media_asset_id,
      },
    });

    if (
      existingEvent.status !== "published" &&
      basePayload.status === "published"
    ) {
      await notifyEventLifecycle({
        eventId: res.eventId,
        slug: basePayload.slug,
        title: basePayload.title,
        startsAt: basePayload.starts_at,
        locationSummary: basePayload.location_summary,
        chapterId: basePayload.chapter_id,
        actorId: session.userId,
        mode: "published",
      });
    } else if (
      existingEvent.status === "published" &&
      basePayload.status === "cancelled"
    ) {
      await notifyEventLifecycle({
        eventId: res.eventId,
        slug: basePayload.slug,
        title: basePayload.title,
        startsAt: basePayload.starts_at,
        locationSummary: basePayload.location_summary,
        chapterId: basePayload.chapter_id,
        actorId: session.userId,
        mode: "cancelled",
      });
    } else if (
      existingEvent.status === "published" &&
      basePayload.status === "published" &&
      (new Date(existingEvent.starts_at).toISOString() !==
        basePayload.starts_at ||
        existingEvent.location_summary !== basePayload.location_summary)
    ) {
      await notifyEventLifecycle({
        eventId: res.eventId,
        slug: basePayload.slug,
        title: basePayload.title,
        startsAt: basePayload.starts_at,
        locationSummary: basePayload.location_summary,
        chapterId: basePayload.chapter_id,
        actorId: session.userId,
        mode: "updated",
      });
    }
  } else {
    await writeModerationLog({
      actorId: session.userId,
      action: "event_created",
      targetTable: "events",
      targetId: res.eventId,
      metadata: {
        title: basePayload.title,
        reminderDaysBefore: normalizedReminderDays,
        coverMediaAssetId: basePayload.cover_media_asset_id,
      },
    });

    if (basePayload.status === "published") {
      await notifyEventLifecycle({
        eventId: res.eventId,
        slug: basePayload.slug,
        title: basePayload.title,
        startsAt: basePayload.starts_at,
        locationSummary: basePayload.location_summary,
        chapterId: basePayload.chapter_id,
        actorId: session.userId,
        mode: "published",
      });
    }
  }

  revalidatePath("/admin/events");
  revalidatePath("/events");
  revalidatePath("/notifications");
  revalidatePath("/");
  updateTag("events");
  updateTag("public-highlights");
  return res.warning ? { warning: res.warning } : {};
}

const REMINDER_COOLDOWN_MS = 12 * 60 * 60 * 1000;

export async function sendEventReminderAction(input: {
  eventId: string;
  audience: "all_members" | "registered_only";
  customNote?: string;
}): Promise<{ error?: string; sentCount?: number }> {
  const session = await requireRole(
    ["chapter_coordinator", "moderator", "super_admin"],
    "/admin/events"
  );
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Backend not configured." };

  const parsed = eventReminderSchema.safeParse(input);
  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "Invalid reminder request.",
    };
  }

  const { data: ev, error: evErr } = await supabase
    .from("events")
    .select("*")
    .eq("id", parsed.data.eventId)
    .single();

  if (evErr || !ev) {
    return { error: "Event not found." };
  }

  if (session.profile.role === "chapter_coordinator") {
    const { data: chap } = ev.chapter_id
      ? await supabase
          .from("chapters")
          .select("coordinator_id")
          .eq("id", ev.chapter_id)
          .single()
      : { data: null };
    if (!chap || chap.coordinator_id !== session.userId) {
      return {
        error: "You may only send reminders for Masjids you coordinate.",
      };
    }
  }

  if (ev.status !== "published") {
    return { error: "Reminders can only be sent for published events." };
  }

  const eventStartMs = new Date(ev.starts_at as string).getTime();
  if (!Number.isFinite(eventStartMs) || eventStartMs <= Date.now()) {
    return { error: "Cannot send a reminder for an event that has already started or passed." };
  }

  // Enforce 12-hour anti-spam cooldown per event
  let lastReminderIso = (ev.last_reminder_sent_at as string | null) ?? null;
  if (!lastReminderIso) {
    const { data: recentLog } = await supabase
      .from("moderation_logs")
      .select("created_at")
      .eq("target_table", "events")
      .eq("target_id", ev.id)
      .eq("action", "event_reminder_sent")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    lastReminderIso = (recentLog?.created_at as string | undefined) ?? null;
  }

  if (lastReminderIso) {
    const elapsedMs = Date.now() - new Date(lastReminderIso).getTime();
    if (elapsedMs >= 0 && elapsedMs < REMINDER_COOLDOWN_MS) {
      const hoursLeft = Math.ceil((REMINDER_COOLDOWN_MS - elapsedMs) / 3600000);
      return {
        error: `A reminder was already sent recently for this event. Please wait ~${hoursLeft} hour(s) before reminding again.`,
      };
    }
  }

  const formattedDate = new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  }).format(new Date(ev.starts_at as string));

  let chapterLabel = "";
  if (ev.chapter_id) {
    const { data: chap } = await supabase
      .from("chapters")
      .select("name")
      .eq("id", ev.chapter_id)
      .maybeSingle();
    if (chap?.name) {
      chapterLabel = ` · ${chap.name as string}`;
    }
  }

  const daysUntil = Math.max(
    0,
    Math.ceil((eventStartMs - Date.now()) / (24 * 60 * 60 * 1000))
  );
  const urgencyLabel =
    daysUntil === 0
      ? "Today"
      : daysUntil === 1
      ? "Tomorrow"
      : `In ${daysUntil} days`;

  const noteText = parsed.data.customNote?.trim() ?? "";
  const title = `Reminder (${urgencyLabel}): ${ev.title as string}`;
  const body = noteText
    ? `${formattedDate} · ${ev.location_summary as string}${chapterLabel} — ${noteText}`
    : `${formattedDate} · ${ev.location_summary as string}${chapterLabel}`;
  const linkUrl = `/events/${ev.slug as string}`;

  let sentCount = 1;

  if (parsed.data.audience === "registered_only") {
    const { data: regs } = await supabase
      .from("event_registrations")
      .select("profile_id")
      .eq("event_id", ev.id)
      .not("profile_id", "is", null);

    const recipientIds = [
      ...new Set(
        (regs ?? [])
          .map((r) => r.profile_id as string)
          .filter((id) => id !== session.userId)
      ),
    ];

    if (recipientIds.length === 0) {
      return {
        error: "No signed-in registered attendees found for this event yet.",
      };
    }

    await sendNotifications({
      recipientIds,
      type: "event_update",
      title,
      body,
      linkUrl,
    });
    sentCount = recipientIds.length;
  } else {
    const broadcasted = await sendBroadcastNotification({
      chapterId: null,
      type: "event_update",
      title,
      body,
      linkUrl,
      createdBy: session.userId,
    });

    if (!broadcasted) {
      if (!hasSupabaseServiceRole()) {
        return {
          error:
            "Unable to send broadcast reminder right now. Ensure migration 0010 or SUPABASE_SERVICE_ROLE_KEY is configured.",
        };
      }
      const admin = createSupabaseAdminClient();
      const { data: activeProfiles } = await admin
        .from("profiles")
        .select("id")
        .eq("status", "active");
      const recipientIds = (activeProfiles ?? [])
        .map((p) => p.id as string)
        .filter((id) => id !== session.userId);
      await sendNotifications({
        recipientIds,
        type: "event_update",
        title,
        body,
        linkUrl,
      });
      sentCount = recipientIds.length;
    }
  }

  // Record last_reminder_sent_at if migration 0010 column exists
  const { error: stampErr } = await supabase
    .from("events")
    .update({ last_reminder_sent_at: new Date().toISOString() })
    .eq("id", ev.id);
  if (stampErr && !stampErr.message.includes("last_reminder_sent_at")) {
    console.error("Failed updating last_reminder_sent_at:", stampErr.message);
  }

  await writeModerationLog({
    actorId: session.userId,
    action: "event_reminder_sent",
    targetTable: "events",
    targetId: ev.id as string,
    reason: noteText || null,
    metadata: {
      audience: parsed.data.audience,
      daysUntil,
      sentCount,
    },
  });

  revalidatePath("/admin/events");
  revalidatePath("/notifications");
  return { sentCount };
}

export async function toggleEventStatusAction(
  eventId: string,
  status: "draft" | "published" | "cancelled"
): Promise<{ error?: string }> {
  const session = await requireRole(
    ["chapter_coordinator", "moderator", "super_admin"],
    "/admin/events"
  );
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Backend not configured." };

  const { data: ev } = await supabase
    .from("events")
    .select("id, chapter_id, title, slug, starts_at, location_summary, status")
    .eq("id", eventId)
    .single();
  if (!ev) return { error: "Event not found." };

  if (session.profile.role === "chapter_coordinator") {
    const { data: chap } = ev.chapter_id
      ? await supabase
          .from("chapters")
          .select("coordinator_id")
          .eq("id", ev.chapter_id)
          .single()
      : { data: null };
    if (!chap || chap.coordinator_id !== session.userId) {
      return { error: "You may only manage events for your assigned Masjid." };
    }
  }

  const { error } = await supabase
    .from("events")
    .update({ status })
    .eq("id", eventId);

  if (error) return { error: error.message };

  await writeModerationLog({
    actorId: session.userId,
    action: `event_status_${status}`,
    targetTable: "events",
    targetId: eventId,
  });

  if (ev.status !== "published" && status === "published") {
    await notifyEventLifecycle({
      eventId: ev.id as string,
      slug: ev.slug as string,
      title: ev.title as string,
      startsAt: ev.starts_at as string,
      locationSummary: ev.location_summary as string,
      chapterId: (ev.chapter_id as string | null) ?? null,
      actorId: session.userId,
      mode: "published",
    });
  } else if (ev.status === "published" && status === "cancelled") {
    await notifyEventLifecycle({
      eventId: ev.id as string,
      slug: ev.slug as string,
      title: ev.title as string,
      startsAt: ev.starts_at as string,
      locationSummary: ev.location_summary as string,
      chapterId: (ev.chapter_id as string | null) ?? null,
      actorId: session.userId,
      mode: "cancelled",
    });
  }

  revalidatePath("/admin/events");
  revalidatePath("/events");
  revalidatePath("/notifications");
  revalidatePath("/");
  updateTag("events");
  updateTag("public-highlights");
  return {};
}

export async function deleteEventAction(
  eventId: string
): Promise<{ error?: string; warning?: string }> {
  const session = await requireRole(
    ["chapter_coordinator", "moderator", "super_admin"],
    "/admin/events"
  );
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Backend not configured." };

  const res = await deleteCuratedEvent(
    {
      eventId,
      actorUserId: session.userId,
      actorRole: session.profile.role,
      actorStatus: session.profile.status,
    },
    { userSupabase: supabase }
  );

  if (res.error) return { error: res.error };

  await writeModerationLog({
    actorId: session.userId,
    action: "event_deleted",
    targetTable: "events",
    targetId: eventId,
  });

  revalidatePath("/admin/events");
  revalidatePath("/events");
  revalidatePath("/");
  updateTag("events");
  updateTag("public-highlights");
  return res.warning ? { warning: res.warning } : {};
}

export async function deleteEventRegistrationAction(
  registrationId: string
): Promise<{ error?: string }> {
  const session = await requireRole(
    ["chapter_coordinator", "moderator", "super_admin"],
    "/admin/events"
  );
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Backend not configured." };

  const { data: reg } = await supabase
    .from("event_registrations")
    .select("id, event_id, profile_id")
    .eq("id", registrationId)
    .single();
  if (!reg) return { error: "Registration not found." };

  const { data: ev } = await supabase
    .from("events")
    .select("chapter_id, title, slug")
    .eq("id", reg.event_id)
    .single();

  if (session.profile.role === "chapter_coordinator") {
    const { data: chap } = ev?.chapter_id
      ? await supabase
          .from("chapters")
          .select("coordinator_id")
          .eq("id", ev.chapter_id)
          .single()
      : { data: null };
    if (!chap || chap.coordinator_id !== session.userId) {
      return {
        error: "You may only manage registrations for your assigned Masjid.",
      };
    }
  }

  const { error } = await supabase
    .from("event_registrations")
    .delete()
    .eq("id", registrationId);

  if (error) return { error: error.message };

  await writeModerationLog({
    actorId: session.userId,
    action: "event_registration_removed",
    targetTable: "event_registrations",
    targetId: registrationId,
  });

  if (reg.profile_id && reg.profile_id !== session.userId) {
    await sendNotifications({
      recipientIds: [reg.profile_id as string],
      type: "event_update",
      title: `Event registration updated${ev?.title ? ` · ${ev.title as string}` : ""}`,
      body: "Your event registration was removed by the event administration team.",
      linkUrl: ev?.slug ? `/events/${ev.slug as string}` : "/events",
    });
  }

  revalidatePath("/admin/events");
  revalidatePath("/notifications");
  return {};
}

// -----------------------------------------------------------------------------
// Resource Management
// -----------------------------------------------------------------------------
export async function upsertResourceAction(input: {
  id?: string;
  title: string;
  slug: string;
  summary: string;
  content?: string;
  resourceType:
    | "article"
    | "beneficial_reminder"
    | "preparation_guide"
    | "parent_guidance"
    | "guide"
    | "islamic_resource"
    | "document"
    | "external_link";
  externalUrl?: string;
  documentUrl?: string;
  sourceAttribution?: string;
  isPublished: boolean;
}): Promise<{ error?: string }> {
  const session = await requireRole(
    ["moderator", "super_admin"],
    "/admin/resources"
  );
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Backend not configured." };

  const parsed = resourceSchema.safeParse(input);
  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "Invalid resource fields.",
    };
  }

  const payload = {
    title: parsed.data.title,
    slug: parsed.data.slug,
    summary: parsed.data.summary,
    content: parsed.data.content || null,
    resource_type: parsed.data.resourceType,
    external_url: parsed.data.externalUrl || null,
    document_url: parsed.data.documentUrl || null,
    source_attribution: parsed.data.sourceAttribution || null,
    is_published: parsed.data.isPublished,
    published_at: parsed.data.isPublished ? new Date().toISOString() : null,
  };

  if (parsed.data.id) {
    const { data: prevResource } = await supabase
      .from("resources")
      .select("is_published, document_url")
      .eq("id", parsed.data.id)
      .maybeSingle();

    const { error } = await supabase
      .from("resources")
      .update(payload)
      .eq("id", parsed.data.id);
    if (error) return { error: error.message };

    if (
      prevResource?.document_url &&
      prevResource.document_url !== payload.document_url
    ) {
      await deleteCuratedAssetByUrl(prevResource.document_url as string);
    }

    await writeModerationLog({
      actorId: session.userId,
      action: "resource_updated",
      targetTable: "resources",
      targetId: parsed.data.id,
      metadata: { isPublished: payload.is_published },
    });

    if (!prevResource?.is_published && payload.is_published) {
      await notifyPublishedResource({
        title: payload.title,
        summary: payload.summary,
        resourceType: payload.resource_type,
        actorId: session.userId,
      });
    }
  } else {
    const { data, error } = await supabase
      .from("resources")
      .insert({ ...payload, created_by: session.userId })
      .select("id")
      .single();
    if (error || !data) return { error: error?.message ?? "Create failed." };

    await writeModerationLog({
      actorId: session.userId,
      action: "resource_created",
      targetTable: "resources",
      targetId: data.id as string,
      metadata: { title: payload.title },
    });

    if (payload.is_published) {
      await notifyPublishedResource({
        title: payload.title,
        summary: payload.summary,
        resourceType: payload.resource_type,
        actorId: session.userId,
      });
    }
  }

  revalidatePath("/admin/resources");
  revalidatePath("/resources");
  revalidatePath("/notifications");
  revalidatePath("/");
  updateTag("resources");
  updateTag("public-highlights");
  return {};
}

export async function toggleResourcePublishAction(
  resourceId: string,
  isPublished: boolean
): Promise<{ error?: string }> {
  const session = await requireRole(
    ["moderator", "super_admin"],
    "/admin/resources"
  );
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Backend not configured." };

  const { data: prevResource } = await supabase
    .from("resources")
    .select("is_published, title, summary, resource_type")
    .eq("id", resourceId)
    .maybeSingle();

  const { error } = await supabase
    .from("resources")
    .update({
      is_published: isPublished,
      published_at: isPublished ? new Date().toISOString() : null,
    })
    .eq("id", resourceId);

  if (error) return { error: error.message };

  await writeModerationLog({
    actorId: session.userId,
    action: isPublished ? "resource_published" : "resource_unpublished",
    targetTable: "resources",
    targetId: resourceId,
  });

  if (!prevResource?.is_published && isPublished && prevResource) {
    await notifyPublishedResource({
      title: prevResource.title as string,
      summary: prevResource.summary as string,
      resourceType: prevResource.resource_type as string,
      actorId: session.userId,
    });
  }

  revalidatePath("/admin/resources");
  revalidatePath("/resources");
  revalidatePath("/notifications");
  revalidatePath("/");
  updateTag("resources");
  updateTag("public-highlights");
  return {};
}

export async function deleteResourceAction(
  resourceId: string
): Promise<{ error?: string }> {
  const session = await requireRole(
    ["moderator", "super_admin"],
    "/admin/resources"
  );
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Backend not configured." };

  const { data: existingResource } = await supabase
    .from("resources")
    .select("document_url")
    .eq("id", resourceId)
    .maybeSingle();

  const { error } = await supabase
    .from("resources")
    .delete()
    .eq("id", resourceId);
  if (error) return { error: error.message };

  await deleteCuratedAssetByUrl(
    (existingResource?.document_url as string | null) ?? null
  );

  await writeModerationLog({
    actorId: session.userId,
    action: "resource_deleted",
    targetTable: "resources",
    targetId: resourceId,
  });

  revalidatePath("/admin/resources");
  revalidatePath("/resources");
  revalidatePath("/");
  updateTag("resources");
  updateTag("public-highlights");
  return {};
}

export async function moderateCommentAction(
  commentId: string,
  status: "approved" | "removed",
  reason?: string
): Promise<{ error?: string }> {
  const session = await requireRole(
    ["moderator", "super_admin"],
    "/admin/posts"
  );
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Backend not configured." };

  const { data: commentRow } = await supabase
    .from("comments")
    .select("author_id, post_id")
    .eq("id", commentId)
    .maybeSingle();

  const { error } = await supabase
    .from("comments")
    .update({ status })
    .eq("id", commentId);
  if (error) return { error: error.message };

  await writeModerationLog({
    actorId: session.userId,
    action: `comment_${status}`,
    targetTable: "comments",
    targetId: commentId,
    reason,
  });

  if (commentRow?.author_id && commentRow.author_id !== session.userId) {
    await sendNotifications({
      recipientIds: [commentRow.author_id as string],
      type: "system",
      title:
        status === "approved"
          ? "Your comment was approved"
          : "A comment was removed by moderators",
      body:
        status === "approved"
          ? "Your comment is visible in the discussion."
          : reason?.trim()
          ? `Moderator note: ${reason.trim()}`
          : "Your comment was removed following moderation review.",
      linkUrl: `/community/post/${commentRow.post_id as string}`,
    });
  }

  revalidatePath("/admin/posts");
  revalidatePath("/community");
  revalidatePath("/notifications");
  return {};
}

// -----------------------------------------------------------------------------
// Report Resolution
// -----------------------------------------------------------------------------
export async function resolveReportAction(params: {
  reportId: string;
  status: ReportStatus;
  resolutionNote: string;
  removeTargetContent?: boolean;
}): Promise<{ error?: string }> {
  const session = await requireRole(
    ["moderator", "super_admin"],
    "/admin/reports"
  );
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Backend not configured." };

  const { data: report } = await supabase
    .from("reports")
    .select("*")
    .eq("id", params.reportId)
    .single();

  if (!report) return { error: "Report not found." };

  if (params.removeTargetContent) {
    if (report.target_type === "post" && report.post_id) {
      const modRes = await moderatePostAction(
        report.post_id as string,
        "removed",
        params.resolutionNote || "Removed following community report."
      );
      if (modRes.error) {
        return { error: `Could not remove reported post: ${modRes.error}` };
      }
    } else if (report.target_type === "comment" && report.comment_id) {
      const { error: commentErr } = await supabase
        .from("comments")
        .update({ status: "removed" })
        .eq("id", report.comment_id);
      if (commentErr) {
        return {
          error: `Could not remove reported comment: ${commentErr.message}`,
        };
      }
    }
  }

  const { error } = await supabase
    .from("reports")
    .update({
      status: params.status,
      resolved_by: session.userId,
      resolution_note: params.resolutionNote || null,
      resolved_at: new Date().toISOString(),
    })
    .eq("id", params.reportId);

  if (error) return { error: error.message };

  await writeModerationLog({
    actorId: session.userId,
    action: `report_${params.status}`,
    targetTable: "reports",
    targetId: params.reportId,
    reason: params.resolutionNote,
    metadata: { removeTargetContent: Boolean(params.removeTargetContent) },
  });

  if (
    (params.status === "resolved" || params.status === "dismissed") &&
    report.reporter_id &&
    report.reporter_id !== session.userId
  ) {
    await sendNotifications({
      recipientIds: [report.reporter_id as string],
      type: "system",
      title: `Your community report was ${params.status}`,
      body: params.resolutionNote?.trim()
        ? `Moderator update: ${params.resolutionNote.trim()}`
        : "Thank you for helping safeguard Rijāl al-Fajr Kashmir. Moderators have completed reviewing your report.",
      linkUrl: "/community",
    });
  }

  revalidatePath("/admin/reports");
  revalidatePath("/admin");
  revalidatePath("/community");
  revalidatePath("/gallery");
  revalidatePath("/notifications");
  updateTag("gallery");
  updateTag("public-highlights");
  return {};
}

// -----------------------------------------------------------------------------
// Contact Messages & Replies Management
// -----------------------------------------------------------------------------
export async function toggleContactMessageReadAction(input: {
  messageId: string;
  isRead: boolean;
}): Promise<{ error?: string }> {
  const session = await requireRole(
    ["moderator", "super_admin"],
    "/admin/messages"
  );
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Backend not configured." };

  const res = await toggleContactMessageReadService(
    input,
    {
      actorUserId: session.userId,
      actorDisplayName: session.profile.display_name,
      actorRole: session.profile.role,
      actorStatus: session.profile.status,
    },
    { userSupabase: supabase }
  );

  if (res.error) return { error: res.error };

  revalidatePath("/admin/messages");
  revalidatePath("/admin");
  revalidatePath("/notifications");
  return {};
}

export async function replyToContactMessageAction(input: {
  messageId: string;
  subject: string;
  body: string;
}): Promise<{ error?: string; reply?: ContactMessageReply }> {
  const session = await requireRole(
    ["moderator", "super_admin"],
    "/admin/messages"
  );
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: "Backend not configured." };

  const res = await sendContactReplyService(
    input,
    {
      actorUserId: session.userId,
      actorDisplayName: session.profile.display_name,
      actorRole: session.profile.role,
      actorStatus: session.profile.status,
    },
    { userSupabase: supabase }
  );

  revalidatePath("/admin/messages");
  revalidatePath("/admin");
  revalidatePath("/notifications");

  if (res.error) {
    return { error: res.error, reply: res.reply };
  }
  return { reply: res.reply };
}

export async function retryContactAdminNotificationAction(
  messageId: string
): Promise<{ error?: string; status?: "sent" | "failed" }> {
  const session = await requireRole(
    ["moderator", "super_admin"],
    "/admin/messages"
  );
  const [supabase, reqHeaders] = await Promise.all([
    createSupabaseServerClient(),
    headers(),
  ]);
  if (!supabase) return { error: "Backend not configured." };

  const res = await retryContactAdminEmailService(
    messageId,
    {
      actorUserId: session.userId,
      actorDisplayName: session.profile.display_name,
      actorRole: session.profile.role,
      actorStatus: session.profile.status,
    },
    { userSupabase: supabase, requestHeaders: reqHeaders }
  );

  revalidatePath("/admin/messages");
  revalidatePath("/admin");
  return res;
}
