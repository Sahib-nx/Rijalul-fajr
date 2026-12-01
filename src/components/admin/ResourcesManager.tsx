"use client";

import React, { useState, useTransition } from "react";
import type { ResourceItem, ResourceType } from "@/lib/types/database";
import {
  deleteResourceAction,
  toggleResourcePublishAction,
  upsertResourceAction,
} from "@/app/(admin)/actions";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { useToast } from "@/components/providers/ToastProvider";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { DataTable } from "@/components/ui/DataTable";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  FieldHint,
  FieldLabel,
  SelectInput,
  TextareaInput,
  TextInput,
} from "@/components/ui/FormFields";

const MAX_RESOURCE_PDF_BYTES = 10 * 1024 * 1024; // 10 MB

function slugify(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function ResourcesManager({ resources }: { resources: ResourceItem[] }) {
  const { toast } = useToast();
  const [pending, startTransition] = useTransition();

  const [editingId, setEditingId] = useState("");
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [resourceType, setResourceType] = useState<ResourceType>("article");
  const [summary, setSummary] = useState("");
  const [content, setContent] = useState("");
  const [externalUrl, setExternalUrl] = useState("");
  const [documentUrl, setDocumentUrl] = useState("");
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [sourceAttribution, setSourceAttribution] = useState("");
  const [isPublished, setIsPublished] = useState(true);
  const [confirmDelete, setConfirmDelete] = useState<ResourceItem | null>(null);

  function loadForEdit(r: ResourceItem) {
    setEditingId(r.id);
    setTitle(r.title);
    setSlug(r.slug);
    setResourceType(r.resource_type);
    setSummary(r.summary);
    setContent(r.content ?? "");
    setExternalUrl(r.external_url ?? "");
    setDocumentUrl(r.document_url ?? "");
    setSourceAttribution(r.source_attribution ?? "");
    setIsPublished(r.is_published);
  }

  function resetForm() {
    setEditingId("");
    setTitle("");
    setSlug("");
    setResourceType("article");
    setSummary("");
    setContent("");
    setExternalUrl("");
    setDocumentUrl("");
    setSourceAttribution("");
    setIsPublished(true);
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      try {
        const res = await upsertResourceAction({
          id: editingId || undefined,
          title,
          slug: slug || slugify(title),
          summary,
          content,
          resourceType,
          externalUrl,
          documentUrl,
          sourceAttribution,
          isPublished,
        });
        if (res.error) {
          toast({ title: "Save failed", description: res.error, type: "error" });
          return;
        }
        toast({
          title: editingId ? "Resource updated" : "Resource saved",
          type: "success",
        });
        resetForm();
      } catch {
        toast({
          title: "Connection error",
          description: "Unable to save resource right now.",
          type: "error",
        });
      }
    });
  }

  async function handleDocUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    if (file.size <= 0 || file.size > MAX_RESOURCE_PDF_BYTES) {
      const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
      toast({
        title: "Document upload failed",
        description: `PDF document must be between 1 byte and 10 MB (selected file is ${sizeMb} MB).`,
        type: "error",
      });
      return;
    }

    const headerBytes = new Uint8Array(await file.slice(0, 5).arrayBuffer());
    const headerAscii = String.fromCharCode(...headerBytes);
    if (headerAscii !== "%PDF-") {
      toast({
        title: "Document upload failed",
        description: "Please select a valid PDF document.",
        type: "error",
      });
      return;
    }

    setUploadingDoc(true);
    try {
      // 1. Obtain a signed Supabase Storage upload token (tiny JSON call avoids Vercel 4.5 MB limit)
      const signRes = await fetch("/api/admin/curated-upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "sign",
          kind: "resource_document",
          fileSize: file.size,
          mimeType: "application/pdf",
        }),
      });
      const signJson = (await signRes.json().catch(() => ({}))) as {
        token?: string;
        objectPath?: string;
        publicUrl?: string;
        error?: string;
      };
      if (
        !signRes.ok ||
        !signJson.token ||
        !signJson.objectPath ||
        !signJson.publicUrl
      ) {
        throw new Error(signJson.error ?? "Unable to prepare PDF upload.");
      }

      // 2. Upload PDF directly from browser to Supabase Storage `curated-assets` (supports up to 10 MB)
      const supabase = createSupabaseBrowserClient(120_000);
      const { error: directErr } = await supabase.storage
        .from("curated-assets")
        .uploadToSignedUrl(signJson.objectPath, signJson.token, file, {
          contentType: "application/pdf",
          cacheControl: "31536000",
        });

      if (directErr) {
        throw new Error(directErr.message || "Direct PDF upload failed.");
      }

      // 3. Server-side 5-byte magic header confirmation
      const confirmRes = await fetch("/api/admin/curated-upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "confirm",
          kind: "resource_document",
          objectPath: signJson.objectPath,
        }),
      });
      const confirmJson = (await confirmRes.json().catch(() => ({}))) as {
        publicUrl?: string;
        error?: string;
      };
      if (!confirmRes.ok || !confirmJson.publicUrl) {
        throw new Error(
          confirmJson.error ?? "PDF upload verification failed."
        );
      }

      setDocumentUrl(confirmJson.publicUrl);
      toast({ title: "PDF document uploaded", type: "success" });
    } catch (err) {
      toast({
        title: "Document upload failed",
        description: err instanceof Error ? err.message : "Upload error.",
        type: "error",
      });
    } finally {
      setUploadingDoc(false);
    }
  }

  function handleTogglePublish(r: ResourceItem) {
    startTransition(async () => {
      try {
        const res = await toggleResourcePublishAction(r.id, !r.is_published);
        if (res.error) {
          toast({
            title: "Update failed",
            description: res.error,
            type: "error",
          });
          return;
        }
        toast({
          title: r.is_published ? "Resource unpublished" : "Resource published",
          type: "success",
        });
      } catch {
        toast({
          title: "Connection error",
          description: "Unable to update publish state right now.",
          type: "error",
        });
      }
    });
  }

  function executeDelete(resourceId: string) {
    startTransition(async () => {
      try {
        const res = await deleteResourceAction(resourceId);
        if (res.error) {
          toast({
            title: "Delete failed",
            description: res.error,
            type: "error",
          });
          return;
        }
        setConfirmDelete(null);
        toast({ title: "Resource deleted", type: "success" });
      } catch {
        setConfirmDelete(null);
        toast({
          title: "Connection error",
          description: "Unable to delete resource right now.",
          type: "error",
        });
      }
    });
  }

  return (
    <div className="space-y-8">
      <form
        onSubmit={handleSubmit}
        className="rounded-2xl border border-[#183D32]/12 bg-white p-6 space-y-4"
      >
        <div className="flex items-center justify-between">
          <h2 className="font-serif text-2xl font-semibold text-[#183D32]">
            {editingId ? "Edit Resource" : "Publish Beneficial Resource"}
          </h2>
          {editingId && (
            <Button type="button" variant="ghost" size="sm" onClick={resetForm}>
              Cancel edit
            </Button>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <FieldLabel htmlFor="res-title" required>
              Title
            </FieldLabel>
            <TextInput
              id="res-title"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (!editingId) setSlug(slugify(e.target.value));
              }}
              required
            />
          </div>

          <div>
            <FieldLabel htmlFor="res-slug" required>
              Slug
            </FieldLabel>
            <TextInput
              id="res-slug"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              required
            />
          </div>

          <div>
            <FieldLabel htmlFor="res-type" required>
              Category
            </FieldLabel>
            <SelectInput
              id="res-type"
              value={resourceType}
              onChange={(e) => setResourceType(e.target.value as ResourceType)}
            >
              <option value="article">Article</option>
              <option value="beneficial_reminder">Beneficial Reminder</option>
              <option value="preparation_guide">Preparation Guide</option>
              <option value="parent_guidance">Parent Guidance</option>
              <option value="guide">Practical Guide</option>
              <option value="islamic_resource">Islamic Resource</option>
              <option value="document">Downloadable Document</option>
              <option value="external_link">Verified External Link</option>
            </SelectInput>
          </div>

          <div>
            <FieldLabel htmlFor="res-attr">
              Source / Scholar Attribution (optional)
            </FieldLabel>
            <TextInput
              id="res-attr"
              value={sourceAttribution}
              onChange={(e) => setSourceAttribution(e.target.value)}
              placeholder="Verified reference or author"
            />
          </div>
        </div>

        <div>
          <FieldLabel htmlFor="res-url">External URL (optional)</FieldLabel>
          <TextInput
            id="res-url"
            type="url"
            value={externalUrl}
            onChange={(e) => setExternalUrl(e.target.value)}
            placeholder="https://..."
          />
        </div>

        <div>
          <FieldLabel htmlFor="res-doc">
            Downloadable PDF Document URL or Upload (optional)
          </FieldLabel>
          <div className="flex flex-col sm:flex-row gap-2">
            <TextInput
              id="res-doc"
              type="url"
              value={documentUrl}
              onChange={(e) => setDocumentUrl(e.target.value)}
              placeholder="https://... or upload PDF"
            />
            <label className="inline-flex shrink-0 items-center justify-center rounded-xl border border-[#183D32]/25 px-4 py-2 text-xs font-medium text-[#183D32] hover:bg-[#DCE6DE]/40 cursor-pointer">
              {uploadingDoc ? "Uploading..." : "Upload PDF"}
              <input
                type="file"
                accept="application/pdf"
                disabled={uploadingDoc}
                onChange={handleDocUpload}
                className="sr-only"
              />
            </label>
          </div>
          <FieldHint>
            PDF documents up to 10 MB upload directly to storage.
          </FieldHint>
        </div>

        <div>
          <FieldLabel htmlFor="res-summary" required>
            Summary
          </FieldLabel>
          <TextareaInput
            id="res-summary"
            rows={2}
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            required
          />
        </div>

        <div>
          <FieldLabel htmlFor="res-content">
            Body Content (optional for external links)
          </FieldLabel>
          <TextareaInput
            id="res-content"
            rows={5}
            value={content}
            onChange={(e) => setContent(e.target.value)}
          />
        </div>

        <label className="flex items-center gap-2 text-xs font-medium text-[#183D32] cursor-pointer">
          <input
            type="checkbox"
            checked={isPublished}
            onChange={(e) => setIsPublished(e.target.checked)}
            className="h-4 w-4 rounded border-[#183D32]/30"
          />
          Publish publicly in the Resource Library
        </label>

        <Button type="submit" loading={pending}>
          {editingId ? "Update Resource" : "Save Resource"}
        </Button>
      </form>

      <div className="space-y-4">
        <h2 className="font-serif text-2xl font-semibold text-[#183D32]">
          Curated Resources ({resources.length})
        </h2>
        <DataTable<ResourceItem>
          rows={resources}
          rowKey={(r) => r.id}
          emptyMessage="No resources added yet."
          columns={[
            {
              key: "title",
              header: "Resource",
              render: (r) => (
                <div>
                  <p className="font-semibold text-[#183D32]">{r.title}</p>
                  <p className="text-[11px] text-[#4D5E57] line-clamp-1">
                    {r.summary}
                  </p>
                </div>
              ),
            },
            {
              key: "category",
              header: "Category",
              render: (r) => (
                <Badge tone="neutral">{r.resource_type.replace("_", " ")}</Badge>
              ),
            },
            {
              key: "status",
              header: "Status",
              render: (r) => (
                <Badge tone={r.is_published ? "sage" : "neutral"}>
                  {r.is_published ? "Published" : "Draft"}
                </Badge>
              ),
            },
            {
              key: "actions",
              header: "Actions",
              className: "text-right",
              render: (r) => (
                <div className="flex flex-wrap justify-end gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => loadForEdit(r)}
                  >
                    Edit
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    loading={pending}
                    onClick={() => handleTogglePublish(r)}
                  >
                    {r.is_published ? "Unpublish" : "Publish"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="danger"
                    onClick={() => setConfirmDelete(r)}
                  >
                    Delete
                  </Button>
                </div>
              ),
            },
          ]}
        />
      </div>

      <ConfirmDialog
        open={Boolean(confirmDelete)}
        title="Delete resource?"
        description={`Permanently remove "${confirmDelete?.title ?? "this resource"}" from the library?`}
        confirmLabel="Delete Resource"
        loading={pending}
        onCancel={() => setConfirmDelete(null)}
        onConfirm={() => {
          if (confirmDelete) executeDelete(confirmDelete.id);
        }}
      />
    </div>
  );
}
