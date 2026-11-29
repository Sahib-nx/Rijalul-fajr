import React from "react";
import { Eye } from "lucide-react";

export function DevPreviewBanner({
  context = "this section",
}: {
  context?: string;
}) {
  return (
    <div
      role="status"
      className="mb-6 flex items-start gap-3 rounded-2xl border border-[#C6A66A]/45 bg-[#C6A66A]/12 px-4 py-3 text-xs text-[#263B35]"
    >
      <Eye className="h-4 w-4 shrink-0 text-[#7C5F2A] mt-0.5" />
      <p className="leading-relaxed">
        <strong className="font-semibold text-[#183D32]">
          Development Preview Content:
        </strong>{" "}
        Sample placeholder records are shown for {context} because no live
        records exist in Supabase yet. Once migrations are applied and real
        records are published, live data replaces previews automatically.
      </p>
    </div>
  );
}
