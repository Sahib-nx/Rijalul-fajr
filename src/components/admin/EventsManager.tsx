"use client";

import React, { useState, useTransition } from "react";
import { BellRing } from "lucide-react";
import type { Chapter, EventItem, UserRole } from "@/lib/types/database";
import {
  deleteEventAction,
  deleteEventRegistrationAction,
  sendEventReminderAction,
  toggleEventStatusAction,
  upsertEventAction,
} from "@/app/(admin)/actions";
import { useToast } from "@/components/providers/ToastProvider";
import { processCoverImageForUpload } from "@/lib/media/client-image-processor";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { DataTable } from "@/components/ui/DataTable";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  FieldLabel,
  SelectInput,
  TextareaInput,
  TextInput,
} from "@/components/ui/FormFields";

function toLocalDatetimeValue(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso.slice(0, 16);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(
    dt.getHours()
  )}:${pad(dt.getMinutes())}`;
}

function slugify(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const REMINDER_OFFSET_OPTIONS: Array<{ day: number; label: string }> = [
  { day: 5, label: "5 days before" },
  { day: 4, label: "4 days before" },
  { day: 3, label: "3 days before" },
  { day: 2, label: "2 days before" },
  { day: 1, label: "1 day before" },
  { day: 0, label: "Same day (morning)" },
];

export function EventsManager({
  events,
  chapters,
  registrations,
  currentUserRole,
}: {
  events: EventItem[];
  chapters: Chapter[];
  registrations: Array<{
    id: string;
    event_id: string;
    registrant_name: string;
    registrant_email: string;
    participant_type: string;
    guardian_confirmed: boolean;
    notes: string | null;
    created_at: string;
  }>;
  currentUserRole?: UserRole;
}) {
  const { toast } = useToast();
  const [pending, startTransition] = useTransition();
  const isSuperAdmin = currentUserRole === "super_admin";

  const [editingId, setEditingId] = useState("");
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [chapterId, setChapterId] = useState(chapters[0]?.id ?? "");
  const [summary, setSummary] = useState("");
  const [description, setDescription] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [locationSummary, setLocationSummary] = useState("");
  const [coverImageUrl, setCoverImageUrl] = useState("");
  const [coverMediaAssetId, setCoverMediaAssetId] = useState("");
  const [coverUsageWarning, setCoverUsageWarning] = useState<string | null>(
    null
  );
  const [overrideUsageGuard, setOverrideUsageGuard] = useState(false);
  const [overrideReason, setOverrideReason] = useState("");
  const [uploadingCover, setUploadingCover] = useState(false);
  const [registrationRequired, setRegistrationRequired] = useState(false);
  const [status, setStatus] = useState<"draft" | "published" | "cancelled">(
    "published"
  );
  const [reminderDaysBefore, setReminderDaysBefore] = useState<number[]>([5, 1]);

  const [regEventFilter, setRegEventFilter] = useState("");
  const [confirmDeleteEvent, setConfirmDeleteEvent] =
    useState<EventItem | null>(null);
  const [confirmDeleteRegId, setConfirmDeleteRegId] = useState<string | null>(
    null
  );
  const [reminderTarget, setReminderTarget] = useState<EventItem | null>(null);
  const [reminderAudience, setReminderAudience] = useState<
    "all_members" | "registered_only"
  >("all_members");
  const [reminderNote, setReminderNote] = useState("");

  function toggleReminderDay(day: number) {
    setReminderDaysBefore((prev) =>
      prev.includes(day)
        ? prev.filter((d) => d !== day)
        : [...prev, day].sort((a, b) => b - a)
    );
  }

  function loadForEdit(ev: EventItem) {
    setEditingId(ev.id);
    setTitle(ev.title);
    setSlug(ev.slug);
    setChapterId(ev.chapter_id ?? "");
    setSummary(ev.summary);
    setDescription(ev.description);
    setStartsAt(toLocalDatetimeValue(ev.starts_at));
    setLocationSummary(ev.location_summary);
    setCoverImageUrl(ev.cover_image_url ?? "");
    setCoverMediaAssetId(ev.cover_media_asset_id ?? "");
    setCoverUsageWarning(null);
    setRegistrationRequired(ev.registration_required);
    setStatus(ev.status);
    setReminderDaysBefore(ev.reminder_days_before ?? [5, 1]);
  }

  function resetForm() {
    setEditingId("");
    setTitle("");
    setSlug("");
    setChapterId(chapters[0]?.id ?? "");
    setSummary("");
    setDescription("");
    setStartsAt("");
    setLocationSummary("");
    setCoverImageUrl("");
    setCoverMediaAssetId("");
    setCoverUsageWarning(null);
    setOverrideUsageGuard(false);
    setOverrideReason("");
    setRegistrationRequired(false);
    setStatus("published");
    setReminderDaysBefore([5, 1]);
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      try {
        const res = await upsertEventAction({
          id: editingId || undefined,
          title,
          slug: slug || slugify(title),
          chapterId,
          summary,
          description,
          startsAt,
          locationSummary,
          coverImageUrl,
          coverMediaAssetId: coverMediaAssetId || null,
          registrationRequired,
          status,
          reminderDaysBefore,
        });
        if (res.error) {
          toast({ title: "Event error", description: res.error, type: "error" });
          return;
        }
        toast({
          title: editingId ? "Event updated" : "Event saved",
          description: res.warning,
          type: "success",
        });
        resetForm();
      } catch {
        toast({
          title: "Connection error",
          description: "Unable to save event right now.",
          type: "error",
        });
      }
    });
  }

  async function handleCoverUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (isSuperAdmin && overrideUsageGuard && overrideReason.trim().length < 10) {
      toast({
        title: "Override reason required",
        description: "Please enter at least 10 characters explaining the usage-guard override.",
        type: "error",
      });
      return;
    }

    setUploadingCover(true);
    setCoverUsageWarning(null);
    try {
      const optimizedCover = await processCoverImageForUpload(file);

      // 1. Create durable upload intent + obtain server-signed Cloudinary upload params
      const signRes = await fetch("/api/media/sign-upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          purpose: "event_cover",
          overrideUsageGuard: isSuperAdmin ? overrideUsageGuard : false,
          overrideReason:
            isSuperAdmin && overrideUsageGuard ? overrideReason.trim() : undefined,
        }),
      });
      const signJson = (await signRes.json().catch(() => ({}))) as {
        intentId?: string;
        usageWarning?: string | null;
        signedUpload?: {
          apiKey: string;
          signature: string;
          uploadUrl: string;
          params: {
            public_id: string;
            folder: string;
            type: "upload";
            overwrite: "false";
            transformation: string;
            context: string;
            timestamp: number;
          };
        };
        error?: string;
      };
      if (!signRes.ok || !signJson.intentId || !signJson.signedUpload) {
        throw new Error(
          signJson.error ?? "Unable to authorise curated Cloudinary upload."
        );
      }

      if (signJson.usageWarning) {
        setCoverUsageWarning(signJson.usageWarning);
      }

      // 2. Direct browser upload to Cloudinary using signed params only
      const { signedUpload } = signJson;
      const cloudFd = new FormData();
      cloudFd.append("file", optimizedCover);
      cloudFd.append("api_key", signedUpload.apiKey);
      cloudFd.append("signature", signedUpload.signature);
      cloudFd.append("public_id", signedUpload.params.public_id);
      cloudFd.append("folder", signedUpload.params.folder);
      cloudFd.append("type", signedUpload.params.type);
      cloudFd.append("overwrite", signedUpload.params.overwrite);
      cloudFd.append("transformation", signedUpload.params.transformation);
      cloudFd.append("context", signedUpload.params.context);
      cloudFd.append("timestamp", String(signedUpload.params.timestamp));

      const cloudRes = await fetch(signedUpload.uploadUrl, {
        method: "POST",
        body: cloudFd,
      });
      const cloudJson = (await cloudRes.json().catch(() => ({}))) as {
        version?: number;
        signature?: string;
        error?: { message?: string };
      };
      if (!cloudRes.ok || !cloudJson.version || !cloudJson.signature) {
        throw new Error(
          cloudJson.error?.message ?? "Direct Cloudinary upload failed."
        );
      }

      // 3. Server-side verification & media_assets persistence
      const confirmRes = await fetch("/api/media/confirm-upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          intentId: signJson.intentId,
          version: cloudJson.version,
          signature: cloudJson.signature,
        }),
      });
      const confirmJson = (await confirmRes.json().catch(() => ({}))) as {
        asset?: { id: string; secure_url: string };
        error?: string;
      };
      if (!confirmRes.ok || !confirmJson.asset?.id || !confirmJson.asset?.secure_url) {
        throw new Error(confirmJson.error ?? "Cover upload verification failed.");
      }

      setCoverImageUrl(confirmJson.asset.secure_url);
      setCoverMediaAssetId(confirmJson.asset.id);
      setOverrideUsageGuard(false);
      setOverrideReason("");
      toast({ title: "Event cover uploaded & verified", type: "success" });
    } catch (err) {
      toast({
        title: "Cover upload failed",
        description: err instanceof Error ? err.message : "Error uploading cover.",
        type: "error",
      });
    } finally {
      setUploadingCover(false);
    }
  }

  function handleQuickStatus(
    ev: EventItem,
    nextStatus: "draft" | "published" | "cancelled"
  ) {
    startTransition(async () => {
      try {
        const res = await toggleEventStatusAction(ev.id, nextStatus);
        if (res.error) {
          toast({
            title: "Update failed",
            description: res.error,
            type: "error",
          });
          return;
        }
        toast({ title: `Event marked ${nextStatus}`, type: "success" });
      } catch {
        toast({
          title: "Connection error",
          description: "Unable to update event status right now.",
          type: "error",
        });
      }
    });
  }

  function executeDeleteEvent(eventId: string) {
    startTransition(async () => {
      try {
        const res = await deleteEventAction(eventId);
        if (res.error) {
          toast({
            title: "Delete failed",
            description: res.error,
            type: "error",
          });
          return;
        }
        setConfirmDeleteEvent(null);
        toast({
          title: "Event deleted",
          description: res.warning,
          type: "success",
        });
      } catch {
        setConfirmDeleteEvent(null);
        toast({
          title: "Connection error",
          description: "Unable to delete event right now.",
          type: "error",
        });
      }
    });
  }

  function executeDeleteRegistration(regId: string) {
    startTransition(async () => {
      try {
        const res = await deleteEventRegistrationAction(regId);
        if (res.error) {
          toast({
            title: "Remove failed",
            description: res.error,
            type: "error",
          });
          return;
        }
        setConfirmDeleteRegId(null);
        toast({ title: "Registration removed", type: "success" });
      } catch {
        setConfirmDeleteRegId(null);
        toast({
          title: "Connection error",
          description: "Unable to remove registration right now.",
          type: "error",
        });
      }
    });
  }

  function openReminderModal(ev: EventItem) {
    setReminderTarget(ev);
    setReminderAudience("all_members");
    setReminderNote("");
  }

  function executeSendReminder(e: React.FormEvent) {
    e.preventDefault();
    if (!reminderTarget) return;
    startTransition(async () => {
      try {
        const res = await sendEventReminderAction({
          eventId: reminderTarget.id,
          audience: reminderAudience,
          customNote: reminderNote,
        });
        if (res.error) {
          toast({
            title: "Reminder not sent",
            description: res.error,
            type: "error",
          });
          return;
        }
        setReminderTarget(null);
        setReminderNote("");
        toast({
          title: "Event reminder sent",
          description:
            reminderAudience === "registered_only"
              ? `Notified ${res.sentCount ?? 0} registered attendee(s).`
              : "Broadcast reminder delivered to active community members.",
          type: "success",
        });
      } catch {
        toast({
          title: "Connection error",
          description: "Unable to send event reminder right now.",
          type: "error",
        });
      }
    });
  }

  const eventNameMap = new Map(events.map((e) => [e.id, e.title]));
  const filteredRegs = regEventFilter
    ? registrations.filter((r) => r.event_id === regEventFilter)
    : registrations;

  return (
    <div className="space-y-10">
      <form
        onSubmit={handleSubmit}
        className="rounded-2xl border border-[#183D32]/12 bg-white p-6 space-y-4"
      >
        <div className="flex items-center justify-between">
          <h2 className="font-serif text-2xl font-semibold text-[#183D32]">
            {editingId ? "Edit Event" : "Create Event"}
          </h2>
          {editingId && (
            <Button type="button" variant="ghost" size="sm" onClick={resetForm}>
              Cancel edit
            </Button>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <FieldLabel htmlFor="ev-title" required>
              Event Title
            </FieldLabel>
            <TextInput
              id="ev-title"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (!editingId) setSlug(slugify(e.target.value));
              }}
              required
            />
          </div>

          <div>
            <FieldLabel htmlFor="ev-slug" required>
              Slug
            </FieldLabel>
            <TextInput
              id="ev-slug"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              required
            />
          </div>

          <div>
            <FieldLabel htmlFor="ev-chapter">Organising Masjid</FieldLabel>
            <SelectInput
              id="ev-chapter"
              value={chapterId}
              onChange={(e) => setChapterId(e.target.value)}
            >
              <option value="">Valley-wide / General</option>
              {chapters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.district})
                </option>
              ))}
            </SelectInput>
          </div>

          <div>
            <FieldLabel htmlFor="ev-start" required>
              Start Date &amp; Time
            </FieldLabel>
            <TextInput
              id="ev-start"
              type="datetime-local"
              value={startsAt}
              onChange={(e) => setStartsAt(e.target.value)}
              required
            />
          </div>

          <div>
            <FieldLabel htmlFor="ev-loc" required>
              Location Summary
            </FieldLabel>
            <TextInput
              id="ev-loc"
              value={locationSummary}
              onChange={(e) => setLocationSummary(e.target.value)}
              required
              placeholder="Masjid name & locality"
            />
          </div>

          <div>
            <FieldLabel htmlFor="ev-status" required>
              Status
            </FieldLabel>
            <SelectInput
              id="ev-status"
              value={status}
              onChange={(e) =>
                setStatus(
                  e.target.value as "draft" | "published" | "cancelled"
                )
              }
            >
              <option value="published">Published</option>
              <option value="draft">Draft</option>
              <option value="cancelled">Cancelled</option>
            </SelectInput>
          </div>
        </div>

        <div className="space-y-2">
          <FieldLabel htmlFor="ev-cover">Cover Image URL or Upload (optional)</FieldLabel>
          <div className="flex flex-col sm:flex-row gap-2">
            <TextInput
              id="ev-cover"
              type="url"
              value={coverImageUrl}
              onChange={(e) => {
                setCoverImageUrl(e.target.value);
                setCoverMediaAssetId("");
              }}
              placeholder="https://... or upload an image"
            />
            <label className="inline-flex shrink-0 items-center justify-center rounded-xl border border-[#183D32]/25 px-4 py-2 text-xs font-medium text-[#183D32] hover:bg-[#DCE6DE]/40 cursor-pointer">
              {uploadingCover ? "Uploading..." : "Upload Cover"}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                disabled={uploadingCover}
                onChange={handleCoverUpload}
                className="sr-only"
              />
            </label>
            {coverImageUrl && (
              <button
                type="button"
                onClick={() => {
                  setCoverImageUrl("");
                  setCoverMediaAssetId("");
                }}
                className="inline-flex shrink-0 items-center justify-center rounded-xl border border-[#183D32]/20 px-3 py-2 text-xs font-medium text-[#4D5E57] hover:bg-[#F3F1E8]"
              >
                Clear
              </button>
            )}
          </div>
          {coverUsageWarning && (
            <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              {coverUsageWarning}
            </p>
          )}
          {isSuperAdmin && (
            <div className="rounded-xl border border-[#183D32]/10 bg-[#F3F1E8]/45 p-3 space-y-2">
              <label className="flex items-center gap-2 text-xs font-medium text-[#183D32] cursor-pointer">
                <input
                  type="checkbox"
                  checked={overrideUsageGuard}
                  onChange={(e) => setOverrideUsageGuard(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-[#183D32]/30"
                />
                Override Cloudinary usage guard for urgent event cover (Super Admin only)
              </label>
              {overrideUsageGuard && (
                <TextInput
                  type="text"
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  placeholder="Required audit reason (min 10 characters)"
                  maxLength={500}
                />
              )}
            </div>
          )}
        </div>

        <div>
          <FieldLabel htmlFor="ev-summary" required>
            Short Summary
          </FieldLabel>
          <TextInput
            id="ev-summary"
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            required
          />
        </div>

        <div>
          <FieldLabel htmlFor="ev-desc" required>
            Full Description
          </FieldLabel>
          <TextareaInput
            id="ev-desc"
            rows={4}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            required
          />
        </div>

        <label className="flex items-center gap-2 text-xs font-medium text-[#183D32] cursor-pointer">
          <input
            type="checkbox"
            checked={registrationRequired}
            onChange={(e) => setRegistrationRequired(e.target.checked)}
            className="h-4 w-4 rounded border-[#183D32]/30"
          />
          Require advance registration on event page
        </label>

        <div className="rounded-xl border border-[#183D32]/12 bg-[#F3F1E8]/55 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-[#183D32]">
                Automatic Pre-Event Reminders
              </p>
              <p className="text-[11px] text-[#4D5E57]">
                Notifications clear automatically after 5 days. Pick when to
                re-notify members automatically (daily check at 07:30 AM IST), or
                use manual reminders below.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setReminderDaysBefore([5, 1])}
                className="rounded-lg border border-[#183D32]/20 bg-white px-2.5 py-1 text-[11px] font-medium text-[#183D32] hover:bg-[#DCE6DE]/50"
              >
                Recommended (5d &amp; 1d)
              </button>
              <button
                type="button"
                onClick={() => setReminderDaysBefore([5, 4, 3, 2, 1, 0])}
                className="rounded-lg border border-[#183D32]/20 bg-white px-2.5 py-1 text-[11px] font-medium text-[#183D32] hover:bg-[#DCE6DE]/50"
              >
                Daily (last 5 days)
              </button>
              <button
                type="button"
                onClick={() => setReminderDaysBefore([])}
                className="rounded-lg border border-[#183D32]/20 bg-white px-2.5 py-1 text-[11px] font-medium text-[#4D5E57] hover:bg-white"
              >
                Manual only
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-3">
            {REMINDER_OFFSET_OPTIONS.map((opt) => (
              <label
                key={opt.day}
                className="inline-flex items-center gap-1.5 text-xs text-[#183D32] cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={reminderDaysBefore.includes(opt.day)}
                  onChange={() => toggleReminderDay(opt.day)}
                  className="h-3.5 w-3.5 rounded border-[#183D32]/30"
                />
                {opt.label}
              </label>
            ))}
          </div>
        </div>

        <Button type="submit" loading={pending}>
          {editingId ? "Update Event" : "Save Event"}
        </Button>
      </form>

      {/* Events List */}
      <div className="space-y-4">
        <h2 className="font-serif text-2xl font-semibold text-[#183D32]">
          Managed Events ({events.length})
        </h2>
        <DataTable<EventItem>
          rows={events}
          rowKey={(ev) => ev.id}
          emptyMessage="No events created yet."
          columns={[
            {
              key: "title",
              header: "Event",
              render: (ev) => (
                <div>
                  <p className="font-semibold text-[#183D32]">{ev.title}</p>
                  <p className="text-[11px] text-[#4D5E57]">
                    {ev.location_summary}
                  </p>
                  {ev.last_reminder_sent_at && (
                    <p className="mt-0.5 text-[11px] text-[#8A6D3B]">
                      Last reminded{" "}
                      {new Intl.DateTimeFormat("en-IN", {
                        day: "numeric",
                        month: "short",
                        hour: "numeric",
                        minute: "2-digit",
                      }).format(new Date(ev.last_reminder_sent_at))}
                    </p>
                  )}
                </div>
              ),
            },
            {
              key: "date",
              header: "Scheduled",
              render: (ev) => (
                <span className="text-xs text-[#4D5E57]">
                  {new Intl.DateTimeFormat("en-IN", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                    hour: "numeric",
                    minute: "2-digit",
                  }).format(new Date(ev.starts_at))}
                </span>
              ),
            },
            {
              key: "status",
              header: "Status",
              render: (ev) => (
                <Badge
                  tone={
                    ev.status === "published"
                      ? "sage"
                      : ev.status === "cancelled"
                      ? "danger"
                      : "neutral"
                  }
                >
                  {ev.status}
                </Badge>
              ),
            },
            {
              key: "actions",
              header: "Actions",
              className: "text-right",
              render: (ev) => {
                const isUpcomingPublished =
                  ev.status === "published" &&
                  new Date(ev.starts_at).getTime() > Date.now();
                return (
                <div className="flex flex-wrap justify-end gap-1.5">
                  {isUpcomingPublished && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => openReminderModal(ev)}
                    >
                      <BellRing className="h-3.5 w-3.5" />
                      Remind
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => loadForEdit(ev)}
                  >
                    Edit
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    loading={pending}
                    onClick={() =>
                      handleQuickStatus(
                        ev,
                        ev.status === "published" ? "draft" : "published"
                      )
                    }
                  >
                    {ev.status === "published" ? "Unpublish" : "Publish"}
                  </Button>
                  {ev.status !== "cancelled" && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      loading={pending}
                      onClick={() => handleQuickStatus(ev, "cancelled")}
                    >
                      Cancel
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="danger"
                    onClick={() => setConfirmDeleteEvent(ev)}
                  >
                    Delete
                  </Button>
                </div>
                );
              },
            },
          ]}
        />
      </div>

      {/* Private Event Registrations */}
      <div className="rounded-2xl border border-[#183D32]/12 bg-white p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="font-serif text-2xl font-semibold text-[#183D32]">
            Event Registrations ({filteredRegs.length})
          </h2>
          {events.length > 0 && (
            <SelectInput
              aria-label="Filter registrations by event"
              value={regEventFilter}
              onChange={(e) => setRegEventFilter(e.target.value)}
              className="sm:w-64"
            >
              <option value="">All Events</option>
              {events.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.title}
                </option>
              ))}
            </SelectInput>
          )}
        </div>

        {filteredRegs.length === 0 ? (
          <p className="text-sm text-[#4D5E57]">
            No event registrations recorded yet.
          </p>
        ) : (
          <div className="divide-y divide-[#183D32]/10 text-xs">
            {filteredRegs.map((reg) => (
              <div
                key={reg.id}
                className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[#183D32]">
                      {reg.registrant_name} ({reg.registrant_email})
                    </span>
                    <Badge tone="sage">
                      {reg.participant_type === "parent_for_minor"
                        ? "Parent for Youth"
                        : "Adult"}
                    </Badge>
                  </div>
                  <p className="text-[#4D5E57]">
                    Event: {eventNameMap.get(reg.event_id) ?? "Event"}
                    {reg.notes ? ` · Note: ${reg.notes}` : ""}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setConfirmDeleteRegId(reg.id)}
                  className="!text-[#8B2E2E]"
                >
                  Remove
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(confirmDeleteEvent)}
        title="Delete event permanently?"
        description={`Deleting "${confirmDeleteEvent?.title ?? "this event"}" will also remove all associated registrations.`}
        confirmLabel="Delete Event"
        loading={pending}
        onCancel={() => setConfirmDeleteEvent(null)}
        onConfirm={() => {
          if (confirmDeleteEvent) executeDeleteEvent(confirmDeleteEvent.id);
        }}
      />

      <ConfirmDialog
        open={Boolean(confirmDeleteRegId)}
        title="Remove registration?"
        description="This removes the registrant entry from this event."
        confirmLabel="Remove Registration"
        loading={pending}
        onCancel={() => setConfirmDeleteRegId(null)}
        onConfirm={() => {
          if (confirmDeleteRegId) executeDeleteRegistration(confirmDeleteRegId);
        }}
      />

      {reminderTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#17221E]/45 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="event-reminder-dialog-title"
        >
          <form
            onSubmit={executeSendReminder}
            className="w-full max-w-md rounded-2xl border border-[#183D32]/15 bg-white p-6 shadow-xl space-y-4"
          >
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#C6A66A]">
                Event Reminder
              </p>
              <h3
                id="event-reminder-dialog-title"
                className="mt-1 font-serif text-xl font-semibold text-[#183D32]"
              >
                {reminderTarget.title}
              </h3>
              <p className="mt-1 text-xs text-[#4D5E57]">
                Sends a fresh notification (retained for 5 days). A 12-hour
                cooldown applies per event to prevent accidental duplicate
                alerts.
              </p>
            </div>

            <div>
              <FieldLabel htmlFor="rem-audience">Audience</FieldLabel>
              <SelectInput
                id="rem-audience"
                value={reminderAudience}
                onChange={(e) =>
                  setReminderAudience(
                    e.target.value as "all_members" | "registered_only"
                  )
                }
              >
                <option value="all_members">
                  All active community members (1 broadcast row)
                </option>
                {reminderTarget.registration_required && (
                  <option value="registered_only">
                    Signed-in registered attendees only
                  </option>
                )}
              </SelectInput>
            </div>

            <div>
              <FieldLabel htmlFor="rem-note">
                Optional Note for Members
              </FieldLabel>
              <TextareaInput
                id="rem-note"
                rows={3}
                maxLength={240}
                value={reminderNote}
                onChange={(e) => setReminderNote(e.target.value)}
                placeholder="e.g. Please arrive 15 minutes before Fajr Iqamah."
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={pending}
                onClick={() => setReminderTarget(null)}
              >
                Cancel
              </Button>
              <Button type="submit" size="sm" loading={pending}>
                <BellRing className="h-3.5 w-3.5" />
                Send Reminder
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
