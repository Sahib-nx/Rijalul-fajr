import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { hasSupabaseServiceRole } from "@/lib/supabase/env";
import {
  eventReminderSchema,
  eventSchema,
  resourceSchema,
} from "@/lib/validations/schemas";
import {
  deleteCuratedEvent,
  upsertCuratedEvent,
} from "@/lib/media/curated-media-service";
import { schedulePushOutboxFlush } from "@/lib/push/expo-push-service";
import type { AdminActor, AdminMutationResult } from "@/lib/admin/admin-mutations";
import type { NotificationType, UserRole } from "@/lib/types/database";

const REMINDER_COOLDOWN_MS = 12 * 60 * 60 * 1000;

function assertRole<T = Record<string, never>>(
  actor: AdminActor,
  allowedRoles: readonly UserRole[]
): AdminMutationResult<T> | null {
  if (!actor.userId || actor.status !== "active") {
    return { error: "Active staff account required.", statusCode: 403 };
  }
  if (!allowedRoles.includes(actor.role)) {
    return {
      error: "You do not have permission to perform this administrative action.",
      statusCode: 403,
    };
  }
  return null;
}

async function writeModLog(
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

async function sendDirectNotifications(params: {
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

async function sendBroadcast(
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

async function deleteCuratedAssetByUrl(
  supabase: SupabaseClient,
  url: string | null | undefined
) {
  if (!url) return;
  const marker = "/storage/v1/object/public/curated-assets/";
  const idx = url.indexOf(marker);
  if (idx === -1) return;
  const objectPath = decodeURIComponent(
    url.slice(idx + marker.length).split("?")[0] ?? ""
  );
  if (!objectPath) return;

  try {
    const db = hasSupabaseServiceRole() ? createSupabaseAdminClient() : supabase;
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

async function notifyEventLifecycle(
  supabase: SupabaseClient,
  params: {
    eventId: string;
    slug: string;
    title: string;
    startsAt: string;
    locationSummary: string;
    chapterId?: string | null;
    actorId: string;
    mode: "published" | "updated" | "cancelled";
    overrideLinkUrl?: string;
  }
) {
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
      const linkUrl = params.overrideLinkUrl ?? `/events/${params.slug}`;

      const broadcasted = await sendBroadcast(supabase, {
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
        await sendDirectNotifications({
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
      const linkUrl = params.overrideLinkUrl ?? `/events/${params.slug}`;

      const broadcasted = await sendBroadcast(supabase, {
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
          await sendDirectNotifications({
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

        await sendDirectNotifications({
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

async function notifyPublishedResource(
  supabase: SupabaseClient,
  params: {
    title: string;
    summary: string;
    resourceType: string;
    actorId: string;
  }
) {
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

    const broadcasted = await sendBroadcast(supabase, {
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

    await sendDirectNotifications({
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

export async function upsertEventAdminService(
  actor: AdminActor,
  input: unknown
): Promise<AdminMutationResult<{ eventId: string; warning?: string }>> {
  const denied = assertRole<{ eventId: string; warning?: string }>(actor, [
    "chapter_coordinator",
    "moderator",
    "super_admin",
  ]);
  if (denied) return denied;

  const parsed = eventSchema.safeParse(input);
  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "Invalid event fields.",
      statusCode: 400,
    };
  }

  const res = await upsertCuratedEvent(
    {
      actorUserId: actor.userId,
      actorRole: actor.role,
      actorStatus: actor.status,
      data: parsed.data,
    },
    { userSupabase: actor.supabase }
  );

  if (res.error || !res.eventId || !res.persistedPayload) {
    return { error: res.error ?? "Unable to save event.", statusCode: 400 };
  }

  const basePayload = res.persistedPayload;
  const normalizedReminderDays = basePayload.reminderDaysBefore;

  if (res.mode === "updated" && res.previousEvent) {
    const existingEvent = res.previousEvent;
    await writeModLog(actor.supabase, {
      actorId: actor.userId,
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
      await notifyEventLifecycle(actor.supabase, {
        eventId: res.eventId,
        slug: basePayload.slug,
        title: basePayload.title,
        startsAt: basePayload.starts_at,
        locationSummary: basePayload.location_summary,
        chapterId: basePayload.chapter_id,
        actorId: actor.userId,
        mode: "published",
      });
    } else if (
      existingEvent.status === "published" &&
      basePayload.status === "cancelled"
    ) {
      await notifyEventLifecycle(actor.supabase, {
        eventId: res.eventId,
        slug: basePayload.slug,
        title: basePayload.title,
        startsAt: basePayload.starts_at,
        locationSummary: basePayload.location_summary,
        chapterId: basePayload.chapter_id,
        actorId: actor.userId,
        mode: "cancelled",
      });
    } else if (
      existingEvent.status === "published" &&
      basePayload.status === "published" &&
      (new Date(existingEvent.starts_at).toISOString() !==
        basePayload.starts_at ||
        existingEvent.location_summary !== basePayload.location_summary)
    ) {
      await notifyEventLifecycle(actor.supabase, {
        eventId: res.eventId,
        slug: basePayload.slug,
        title: basePayload.title,
        startsAt: basePayload.starts_at,
        locationSummary: basePayload.location_summary,
        chapterId: basePayload.chapter_id,
        actorId: actor.userId,
        mode: "updated",
      });
    }
  } else {
    await writeModLog(actor.supabase, {
      actorId: actor.userId,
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
      await notifyEventLifecycle(actor.supabase, {
        eventId: res.eventId,
        slug: basePayload.slug,
        title: basePayload.title,
        startsAt: basePayload.starts_at,
        locationSummary: basePayload.location_summary,
        chapterId: basePayload.chapter_id,
        actorId: actor.userId,
        mode: "published",
      });
    }
  }

  return { data: { eventId: res.eventId, warning: res.warning } };
}

export async function toggleEventStatusAdminService(
  actor: AdminActor,
  input: { eventId: string; status: "draft" | "published" | "cancelled" }
): Promise<AdminMutationResult> {
  const denied = assertRole(actor, [
    "chapter_coordinator",
    "moderator",
    "super_admin",
  ]);
  if (denied) return denied;

  const { data: ev } = await actor.supabase
    .from("events")
    .select("id, chapter_id, title, slug, starts_at, location_summary, status")
    .eq("id", input.eventId)
    .single();
  if (!ev) return { error: "Event not found.", statusCode: 404 };

  if (actor.role === "chapter_coordinator") {
    const { data: chap } = ev.chapter_id
      ? await actor.supabase
          .from("chapters")
          .select("coordinator_id")
          .eq("id", ev.chapter_id)
          .single()
      : { data: null };
    if (!chap || chap.coordinator_id !== actor.userId) {
      return {
        error: "You may only manage events for your assigned Masjid.",
        statusCode: 403,
      };
    }
  }

  const { error } = await actor.supabase
    .from("events")
    .update({ status: input.status })
    .eq("id", input.eventId);

  if (error) return { error: error.message, statusCode: 400 };

  await writeModLog(actor.supabase, {
    actorId: actor.userId,
    action: `event_status_${input.status}`,
    targetTable: "events",
    targetId: input.eventId,
  });

  if (ev.status !== "published" && input.status === "published") {
    await notifyEventLifecycle(actor.supabase, {
      eventId: ev.id as string,
      slug: ev.slug as string,
      title: ev.title as string,
      startsAt: ev.starts_at as string,
      locationSummary: ev.location_summary as string,
      chapterId: (ev.chapter_id as string | null) ?? null,
      actorId: actor.userId,
      mode: "published",
    });
  } else if (ev.status === "published" && input.status === "cancelled") {
    await notifyEventLifecycle(actor.supabase, {
      eventId: ev.id as string,
      slug: ev.slug as string,
      title: ev.title as string,
      startsAt: ev.starts_at as string,
      locationSummary: ev.location_summary as string,
      chapterId: (ev.chapter_id as string | null) ?? null,
      actorId: actor.userId,
      mode: "cancelled",
    });
  }

  return {};
}

export async function deleteEventAdminService(
  actor: AdminActor,
  eventId: string
): Promise<AdminMutationResult<{ warning?: string }>> {
  const denied = assertRole<{ warning?: string }>(actor, [
    "chapter_coordinator",
    "moderator",
    "super_admin",
  ]);
  if (denied) return denied;

  const { data: evBeforeDelete } = await actor.supabase
    .from("events")
    .select("id, slug, title, starts_at, location_summary, chapter_id, status")
    .eq("id", eventId)
    .maybeSingle();

  const res = await deleteCuratedEvent(
    {
      eventId,
      actorUserId: actor.userId,
      actorRole: actor.role,
      actorStatus: actor.status,
    },
    { userSupabase: actor.supabase }
  );

  if (res.error) return { error: res.error, statusCode: 400 };

  await writeModLog(actor.supabase, {
    actorId: actor.userId,
    action: "event_deleted",
    targetTable: "events",
    targetId: eventId,
  });

  if (
    evBeforeDelete &&
    evBeforeDelete.status === "published" &&
    new Date(evBeforeDelete.starts_at as string).getTime() > Date.now()
  ) {
    await notifyEventLifecycle(actor.supabase, {
      eventId: evBeforeDelete.id as string,
      slug: evBeforeDelete.slug as string,
      title: evBeforeDelete.title as string,
      startsAt: evBeforeDelete.starts_at as string,
      locationSummary: evBeforeDelete.location_summary as string,
      chapterId: (evBeforeDelete.chapter_id as string | null) ?? null,
      actorId: actor.userId,
      mode: "cancelled",
      overrideLinkUrl: "/events",
    });
  }

  return { data: res.warning ? { warning: res.warning } : undefined };
}

export async function sendEventReminderAdminService(
  actor: AdminActor,
  input: unknown
): Promise<AdminMutationResult<{ sentCount: number }>> {
  const denied = assertRole<{ sentCount: number }>(actor, [
    "chapter_coordinator",
    "moderator",
    "super_admin",
  ]);
  if (denied) return denied;

  const parsed = eventReminderSchema.safeParse(input);
  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "Invalid reminder request.",
      statusCode: 400,
    };
  }

  const { data: ev, error: evErr } = await actor.supabase
    .from("events")
    .select("*")
    .eq("id", parsed.data.eventId)
    .single();

  if (evErr || !ev) return { error: "Event not found.", statusCode: 404 };

  if (actor.role === "chapter_coordinator") {
    const { data: chap } = ev.chapter_id
      ? await actor.supabase
          .from("chapters")
          .select("coordinator_id")
          .eq("id", ev.chapter_id)
          .single()
      : { data: null };
    if (!chap || chap.coordinator_id !== actor.userId) {
      return {
        error: "You may only send reminders for Masjids you coordinate.",
        statusCode: 403,
      };
    }
  }

  if (ev.status !== "published") {
    return {
      error: "Reminders can only be sent for published events.",
      statusCode: 400,
    };
  }

  const eventStartMs = new Date(ev.starts_at as string).getTime();
  if (!Number.isFinite(eventStartMs) || eventStartMs <= Date.now()) {
    return {
      error: "Cannot send a reminder for an event that has already started or passed.",
      statusCode: 400,
    };
  }

  let lastReminderIso = (ev.last_reminder_sent_at as string | null) ?? null;
  if (!lastReminderIso) {
    const { data: recentLog } = await actor.supabase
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
        statusCode: 429,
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
    const { data: chap } = await actor.supabase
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
    const { data: regs } = await actor.supabase
      .from("event_registrations")
      .select("profile_id")
      .eq("event_id", ev.id)
      .not("profile_id", "is", null);

    const recipientIds = [
      ...new Set(
        (regs ?? [])
          .map((r) => r.profile_id as string)
          .filter((id) => id !== actor.userId)
      ),
    ];

    if (recipientIds.length === 0) {
      return {
        error: "No signed-in registered attendees found for this event yet.",
        statusCode: 400,
      };
    }

    await sendDirectNotifications({
      recipientIds,
      type: "event_update",
      title,
      body,
      linkUrl,
    });
    sentCount = recipientIds.length;
  } else {
    const broadcasted = await sendBroadcast(actor.supabase, {
      chapterId: null,
      type: "event_update",
      title,
      body,
      linkUrl,
      createdBy: actor.userId,
    });

    if (!broadcasted) {
      if (!hasSupabaseServiceRole()) {
        return {
          error: "Unable to send broadcast reminder right now.",
          statusCode: 503,
        };
      }
      const admin = createSupabaseAdminClient();
      const { data: activeProfiles } = await admin
        .from("profiles")
        .select("id")
        .eq("status", "active");
      const recipientIds = (activeProfiles ?? [])
        .map((p) => p.id as string)
        .filter((id) => id !== actor.userId);
      await sendDirectNotifications({
        recipientIds,
        type: "event_update",
        title,
        body,
        linkUrl,
      });
      sentCount = recipientIds.length;
    }
  }

  await actor.supabase
    .from("events")
    .update({ last_reminder_sent_at: new Date().toISOString() })
    .eq("id", ev.id);

  await writeModLog(actor.supabase, {
    actorId: actor.userId,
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

  return { data: { sentCount } };
}

export async function deleteEventRegistrationAdminService(
  actor: AdminActor,
  registrationId: string
): Promise<AdminMutationResult> {
  const denied = assertRole(actor, [
    "chapter_coordinator",
    "moderator",
    "super_admin",
  ]);
  if (denied) return denied;

  const { data: reg } = await actor.supabase
    .from("event_registrations")
    .select("id, event_id, profile_id")
    .eq("id", registrationId)
    .single();
  if (!reg) return { error: "Registration not found.", statusCode: 404 };

  const { data: ev } = await actor.supabase
    .from("events")
    .select("chapter_id, title, slug")
    .eq("id", reg.event_id)
    .single();

  if (actor.role === "chapter_coordinator") {
    const { data: chap } = ev?.chapter_id
      ? await actor.supabase
          .from("chapters")
          .select("coordinator_id")
          .eq("id", ev.chapter_id)
          .single()
      : { data: null };
    if (!chap || chap.coordinator_id !== actor.userId) {
      return {
        error: "You may only manage registrations for your assigned Masjid.",
        statusCode: 403,
      };
    }
  }

  const { error } = await actor.supabase
    .from("event_registrations")
    .delete()
    .eq("id", registrationId);

  if (error) return { error: error.message, statusCode: 400 };

  await writeModLog(actor.supabase, {
    actorId: actor.userId,
    action: "event_registration_removed",
    targetTable: "event_registrations",
    targetId: registrationId,
  });

  if (reg.profile_id && reg.profile_id !== actor.userId) {
    await sendDirectNotifications({
      recipientIds: [reg.profile_id as string],
      type: "event_update",
      title: `Event registration updated${ev?.title ? ` · ${ev.title as string}` : ""}`,
      body: "Your event registration was removed by the event administration team.",
      linkUrl: ev?.slug ? `/events/${ev.slug as string}` : "/events",
    });
  }

  return {};
}

export async function upsertResourceAdminService(
  actor: AdminActor,
  input: unknown
): Promise<AdminMutationResult<{ resourceId: string }>> {
  const denied = assertRole<{ resourceId: string }>(actor, ["moderator", "super_admin"]);
  if (denied) return denied;

  const parsed = resourceSchema.safeParse(input);
  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "Invalid resource fields.",
      statusCode: 400,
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
    const { data: prevResource } = await actor.supabase
      .from("resources")
      .select("is_published, document_url")
      .eq("id", parsed.data.id)
      .maybeSingle();

    const { error } = await actor.supabase
      .from("resources")
      .update(payload)
      .eq("id", parsed.data.id);
    if (error) return { error: error.message, statusCode: 400 };

    if (
      prevResource?.document_url &&
      prevResource.document_url !== payload.document_url
    ) {
      await deleteCuratedAssetByUrl(
        actor.supabase,
        prevResource.document_url as string
      );
    }

    await writeModLog(actor.supabase, {
      actorId: actor.userId,
      action: "resource_updated",
      targetTable: "resources",
      targetId: parsed.data.id,
      metadata: { isPublished: payload.is_published },
    });

    if (!prevResource?.is_published && payload.is_published) {
      await notifyPublishedResource(actor.supabase, {
        title: payload.title,
        summary: payload.summary,
        resourceType: payload.resource_type,
        actorId: actor.userId,
      });
    }

    return { data: { resourceId: parsed.data.id } };
  }

  const { data, error } = await actor.supabase
    .from("resources")
    .insert({ ...payload, created_by: actor.userId })
    .select("id")
    .single();
  if (error || !data) {
    return { error: error?.message ?? "Create failed.", statusCode: 400 };
  }

  await writeModLog(actor.supabase, {
    actorId: actor.userId,
    action: "resource_created",
    targetTable: "resources",
    targetId: data.id as string,
    metadata: { title: payload.title },
  });

  if (payload.is_published) {
    await notifyPublishedResource(actor.supabase, {
      title: payload.title,
      summary: payload.summary,
      resourceType: payload.resource_type,
      actorId: actor.userId,
    });
  }

  return { data: { resourceId: data.id as string } };
}

export async function toggleResourcePublishAdminService(
  actor: AdminActor,
  input: { resourceId: string; isPublished: boolean }
): Promise<AdminMutationResult> {
  const denied = assertRole(actor, ["moderator", "super_admin"]);
  if (denied) return denied;

  const { data: prevResource } = await actor.supabase
    .from("resources")
    .select("is_published, title, summary, resource_type")
    .eq("id", input.resourceId)
    .maybeSingle();

  const { error } = await actor.supabase
    .from("resources")
    .update({
      is_published: input.isPublished,
      published_at: input.isPublished ? new Date().toISOString() : null,
    })
    .eq("id", input.resourceId);

  if (error) return { error: error.message, statusCode: 400 };

  await writeModLog(actor.supabase, {
    actorId: actor.userId,
    action: input.isPublished ? "resource_published" : "resource_unpublished",
    targetTable: "resources",
    targetId: input.resourceId,
  });

  if (!prevResource?.is_published && input.isPublished && prevResource) {
    await notifyPublishedResource(actor.supabase, {
      title: prevResource.title as string,
      summary: prevResource.summary as string,
      resourceType: prevResource.resource_type as string,
      actorId: actor.userId,
    });
  }

  return {};
}

export async function deleteResourceAdminService(
  actor: AdminActor,
  resourceId: string
): Promise<AdminMutationResult> {
  const denied = assertRole(actor, ["moderator", "super_admin"]);
  if (denied) return denied;

  const { data: existingResource } = await actor.supabase
    .from("resources")
    .select("document_url")
    .eq("id", resourceId)
    .maybeSingle();

  const { error } = await actor.supabase
    .from("resources")
    .delete()
    .eq("id", resourceId);
  if (error) return { error: error.message, statusCode: 400 };

  await deleteCuratedAssetByUrl(
    actor.supabase,
    (existingResource?.document_url as string | null) ?? null
  );

  await writeModLog(actor.supabase, {
    actorId: actor.userId,
    action: "resource_deleted",
    targetTable: "resources",
    targetId: resourceId,
  });

  return {};
}

export async function moderateCommentAdminService(
  actor: AdminActor,
  input: { commentId: string; status: "approved" | "removed"; reason?: string }
): Promise<AdminMutationResult> {
  const denied = assertRole(actor, ["moderator", "super_admin"]);
  if (denied) return denied;

  const { data: commentRow } = await actor.supabase
    .from("comments")
    .select("author_id, post_id")
    .eq("id", input.commentId)
    .maybeSingle();

  const { error } = await actor.supabase
    .from("comments")
    .update({ status: input.status })
    .eq("id", input.commentId);
  if (error) return { error: error.message, statusCode: 400 };

  await writeModLog(actor.supabase, {
    actorId: actor.userId,
    action: `comment_${input.status}`,
    targetTable: "comments",
    targetId: input.commentId,
    reason: input.reason,
  });

  if (commentRow?.author_id && commentRow.author_id !== actor.userId) {
    await sendDirectNotifications({
      recipientIds: [commentRow.author_id as string],
      type: "system",
      title:
        input.status === "approved"
          ? "Your comment was approved"
          : "A comment was removed by moderators",
      body:
        input.status === "approved"
          ? "Your comment is visible in the discussion."
          : input.reason?.trim()
          ? `Moderator note: ${input.reason.trim()}`
          : "Your comment was removed following moderation review.",
      linkUrl: `/community/post/${commentRow.post_id as string}`,
    });
  }

  return {};
}
