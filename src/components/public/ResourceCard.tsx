import React from "react";
import {
  ExternalLink,
  BookOpen,
  Compass,
  FileText,
  Download,
  Sparkles,
  Users,
  FileCheck,
} from "lucide-react";
import type { ResourceItem, ResourceType } from "@/lib/types/database";
import { Badge } from "@/components/ui/Badge";

const TYPE_META: Record<
  ResourceType,
  { label: string; icon: React.ReactNode }
> = {
  article: { label: "Article", icon: <FileText className="h-3.5 w-3.5" /> },
  beneficial_reminder: {
    label: "Beneficial Reminder",
    icon: <Sparkles className="h-3.5 w-3.5" />,
  },
  preparation_guide: {
    label: "Preparation Guide",
    icon: <Compass className="h-3.5 w-3.5" />,
  },
  parent_guidance: {
    label: "Parent Guidance",
    icon: <Users className="h-3.5 w-3.5" />,
  },
  guide: { label: "Practical Guide", icon: <Compass className="h-3.5 w-3.5" /> },
  islamic_resource: {
    label: "Islamic Resource",
    icon: <BookOpen className="h-3.5 w-3.5" />,
  },
  document: {
    label: "Document",
    icon: <FileCheck className="h-3.5 w-3.5" />,
  },
  external_link: {
    label: "Verified Link",
    icon: <ExternalLink className="h-3.5 w-3.5" />,
  },
};

export function ResourceCard({ resource }: { resource: ResourceItem }) {
  const meta = TYPE_META[resource.resource_type] ?? TYPE_META.article;

  return (
    <article className="flex min-w-0 flex-col justify-between overflow-hidden rounded-2xl border border-[#183D32]/10 bg-white p-6 shadow-[0_2px_16px_-4px_rgba(24,61,50,0.06)]">
      <div className="min-w-0">
        <div className="flex items-center justify-between gap-2">
          <Badge tone="sage">
            {meta.icon}
            {meta.label}
          </Badge>
          {resource.source_attribution && (
            <span className="text-[11px] font-medium text-[#4D5E57] truncate max-w-44">
              {resource.source_attribution}
            </span>
          )}
        </div>

        <h3 className="mt-4 break-words font-serif text-2xl font-semibold text-[#183D32]">
          {resource.title}
        </h3>
        <p className="mt-2 break-words [overflow-wrap:anywhere] text-sm text-[#4D5E57] leading-relaxed">
          {resource.summary}
        </p>

        {resource.content && (
          <div className="mt-4 break-words [overflow-wrap:anywhere] rounded-xl bg-[#F3F1E8]/75 p-4 text-sm text-[#263B35] leading-relaxed whitespace-pre-line">
            {resource.content}
          </div>
        )}
      </div>

      {(resource.document_url || resource.external_url) && (
        <div className="mt-5 pt-4 border-t border-[#183D32]/8 flex flex-wrap gap-4">
          {resource.document_url && (
            <a
              href={resource.document_url}
              target="_blank"
              rel="noopener noreferrer"
              download
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#183D32] hover:text-[#263B35] underline underline-offset-4"
            >
              <Download className="h-3.5 w-3.5 text-[#C6A66A]" />
              Download document
            </a>
          )}
          {resource.external_url && (
            <a
              href={resource.external_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#183D32] hover:text-[#263B35] underline underline-offset-4"
            >
              Open external resource
              <ExternalLink className="h-3.5 w-3.5 text-[#C6A66A]" />
            </a>
          )}
        </div>
      )}
    </article>
  );
}
