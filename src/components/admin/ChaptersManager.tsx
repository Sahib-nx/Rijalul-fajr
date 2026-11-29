"use client";

import React, { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { KASHMIR_DISTRICTS } from "@/lib/constants/districts";
import type { Chapter, JoinRequestItem, Profile } from "@/lib/types/database";
import {
  addChapterMemberAction,
  publishChapterAnnouncementAction,
  removeChapterAnnouncementAction,
  removeChapterMemberAction,
  reviewJoinRequestAction,
  toggleChapterStatusAction,
  upsertChapterAction,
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

function slugify(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export interface AdminChapterMemberRow {
  id: string;
  chapter_id: string;
  profile_id: string;
  joined_at: string;
  display_name: string;
  district: string | null;
}

export interface AdminAnnouncementRow {
  id: string;
  chapter_id: string;
  content: string;
  status: string;
  created_at: string;
}

export function ChaptersManager({
  chapters,
  coordinators,
  joinRequests,
  chapterMembers,
  activeMembers,
  announcements,
  isSuperAdmin,
  viewerRole,
}: {
  chapters: Chapter[];
  coordinators: Profile[];
  joinRequests: JoinRequestItem[];
  chapterMembers: AdminChapterMemberRow[];
  activeMembers: Array<{ id: string; display_name: string; district: string | null }>;
  announcements: AdminAnnouncementRow[];
  isSuperAdmin: boolean;
  viewerRole: string;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [pending, startTransition] = useTransition();
  const isCoordinator = viewerRole === "chapter_coordinator";

  const [editingId, setEditingId] = useState<string>("");
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [district, setDistrict] = useState<string>(KASHMIR_DISTRICTS[9]);
  const [area, setArea] = useState("");
  const [description, setDescription] = useState("");
  const [approvedContact, setApprovedContact] = useState("");
  const [coordinatorId, setCoordinatorId] = useState("");
  const [status, setStatus] = useState<"pending" | "active" | "inactive">(
    "active"
  );

  // Chapter membership management state
  const [selectedChapterFilter, setSelectedChapterFilter] = useState<string>(
    chapters[0]?.id ?? ""
  );
  const [memberToAdd, setMemberToAdd] = useState<string>("");
  const [confirmRemoveMembership, setConfirmRemoveMembership] =
    useState<AdminChapterMemberRow | null>(null);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [announcementText, setAnnouncementText] = useState("");
  const [confirmRemoveAnnouncement, setConfirmRemoveAnnouncement] =
    useState<AdminAnnouncementRow | null>(null);

  function loadForEdit(ch: Chapter) {
    setEditingId(ch.id);
    setName(ch.name);
    setSlug(ch.slug);
    setDistrict(ch.district);
    setArea(ch.area);
    setDescription(ch.description);
    setApprovedContact(ch.approved_contact ?? "");
    setCoordinatorId(ch.coordinator_id ?? "");
    setStatus(ch.status);
  }

  function resetForm() {
    setEditingId("");
    setName("");
    setSlug("");
    setDistrict(KASHMIR_DISTRICTS[9]);
    setArea("");
    setDescription("");
    setApprovedContact("");
    setCoordinatorId("");
    setStatus("active");
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      try {
        const res = await upsertChapterAction({
          id: editingId || undefined,
          name,
          slug: slug || slugify(name),
          district,
          area,
          description,
          approvedContact,
          coordinatorId,
          status,
        });
        if (res.error) {
          toast({ title: "Save failed", description: res.error, type: "error" });
          return;
        }
        toast({
          title: editingId ? "Chapter updated" : "Chapter created",
          type: "success",
        });
        resetForm();
        router.refresh();
      } catch {
        toast({
          title: "Connection error",
          description: "Could not save chapter right now. Please try again.",
          type: "error",
        });
      }
    });
  }

  function handleToggleStatus(ch: Chapter) {
    const nextStatus = ch.status === "active" ? "inactive" : "active";
    startTransition(async () => {
      try {
        const res = await toggleChapterStatusAction(ch.id, nextStatus);
        if (res.error) {
          toast({
            title: "Status update failed",
            description: res.error,
            type: "error",
          });
          return;
        }
        toast({ title: `Chapter marked ${nextStatus}`, type: "success" });
        router.refresh();
      } catch {
        toast({
          title: "Connection error",
          description: "Unable to update chapter status.",
          type: "error",
        });
      }
    });
  }

  function handleAddMember(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedChapterFilter || !memberToAdd) return;
    startTransition(async () => {
      try {
        const res = await addChapterMemberAction(
          selectedChapterFilter,
          memberToAdd
        );
        if (res.error) {
          toast({
            title: "Could not add member",
            description: res.error,
            type: "error",
          });
          return;
        }
        setMemberToAdd("");
        toast({ title: "Member added to chapter", type: "success" });
        router.refresh();
      } catch {
        toast({
          title: "Connection error",
          description: "Unable to add member right now.",
          type: "error",
        });
      }
    });
  }

  function handleRemoveMembership(row: AdminChapterMemberRow) {
    startTransition(async () => {
      try {
        const res = await removeChapterMemberAction(row.id, row.chapter_id);
        if (res.error) {
          toast({
            title: "Removal failed",
            description: res.error,
            type: "error",
          });
          return;
        }
        setConfirmRemoveMembership(null);
        toast({ title: "Member removed from chapter", type: "success" });
        router.refresh();
      } catch {
        setConfirmRemoveMembership(null);
        toast({
          title: "Connection error",
          description: "Unable to remove chapter member right now.",
          type: "error",
        });
      }
    });
  }

  function handleReviewJoin(
    requestId: string,
    decision: "approved" | "rejected"
  ) {
    startTransition(async () => {
      try {
        const res = await reviewJoinRequestAction(
          requestId,
          decision,
          reviewNotes[requestId]
        );
        if (res.error) {
          toast({
            title: "Review failed",
            description: res.error,
            type: "error",
          });
          return;
        }
        toast({
          title: res.autoEnrolled
            ? "Application approved & member enrolled"
            : `Application ${decision}`,
          type: "success",
        });
        router.refresh();
      } catch {
        toast({
          title: "Connection error",
          description: "Unable to submit application decision right now.",
          type: "error",
        });
      }
    });
  }

  function handlePublishAnnouncement(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedChapterFilter || !announcementText.trim()) return;
    startTransition(async () => {
      try {
        const res = await publishChapterAnnouncementAction(
          selectedChapterFilter,
          announcementText
        );
        if (res.error) {
          toast({
            title: "Announcement failed",
            description: res.error,
            type: "error",
          });
          return;
        }
        setAnnouncementText("");
        toast({ title: "Chapter announcement published", type: "success" });
        router.refresh();
      } catch {
        toast({
          title: "Connection error",
          description: "Unable to publish announcement right now.",
          type: "error",
        });
      }
    });
  }

  function handleRemoveAnnouncement(row: AdminAnnouncementRow) {
    startTransition(async () => {
      try {
        const res = await removeChapterAnnouncementAction(
          row.id,
          row.chapter_id
        );
        if (res.error) {
          toast({
            title: "Removal failed",
            description: res.error,
            type: "error",
          });
          return;
        }
        setConfirmRemoveAnnouncement(null);
        toast({ title: "Announcement removed", type: "success" });
        router.refresh();
      } catch {
        setConfirmRemoveAnnouncement(null);
        toast({
          title: "Connection error",
          description: "Unable to remove announcement right now.",
          type: "error",
        });
      }
    });
  }

  const chapterMap = new Map(chapters.map((c) => [c.id, c.name]));
  const filteredMemberships = selectedChapterFilter
    ? chapterMembers.filter((m) => m.chapter_id === selectedChapterFilter)
    : chapterMembers;

  return (
    <div className="space-y-10">
      {(isSuperAdmin || (isCoordinator && editingId)) && (
        <form
          onSubmit={handleSubmit}
          className="rounded-2xl border border-[#183D32]/12 bg-white p-6 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="font-serif text-2xl font-semibold text-[#183D32]">
              {editingId ? "Edit Chapter" : "Create New Chapter"}
            </h2>
            {editingId && (
              <Button type="button" variant="ghost" size="sm" onClick={resetForm}>
                Cancel edit
              </Button>
            )}
          </div>

          {isSuperAdmin && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <FieldLabel htmlFor="ch-name" required>
                  Chapter Name
                </FieldLabel>
                <TextInput
                  id="ch-name"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (!editingId) setSlug(slugify(e.target.value));
                  }}
                  required
                  placeholder="e.g., Masjid Hamza — Soura Chapter"
                />
              </div>

              <div>
                <FieldLabel htmlFor="ch-slug" required>
                  URL Slug
                </FieldLabel>
                <TextInput
                  id="ch-slug"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  required
                  placeholder="masjid-hamza-soura"
                />
              </div>

              <div>
                <FieldLabel htmlFor="ch-district" required>
                  District
                </FieldLabel>
                <SelectInput
                  id="ch-district"
                  value={district}
                  onChange={(e) => setDistrict(e.target.value)}
                >
                  {KASHMIR_DISTRICTS.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </SelectInput>
              </div>

              <div>
                <FieldLabel htmlFor="ch-area" required>
                  Area / Locality
                </FieldLabel>
                <TextInput
                  id="ch-area"
                  value={area}
                  onChange={(e) => setArea(e.target.value)}
                  required
                  placeholder="Soura, Srinagar"
                />
              </div>

              <div>
                <FieldLabel htmlFor="ch-coord">Assigned Coordinator</FieldLabel>
                <SelectInput
                  id="ch-coord"
                  value={coordinatorId}
                  onChange={(e) => setCoordinatorId(e.target.value)}
                >
                  <option value="">Unassigned</option>
                  {coordinators.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.display_name} ({c.role.replace("_", " ")})
                    </option>
                  ))}
                </SelectInput>
              </div>

              <div>
                <FieldLabel htmlFor="ch-status" required>
                  Status
                </FieldLabel>
                <SelectInput
                  id="ch-status"
                  value={status}
                  onChange={(e) =>
                    setStatus(
                      e.target.value as "pending" | "active" | "inactive"
                    )
                  }
                >
                  <option value="active">Active (Public)</option>
                  <option value="pending">Pending</option>
                  <option value="inactive">Inactive</option>
                </SelectInput>
              </div>
            </div>
          )}

          <div>
            <FieldLabel htmlFor="ch-contact">
              Approved Contact Info (optional, shown on chapter page)
            </FieldLabel>
            <TextInput
              id="ch-contact"
              value={approvedContact}
              onChange={(e) => setApprovedContact(e.target.value)}
              placeholder="Public coordinator email or Masjid office hours"
            />
          </div>

          <div>
            <FieldLabel htmlFor="ch-desc" required>
              Description
            </FieldLabel>
            <TextareaInput
              id="ch-desc"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              required
            />
          </div>

          <Button type="submit" loading={pending}>
            {editingId ? "Update Chapter" : "Create Chapter"}
          </Button>
        </form>
      )}

      {/* Chapters Table */}
      <div className="space-y-4">
        <h2 className="font-serif text-2xl font-semibold text-[#183D32]">
          Chapters ({chapters.length})
        </h2>
        <DataTable<Chapter>
          rows={chapters}
          rowKey={(ch) => ch.id}
          emptyMessage="No chapters created yet."
          columns={[
            {
              key: "name",
              header: "Chapter",
              render: (ch) => (
                <div>
                  <p className="font-semibold text-[#183D32]">{ch.name}</p>
                  <p className="text-[11px] text-[#4D5E57]">/{ch.slug}</p>
                </div>
              ),
            },
            {
              key: "location",
              header: "District & Area",
              render: (ch) => (
                <span className="text-xs text-[#4D5E57]">
                  {ch.area}, {ch.district}
                </span>
              ),
            },
            {
              key: "status",
              header: "Status",
              render: (ch) => (
                <Badge
                  tone={
                    ch.status === "active"
                      ? "sage"
                      : ch.status === "pending"
                      ? "gold"
                      : "neutral"
                  }
                >
                  {ch.status}
                </Badge>
              ),
            },
            {
              key: "actions",
              header: "Actions",
              className: "text-right",
              render: (ch) => (
                <div className="flex justify-end gap-2">
                  {(isSuperAdmin || isCoordinator) && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => loadForEdit(ch)}
                    >
                      Edit
                    </Button>
                  )}
                  {isSuperAdmin && (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      loading={pending}
                      onClick={() => handleToggleStatus(ch)}
                    >
                      {ch.status === "active" ? "Deactivate" : "Activate"}
                    </Button>
                  )}
                </div>
              ),
            },
          ]}
        />
      </div>

      {/* Chapter Membership Management */}
      {(isSuperAdmin || isCoordinator) && chapters.length > 0 && (
        <div className="rounded-2xl border border-[#183D32]/12 bg-white p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-serif text-2xl font-semibold text-[#183D32]">
                Chapter Membership ({filteredMemberships.length})
              </h2>
              <p className="text-xs text-[#4D5E57]">
                View or manage members enrolled in authorised chapters.
              </p>
            </div>
            <SelectInput
              aria-label="Filter membership by chapter"
              value={selectedChapterFilter}
              onChange={(e) => setSelectedChapterFilter(e.target.value)}
              className="sm:w-64"
            >
              {chapters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </SelectInput>
          </div>

          {isSuperAdmin && activeMembers.length > 0 && (
            <form onSubmit={handleAddMember} className="flex flex-wrap gap-2">
              <SelectInput
                aria-label="Select member to add"
                value={memberToAdd}
                onChange={(e) => setMemberToAdd(e.target.value)}
                className="flex-1 min-w-52"
              >
                <option value="">Select active member to enrol...</option>
                {activeMembers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.display_name} ({m.district ?? "Kashmir"})
                  </option>
                ))}
              </SelectInput>
              <Button type="submit" size="sm" loading={pending} disabled={!memberToAdd}>
                Add to Chapter
              </Button>
            </form>
          )}

          <DataTable<AdminChapterMemberRow>
            rows={filteredMemberships}
            rowKey={(m) => m.id}
            emptyMessage="No members have joined this chapter yet."
            columns={[
              {
                key: "member",
                header: "Member",
                render: (m) => (
                  <span className="font-semibold text-[#183D32]">
                    {m.display_name}
                  </span>
                ),
              },
              {
                key: "chapter",
                header: "Chapter",
                render: (m) => (
                  <span className="text-xs text-[#4D5E57]">
                    {chapterMap.get(m.chapter_id) ?? "Chapter"}
                  </span>
                ),
              },
              {
                key: "district",
                header: "District",
                render: (m) => (
                  <span className="text-xs text-[#4D5E57]">
                    {m.district ?? "—"}
                  </span>
                ),
              },
              {
                key: "actions",
                header: "Actions",
                className: "text-right",
                render: (m) => (
                  <Button
                    type="button"
                    size="sm"
                    variant="danger"
                    onClick={() => setConfirmRemoveMembership(m)}
                  >
                    Remove
                  </Button>
                ),
              },
            ]}
          />
        </div>
      )}

      {/* Chapter Announcements Management */}
      {(isSuperAdmin || isCoordinator) && chapters.length > 0 && (
        <div className="rounded-2xl border border-[#183D32]/12 bg-white p-6 space-y-5">
          <div>
            <h2 className="font-serif text-2xl font-semibold text-[#183D32]">
              Chapter Announcements
            </h2>
            <p className="text-xs text-[#4D5E57]">
              Publish or remove official chapter announcements in the selected
              chapter&apos;s community feed.
            </p>
          </div>

          <form onSubmit={handlePublishAnnouncement} className="space-y-3">
            <TextareaInput
              rows={3}
              value={announcementText}
              onChange={(e) => setAnnouncementText(e.target.value)}
              placeholder={`Write an official announcement for ${chapterMap.get(selectedChapterFilter) ?? "this chapter"}...`}
              maxLength={2500}
            />
            <Button
              type="submit"
              size="sm"
              loading={pending}
              disabled={!selectedChapterFilter || announcementText.trim().length < 5}
            >
              Publish Chapter Announcement
            </Button>
          </form>

          <div className="divide-y divide-[#183D32]/10">
            {announcements
              .filter(
                (a) => !selectedChapterFilter || a.chapter_id === selectedChapterFilter
              )
              .map((a) => (
                <div
                  key={a.id}
                  className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Badge tone={a.status === "approved" ? "sage" : "danger"}>
                        {a.status}
                      </Badge>
                      <span className="text-xs font-medium text-[#4D5E57]">
                        {chapterMap.get(a.chapter_id) ?? "Chapter"}
                      </span>
                    </div>
                    <p className="text-xs text-[#17221E]">{a.content}</p>
                  </div>
                  {a.status === "approved" && (
                    <Button
                      type="button"
                      size="sm"
                      variant="danger"
                      onClick={() => setConfirmRemoveAnnouncement(a)}
                    >
                      Remove
                    </Button>
                  )}
                </div>
              ))}
          </div>
        </div>
      )}

      {/* Join & New Chapter Applications (Moderators / Super Admins only) */}
      {(isSuperAdmin || viewerRole === "moderator") && (
        <div className="rounded-2xl border border-[#183D32]/12 bg-white p-6 space-y-4">
          <h2 className="font-serif text-2xl font-semibold text-[#183D32]">
            Join &amp; New Chapter Applications ({joinRequests.length})
          </h2>
          {joinRequests.length === 0 ? (
            <p className="text-sm text-[#4D5E57]">No applications submitted yet.</p>
          ) : (
            <div className="space-y-3">
              {joinRequests.map((req) => (
                <div
                  key={req.id}
                  className="rounded-xl border border-[#183D32]/10 bg-[#F3F1E8]/55 p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone="gold">
                        {req.request_type.replace("_", " ")}
                      </Badge>
                      <Badge
                        tone={
                          req.status === "approved"
                            ? "sage"
                            : req.status === "pending"
                            ? "warning"
                            : "danger"
                        }
                      >
                        {req.status}
                      </Badge>
                      <span className="text-sm font-semibold text-[#183D32]">
                        {req.applicant_name}
                      </span>
                    </div>
                    <span className="text-xs text-[#4D5E57]">
                      {req.area}, {req.district}
                    </span>
                  </div>

                  <p className="text-xs text-[#263B35]">
                    Email: {req.email}
                    {req.phone ? ` · Phone: ${req.phone}` : ""}
                    {req.chapter_id
                      ? ` · Chapter: ${chapterMap.get(req.chapter_id) ?? "Selected chapter"}`
                      : ""}
                    {req.proposed_chapter_name
                      ? ` · Proposed: ${req.proposed_chapter_name}`
                      : ""}
                  </p>

                  {req.notes && (
                    <p className="text-xs text-[#4D5E57]">{req.notes}</p>
                  )}
                  {req.review_note && req.status !== "pending" && (
                    <p className="text-xs text-[#183D32]/85">
                      Review note: {req.review_note}
                    </p>
                  )}

                  {req.status === "pending" && (
                    <div className="space-y-2 pt-1">
                      <input
                        type="text"
                        value={reviewNotes[req.id] ?? ""}
                        onChange={(e) =>
                          setReviewNotes((prev) => ({
                            ...prev,
                            [req.id]: e.target.value,
                          }))
                        }
                        placeholder="Optional review note..."
                        className="w-full rounded-xl border border-[#183D32]/15 bg-white px-3 py-1.5 text-xs"
                      />
                      <div className="flex gap-2">
                        <Button
                          type="button"
                          size="sm"
                          loading={pending}
                          onClick={() => handleReviewJoin(req.id, "approved")}
                        >
                          Approve
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="danger"
                          loading={pending}
                          onClick={() => handleReviewJoin(req.id, "rejected")}
                        >
                          Reject
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmRemoveMembership)}
        title="Remove member from chapter?"
        description={`Remove ${confirmRemoveMembership?.display_name ?? "this member"} from ${chapterMap.get(confirmRemoveMembership?.chapter_id ?? "") ?? "this chapter"}?`}
        confirmLabel="Remove Member"
        loading={pending}
        onCancel={() => setConfirmRemoveMembership(null)}
        onConfirm={() => {
          if (confirmRemoveMembership) {
            handleRemoveMembership(confirmRemoveMembership);
          }
        }}
      />

      <ConfirmDialog
        open={Boolean(confirmRemoveAnnouncement)}
        title="Remove chapter announcement?"
        description="This removes the announcement from the chapter community feed."
        confirmLabel="Remove Announcement"
        loading={pending}
        onCancel={() => setConfirmRemoveAnnouncement(null)}
        onConfirm={() => {
          if (confirmRemoveAnnouncement) {
            handleRemoveAnnouncement(confirmRemoveAnnouncement);
          }
        }}
      />
    </div>
  );
}
