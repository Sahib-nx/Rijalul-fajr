"use client";

import React, { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Mail, Phone, ShieldCheck, Search } from "lucide-react";
import { KASHMIR_DISTRICTS } from "@/lib/constants/districts";
import type {
  Chapter,
  ChapterStatus,
  JoinRequestItem,
  MasjidRegistrationDetails,
  Profile,
} from "@/lib/types/database";
import {
  addChapterMemberAction,
  publishChapterAnnouncementAction,
  removeChapterAnnouncementAction,
  removeChapterMemberAction,
  reviewJoinRequestAction,
  reviewMasjidRegistrationAction,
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

const STATUS_BADGE: Record<
  ChapterStatus,
  { tone: "sage" | "warning" | "danger" | "neutral"; label: string }
> = {
  active: { tone: "sage", label: "Approved" },
  pending: { tone: "warning", label: "Pending" },
  rejected: { tone: "danger", label: "Rejected" },
  suspended: { tone: "neutral", label: "Suspended" },
  inactive: { tone: "neutral", label: "Suspended" },
};

const JOIN_TYPE_LABELS: Record<JoinRequestItem["request_type"], string> = {
  general_member: "Join Masjid",
  volunteer: "Volunteer",
  parent_guardian: "Parent / Guardian",
  new_chapter: "Legacy New Listing",
};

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

export function MasjidsManager({
  chapters: masjids,
  coordinators,
  joinRequests,
  registrationDetailsByChapterId = {},
  chapterMembers,
  activeMembers,
  announcements,
  totalMembershipCount,
  isSuperAdmin,
  viewerRole,
}: {
  chapters: Chapter[];
  coordinators: Profile[];
  joinRequests: JoinRequestItem[];
  registrationDetailsByChapterId?: Record<string, MasjidRegistrationDetails>;
  chapterMembers: AdminChapterMemberRow[];
  activeMembers: Array<{ id: string; display_name: string; district: string | null }>;
  announcements: AdminAnnouncementRow[];
  totalMembershipCount?: number;
  isSuperAdmin: boolean;
  viewerRole: string;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [pending, startTransition] = useTransition();
  const isCoordinator = viewerRole === "chapter_coordinator";
  const isModOrAdmin = viewerRole === "moderator" || isSuperAdmin;

  const [editingId, setEditingId] = useState<string>("");
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [district, setDistrict] = useState<string>(KASHMIR_DISTRICTS[9]);
  const [area, setArea] = useState("");
  const [address, setAddress] = useState("");
  const [landmark, setLandmark] = useState("");
  const [description, setDescription] = useState("");
  const [approvedContact, setApprovedContact] = useState("");
  const [coordinatorId, setCoordinatorId] = useState("");
  const [status, setStatus] = useState<ChapterStatus>("active");

  // Search & filters for Masjid Directory Management
  const [dirSearch, setDirSearch] = useState("");
  const [dirDistrict, setDirDistrict] = useState("");
  const [dirStatus, setDirStatus] = useState<string>("");

  // Registration review state
  const [regNotes, setRegNotes] = useState<Record<string, string>>({});
  const [assignCoordMap, setAssignCoordMap] = useState<Record<string, boolean>>(
    {}
  );
  const [showRejectedRegs, setShowRejectedRegs] = useState(false);

  // Membership management state
  const approvedMasjids = useMemo(
    () => masjids.filter((m) => m.status === "active"),
    [masjids]
  );
  const [selectedMasjidFilter, setSelectedMasjidFilter] = useState<string>(
    approvedMasjids[0]?.id ?? masjids[0]?.id ?? ""
  );
  const [memberToAdd, setMemberToAdd] = useState<string>("");
  const [confirmRemoveMembership, setConfirmRemoveMembership] =
    useState<AdminChapterMemberRow | null>(null);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [announcementText, setAnnouncementText] = useState("");
  const [confirmRemoveAnnouncement, setConfirmRemoveAnnouncement] =
    useState<AdminAnnouncementRow | null>(null);

  const overviewCounts = useMemo(() => {
    let approved = 0;
    let pendingCount = 0;
    let rejected = 0;
    let suspended = 0;
    for (const m of masjids) {
      if (m.status === "active") approved++;
      else if (m.status === "pending") pendingCount++;
      else if (m.status === "rejected") rejected++;
      else if (m.status === "suspended" || m.status === "inactive") suspended++;
    }
    return {
      approved,
      pending: pendingCount,
      rejected,
      suspended,
      memberships: totalMembershipCount ?? chapterMembers.length,
    };
  }, [masjids, totalMembershipCount, chapterMembers.length]);

  const registrationQueue = useMemo(() => {
    return masjids.filter((m) =>
      showRejectedRegs
        ? m.status === "pending" || m.status === "rejected"
        : m.status === "pending"
    );
  }, [masjids, showRejectedRegs]);

  const filteredDirectory = useMemo(() => {
    const q = dirSearch.trim().toLowerCase();
    return masjids.filter((m) => {
      if (dirDistrict && m.district !== dirDistrict) return false;
      if (dirStatus) {
        if (dirStatus === "suspended") {
          if (m.status !== "suspended" && m.status !== "inactive") return false;
        } else if (m.status !== dirStatus) {
          return false;
        }
      }
      if (q) {
        return (
          m.name.toLowerCase().includes(q) ||
          m.area.toLowerCase().includes(q) ||
          m.district.toLowerCase().includes(q) ||
          (m.landmark ?? "").toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [masjids, dirSearch, dirDistrict, dirStatus]);

  function loadForEdit(m: Chapter) {
    setEditingId(m.id);
    setName(m.name);
    setSlug(m.slug);
    setDistrict(m.district);
    setArea(m.area);
    setAddress(m.address ?? "");
    setLandmark(m.landmark ?? "");
    setDescription(m.description ?? "");
    setApprovedContact(m.approved_contact ?? "");
    setCoordinatorId(m.coordinator_id ?? "");
    setStatus(m.status);
  }

  function resetForm() {
    setEditingId("");
    setName("");
    setSlug("");
    setDistrict(KASHMIR_DISTRICTS[9]);
    setArea("");
    setAddress("");
    setLandmark("");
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
          address,
          landmark,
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
          title: editingId ? "Masjid updated" : "Masjid created",
          type: "success",
        });
        resetForm();
        router.refresh();
      } catch {
        toast({
          title: "Connection error",
          description: "Could not save Masjid details right now.",
          type: "error",
        });
      }
    });
  }

  function handleReviewRegistration(
    chapterId: string,
    decision: "approved" | "rejected"
  ) {
    startTransition(async () => {
      try {
        const res = await reviewMasjidRegistrationAction({
          chapterId,
          decision,
          reviewNote: regNotes[chapterId],
          assignSubmitterAsCoordinator: Boolean(assignCoordMap[chapterId]),
        });
        if (res.error) {
          toast({
            title: "Review failed",
            description: res.error,
            type: "error",
          });
          return;
        }
        toast({
          title:
            decision === "approved"
              ? "Masjid approved and published"
              : "Masjid registration rejected",
          type: "success",
        });
        router.refresh();
      } catch {
        toast({
          title: "Connection error",
          description: "Unable to process registration review right now.",
          type: "error",
        });
      }
    });
  }

  function handleToggleStatus(m: Chapter) {
    const nextStatus = m.status === "active" ? "suspended" : "active";
    startTransition(async () => {
      try {
        const res = await toggleChapterStatusAction(m.id, nextStatus);
        if (res.error) {
          toast({
            title: "Status update failed",
            description: res.error,
            type: "error",
          });
          return;
        }
        toast({
          title:
            nextStatus === "active"
              ? "Masjid restored to directory"
              : "Masjid listing suspended",
          type: "success",
        });
        router.refresh();
      } catch {
        toast({
          title: "Connection error",
          description: "Unable to update Masjid status.",
          type: "error",
        });
      }
    });
  }

  function handleAddMember(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedMasjidFilter || !memberToAdd) return;
    startTransition(async () => {
      try {
        const res = await addChapterMemberAction(
          selectedMasjidFilter,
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
        toast({ title: "Member added to Masjid", type: "success" });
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
        toast({ title: "Member removed from Masjid", type: "success" });
        router.refresh();
      } catch {
        setConfirmRemoveMembership(null);
        toast({
          title: "Connection error",
          description: "Unable to remove Masjid member right now.",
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
            ? "Request approved & member enrolled"
            : `Request ${decision}`,
          type: "success",
        });
        router.refresh();
      } catch {
        toast({
          title: "Connection error",
          description: "Unable to submit decision right now.",
          type: "error",
        });
      }
    });
  }

  function handlePublishAnnouncement(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedMasjidFilter || !announcementText.trim()) return;
    startTransition(async () => {
      try {
        const res = await publishChapterAnnouncementAction(
          selectedMasjidFilter,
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
        toast({ title: "Masjid announcement published", type: "success" });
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

  const masjidMap = new Map(masjids.map((m) => [m.id, m.name]));
  const filteredMemberships = selectedMasjidFilter
    ? chapterMembers.filter((m) => m.chapter_id === selectedMasjidFilter)
    : chapterMembers;

  return (
    <div className="space-y-10">
      {/* A. Masjid Overview KPIs */}
      {isModOrAdmin && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {[
            { label: "Approved Masjids", value: overviewCounts.approved },
            { label: "Pending Registrations", value: overviewCounts.pending },
            { label: "Rejected Registrations", value: overviewCounts.rejected },
            { label: "Suspended Masjids", value: overviewCounts.suspended },
            { label: "Masjid Memberships", value: overviewCounts.memberships },
          ].map((stat) => (
            <div
              key={stat.label}
              className="rounded-2xl border border-[#183D32]/12 bg-white p-4"
            >
              <p className="text-xs font-medium text-[#4D5E57]">{stat.label}</p>
              <p className="mt-2 font-serif text-3xl font-semibold text-[#183D32]">
                {stat.value}
              </p>
            </div>
          ))}
        </div>
      )}

      {/* B. Masjid Registration Requests Queue (Moderators / Super Admins) */}
      {isModOrAdmin && (
        <section
          id="registrations"
          className="rounded-2xl border border-[#183D32]/12 bg-white p-6 space-y-4 scroll-mt-24"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-serif text-2xl font-semibold text-[#183D32]">
                Masjid Registration Requests ({registrationQueue.length})
              </h2>
              <p className="text-xs text-[#4D5E57]">
                Review submitted Masjids and representative verification
                details. Representative phone/email remain confidential to
                authorised administrators.
              </p>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-[#183D32] cursor-pointer">
              <input
                type="checkbox"
                checked={showRejectedRegs}
                onChange={(e) => setShowRejectedRegs(e.target.checked)}
                className="h-4 w-4 rounded border-[#183D32]/30"
              />
              Show rejected ({overviewCounts.rejected})
            </label>
          </div>

          {registrationQueue.length === 0 ? (
            <p className="text-sm text-[#4D5E57]">
              No pending Masjid registration requests right now.
            </p>
          ) : (
            <div className="space-y-4">
              {registrationQueue.map((m) => {
                const rep = registrationDetailsByChapterId[m.id];
                const badge = STATUS_BADGE[m.status];

                return (
                  <div
                    key={m.id}
                    className="rounded-2xl border border-[#183D32]/12 bg-[#F3F1E8]/55 p-5 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone={badge.tone}>{badge.label}</Badge>
                          <h3 className="font-serif text-xl font-semibold text-[#183D32]">
                            {m.name}
                          </h3>
                        </div>
                        <p className="mt-1 text-xs text-[#4D5E57]">
                          {m.area}, {m.district}
                          {m.address ? ` · Address: ${m.address}` : ""}
                          {m.landmark ? ` · Landmark: ${m.landmark}` : ""}
                        </p>
                      </div>
                      <span className="text-xs text-[#4D5E57]">
                        Submitted{" "}
                        {new Intl.DateTimeFormat("en-IN", {
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                        }).format(new Date(m.created_at))}
                      </span>
                    </div>

                    {m.description && (
                      <p className="text-xs text-[#263B35] leading-relaxed">
                        {m.description}
                      </p>
                    )}

                    {rep ? (
                      <div className="rounded-xl border border-[#183D32]/12 bg-white p-3.5 text-xs space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="font-semibold text-[#183D32]">
                            Representative: {rep.representative_name}
                          </p>
                          {rep.authorization_confirmed && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
                              <ShieldCheck className="h-3 w-3" />
                              Authorisation Confirmed
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-4 text-[#4D5E57]">
                          <a
                            href={`tel:${rep.representative_phone}`}
                            className="inline-flex items-center gap-1 hover:text-[#183D32] underline underline-offset-4"
                          >
                            <Phone className="h-3 w-3 text-[#C6A66A]" />
                            {rep.representative_phone}
                          </a>
                          <a
                            href={`mailto:${rep.representative_email}`}
                            className="inline-flex items-center gap-1 hover:text-[#183D32] underline underline-offset-4"
                          >
                            <Mail className="h-3 w-3 text-[#C6A66A]" />
                            {rep.representative_email}
                          </a>
                        </div>
                      </div>
                    ) : (
                      <p className="text-[11px] italic text-[#4D5E57]">
                        No private representative record attached (legacy entry).
                      </p>
                    )}

                    {m.rejection_reason && (
                      <p className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-900">
                        Rejection reason: {m.rejection_reason}
                      </p>
                    )}

                    {m.status === "pending" && (
                      <div className="space-y-2.5 pt-1">
                        <input
                          type="text"
                          value={regNotes[m.id] ?? ""}
                          onChange={(e) =>
                            setRegNotes((prev) => ({
                              ...prev,
                              [m.id]: e.target.value,
                            }))
                          }
                          placeholder="Review note / rejection reason (required if rejecting)..."
                          className="w-full rounded-xl border border-[#183D32]/15 bg-white px-3 py-2 text-xs"
                        />

                        {isSuperAdmin && m.submitted_by && (
                          <label className="flex items-center gap-2 text-xs text-[#183D32] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={Boolean(assignCoordMap[m.id])}
                              onChange={(e) =>
                                setAssignCoordMap((prev) => ({
                                  ...prev,
                                  [m.id]: e.target.checked,
                                }))
                              }
                              className="h-4 w-4 rounded border-[#183D32]/30"
                            />
                            Assign applicant as Masjid Coordinator upon approval
                          </label>
                        )}

                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            size="sm"
                            loading={pending}
                            onClick={() =>
                              handleReviewRegistration(m.id, "approved")
                            }
                          >
                            Approve Masjid
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="danger"
                            loading={pending}
                            onClick={() =>
                              handleReviewRegistration(m.id, "rejected")
                            }
                          >
                            Reject Registration
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Create / Edit Masjid Form */}
      {(isSuperAdmin || ((viewerRole === "moderator" || isCoordinator) && editingId)) && (
        <form
          onSubmit={handleSubmit}
          className="rounded-2xl border border-[#183D32]/12 bg-white p-6 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="font-serif text-2xl font-semibold text-[#183D32]">
              {editingId ? "Edit Masjid Details" : "Add Approved Masjid Directly"}
            </h2>
            {editingId && (
              <Button type="button" variant="ghost" size="sm" onClick={resetForm}>
                Cancel edit
              </Button>
            )}
          </div>

          {isModOrAdmin && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <FieldLabel htmlFor="m-name" required>
                  Masjid Name
                </FieldLabel>
                <TextInput
                  id="m-name"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (!editingId) setSlug(slugify(e.target.value));
                  }}
                  required
                  placeholder="e.g., Masjid Hamza, Soura"
                />
              </div>

              <div>
                <FieldLabel htmlFor="m-slug" required>
                  URL Slug
                </FieldLabel>
                <TextInput
                  id="m-slug"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  required
                  placeholder="masjid-hamza-soura"
                />
              </div>

              <div>
                <FieldLabel htmlFor="m-district" required>
                  District
                </FieldLabel>
                <SelectInput
                  id="m-district"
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
                <FieldLabel htmlFor="m-area" required>
                  Area / Locality
                </FieldLabel>
                <TextInput
                  id="m-area"
                  value={area}
                  onChange={(e) => setArea(e.target.value)}
                  required
                  placeholder="e.g., Soura"
                />
              </div>

              <div>
                <FieldLabel htmlFor="m-address">Full Address (optional)</FieldLabel>
                <TextInput
                  id="m-address"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Mohalla or street address"
                />
              </div>

              <div>
                <FieldLabel htmlFor="m-landmark">
                  Nearby Landmark (optional)
                </FieldLabel>
                <TextInput
                  id="m-landmark"
                  value={landmark}
                  onChange={(e) => setLandmark(e.target.value)}
                  placeholder="e.g., Near Main Market"
                />
              </div>

              {isSuperAdmin && (
                <div>
                  <FieldLabel htmlFor="m-coord">Assigned Coordinator</FieldLabel>
                  <SelectInput
                    id="m-coord"
                    value={coordinatorId}
                    onChange={(e) => setCoordinatorId(e.target.value)}
                  >
                    <option value="">Unassigned</option>
                    {coordinators.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.display_name} ({c.role === "chapter_coordinator" ? "Masjid coordinator" : c.role.replace("_", " ")})
                      </option>
                    ))}
                  </SelectInput>
                </div>
              )}

              <div>
                <FieldLabel htmlFor="m-status" required>
                  Listing Status
                </FieldLabel>
                <SelectInput
                  id="m-status"
                  value={status}
                  onChange={(e) => setStatus(e.target.value as ChapterStatus)}
                >
                  <option value="active">Approved (Public)</option>
                  <option value="pending">Pending</option>
                  <option value="suspended">Suspended</option>
                  <option value="rejected">Rejected</option>
                </SelectInput>
              </div>
            </div>
          )}

          <div>
            <FieldLabel htmlFor="m-contact">
              Approved Public Contact Info (optional, shown on Masjid page)
            </FieldLabel>
            <TextInput
              id="m-contact"
              value={approvedContact}
              onChange={(e) => setApprovedContact(e.target.value)}
              placeholder="Public Masjid office hours or approved contact email"
            />
          </div>

          <div>
            <FieldLabel htmlFor="m-desc">Public Description</FieldLabel>
            <TextareaInput
              id="m-desc"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Community greeting, Fajr gathering schedule, or notes..."
            />
          </div>

          <Button type="submit" loading={pending}>
            {editingId ? "Update Masjid" : "Create Masjid Listing"}
          </Button>
        </form>
      )}

      {/* C. Masjid Management Directory Table */}
      <div className="space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <h2 className="font-serif text-2xl font-semibold text-[#183D32]">
            Masjid Directory ({filteredDirectory.length})
          </h2>
          <div className="grid gap-2.5 sm:grid-cols-3">
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-[#4D5E57] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                aria-label="Search Masjids by name or area"
                value={dirSearch}
                onChange={(e) => setDirSearch(e.target.value)}
                placeholder="Search name or area..."
                className="w-full rounded-xl border border-[#183D32]/15 bg-white pl-8 pr-3 py-2 text-xs"
              />
            </div>
            <SelectInput
              aria-label="Filter Masjids by district"
              value={dirDistrict}
              onChange={(e) => setDirDistrict(e.target.value)}
              className="py-2 text-xs"
            >
              <option value="">All Districts</option>
              {KASHMIR_DISTRICTS.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </SelectInput>
            <SelectInput
              aria-label="Filter Masjids by status"
              value={dirStatus}
              onChange={(e) => setDirStatus(e.target.value)}
              className="py-2 text-xs"
            >
              <option value="">All Statuses</option>
              <option value="active">Approved</option>
              <option value="pending">Pending</option>
              <option value="suspended">Suspended</option>
              <option value="rejected">Rejected</option>
            </SelectInput>
          </div>
        </div>

        <DataTable<Chapter>
          rows={filteredDirectory}
          rowKey={(m) => m.id}
          emptyMessage="No Masjids match the selected filters."
          columns={[
            {
              key: "name",
              header: "Masjid",
              render: (m) => (
                <div>
                  <p className="font-semibold text-[#183D32]">{m.name}</p>
                  <p className="text-[11px] text-[#4D5E57]">/{m.slug}</p>
                  {m.legacy_needs_review && (
                    <span className="mt-1 inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                      Legacy record — verify Masjid details
                    </span>
                  )}
                </div>
              ),
            },
            {
              key: "location",
              header: "District & Area",
              render: (m) => (
                <div className="text-xs text-[#4D5E57]">
                  <p>
                    {m.area}, {m.district}
                  </p>
                  {m.landmark && (
                    <p className="text-[11px] opacity-80">Near {m.landmark}</p>
                  )}
                </div>
              ),
            },
            {
              key: "status",
              header: "Status",
              render: (m) => {
                const st = STATUS_BADGE[m.status];
                return <Badge tone={st.tone}>{st.label}</Badge>;
              },
            },
            {
              key: "actions",
              header: "Actions",
              className: "text-right",
              render: (m) => (
                <div className="flex flex-wrap justify-end gap-2">
                  {m.status === "active" && (
                    <Link
                      href={`/masjids/${m.slug}`}
                      className="inline-flex items-center rounded-lg border border-[#183D32]/20 px-2.5 py-1 text-xs font-medium text-[#183D32] hover:bg-[#DCE6DE]/40"
                    >
                      View
                    </Link>
                  )}
                  {(isModOrAdmin || (isCoordinator && m.status === "active")) && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => loadForEdit(m)}
                    >
                      Edit
                    </Button>
                  )}
                  {isModOrAdmin &&
                    (m.status === "active" ||
                      m.status === "suspended" ||
                      m.status === "inactive") && (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        loading={pending}
                        onClick={() => handleToggleStatus(m)}
                      >
                        {m.status === "active" ? "Suspend" : "Restore"}
                      </Button>
                    )}
                </div>
              ),
            },
          ]}
        />
      </div>

      {/* D. Masjid Membership Management */}
      {(isSuperAdmin || isCoordinator) && approvedMasjids.length > 0 && (
        <div
          id="members"
          className="rounded-2xl border border-[#183D32]/12 bg-white p-6 space-y-5 scroll-mt-24"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-serif text-2xl font-semibold text-[#183D32]">
                Masjid Members ({filteredMemberships.length})
              </h2>
              <p className="text-xs text-[#4D5E57]">
                View or manage members enrolled in approved Masjids.
              </p>
            </div>
            <SelectInput
              aria-label="Filter members by Masjid"
              value={selectedMasjidFilter}
              onChange={(e) => setSelectedMasjidFilter(e.target.value)}
              className="sm:w-72"
            >
              {masjids.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.district})
                </option>
              ))}
            </SelectInput>
          </div>

          {isSuperAdmin &&
            activeMembers.length > 0 &&
            approvedMasjids.some((m) => m.id === selectedMasjidFilter) && (
              <form onSubmit={handleAddMember} className="flex flex-wrap gap-2">
                <SelectInput
                  aria-label="Select member to enrol"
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
                <Button
                  type="submit"
                  size="sm"
                  loading={pending}
                  disabled={!memberToAdd}
                >
                  Add to Masjid
                </Button>
              </form>
            )}

          <DataTable<AdminChapterMemberRow>
            rows={filteredMemberships}
            rowKey={(m) => m.id}
            emptyMessage="No members have joined this Masjid yet."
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
                key: "masjid",
                header: "Masjid",
                render: (m) => (
                  <span className="text-xs text-[#4D5E57]">
                    {masjidMap.get(m.chapter_id) ?? "Masjid"}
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

      {/* E. Masjid Announcements Management */}
      {(isSuperAdmin || isCoordinator) && approvedMasjids.length > 0 && (
        <div className="rounded-2xl border border-[#183D32]/12 bg-white p-6 space-y-5">
          <div>
            <h2 className="font-serif text-2xl font-semibold text-[#183D32]">
              Masjid Announcements
            </h2>
            <p className="text-xs text-[#4D5E57]">
              Publish or remove official announcements in the selected Masjid&apos;s
              community feed.
            </p>
          </div>

          <form onSubmit={handlePublishAnnouncement} className="space-y-3">
            <TextareaInput
              rows={3}
              value={announcementText}
              onChange={(e) => setAnnouncementText(e.target.value)}
              placeholder={`Write an official announcement for ${masjidMap.get(selectedMasjidFilter) ?? "this Masjid"}...`}
              maxLength={2500}
            />
            <Button
              type="submit"
              size="sm"
              loading={pending}
              disabled={!selectedMasjidFilter || announcementText.trim().length < 5}
            >
              Publish Masjid Announcement
            </Button>
          </form>

          <div className="divide-y divide-[#183D32]/10">
            {announcements
              .filter(
                (a) =>
                  !selectedMasjidFilter || a.chapter_id === selectedMasjidFilter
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
                        {masjidMap.get(a.chapter_id) ?? "Masjid"}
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

      {/* F. Masjid Membership & Participation Requests (Moderators / Super Admins) */}
      {isModOrAdmin && (
        <div
          id="requests"
          className="rounded-2xl border border-[#183D32]/12 bg-white p-6 space-y-4 scroll-mt-24"
        >
          <h2 className="font-serif text-2xl font-semibold text-[#183D32]">
            Masjid Membership &amp; Join Requests ({joinRequests.length})
          </h2>
          {joinRequests.length === 0 ? (
            <p className="text-sm text-[#4D5E57]">
              No membership requests submitted yet.
            </p>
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
                        {JOIN_TYPE_LABELS[req.request_type] ??
                          req.request_type.replace("_", " ")}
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
                      ? ` · Masjid: ${masjidMap.get(req.chapter_id) ?? "Selected Masjid"}`
                      : ""}
                    {req.proposed_chapter_name
                      ? ` · Masjid Name: ${req.proposed_chapter_name}`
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
        title="Remove member from Masjid?"
        description={`Remove ${confirmRemoveMembership?.display_name ?? "this member"} from ${masjidMap.get(confirmRemoveMembership?.chapter_id ?? "") ?? "this Masjid"}?`}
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
        title="Remove Masjid announcement?"
        description="This removes the announcement from the Masjid community feed."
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
