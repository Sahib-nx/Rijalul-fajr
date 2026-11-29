"use client";

import React, { useState, useTransition } from "react";
import type { Chapter, EventItem } from "@/lib/types/database";
import {
  deleteEventAction,
  deleteEventRegistrationAction,
  toggleEventStatusAction,
  upsertEventAction,
} from "@/app/(admin)/actions";
import { useToast } from "@/components/providers/ToastProvider";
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

export function EventsManager({
  events,
  chapters,
  registrations,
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
}) {
  const { toast } = useToast();
  const [pending, startTransition] = useTransition();

  const [editingId, setEditingId] = useState("");
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [chapterId, setChapterId] = useState(chapters[0]?.id ?? "");
  const [summary, setSummary] = useState("");
  const [description, setDescription] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [locationSummary, setLocationSummary] = useState("");
  const [coverImageUrl, setCoverImageUrl] = useState("");
  const [uploadingCover, setUploadingCover] = useState(false);
  const [registrationRequired, setRegistrationRequired] = useState(false);
  const [status, setStatus] = useState<"draft" | "published" | "cancelled">(
    "published"
  );

  const [regEventFilter, setRegEventFilter] = useState("");
  const [confirmDeleteEvent, setConfirmDeleteEvent] =
    useState<EventItem | null>(null);
  const [confirmDeleteRegId, setConfirmDeleteRegId] = useState<string | null>(
    null
  );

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
    setRegistrationRequired(ev.registration_required);
    setStatus(ev.status);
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
    setRegistrationRequired(false);
    setStatus("published");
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
          registrationRequired,
          status,
        });
        if (res.error) {
          toast({ title: "Event error", description: res.error, type: "error" });
          return;
        }
        toast({
          title: editingId ? "Event updated" : "Event saved",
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
    setUploadingCover(true);
    try {
      const fd = new FormData();
      fd.append("kind", "event_cover");
      fd.append("file", file);
      const res = await fetch("/api/admin/curated-upload", {
        method: "POST",
        body: fd,
      });
      const json = (await res.json().catch(() => ({}))) as {
        publicUrl?: string;
        error?: string;
      };
      if (!res.ok || !json.publicUrl) {
        throw new Error(json.error ?? "Cover upload failed.");
      }
      setCoverImageUrl(json.publicUrl);
      toast({ title: "Event cover uploaded", type: "success" });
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
        toast({ title: "Event deleted", type: "success" });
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
            <FieldLabel htmlFor="ev-chapter">Organising Chapter</FieldLabel>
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

        <div>
          <FieldLabel htmlFor="ev-cover">Cover Image URL or Upload (optional)</FieldLabel>
          <div className="flex flex-col sm:flex-row gap-2">
            <TextInput
              id="ev-cover"
              type="url"
              value={coverImageUrl}
              onChange={(e) => setCoverImageUrl(e.target.value)}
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
          </div>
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
              render: (ev) => (
                <div className="flex flex-wrap justify-end gap-1.5">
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
              ),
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
    </div>
  );
}
