"use client";

import React, { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { X, ChevronLeft, ChevronRight, Calendar, MapPin } from "lucide-react";
import type { GalleryPhotoItem } from "@/lib/data/public";
import { POST_CATEGORY_LABELS } from "@/lib/constants/post-categories";
import { Badge } from "@/components/ui/Badge";

const GALLERY_DATE_FORMATTER = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

export function GalleryGrid({ photos }: { photos: GalleryPhotoItem[] }) {
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);

  useEffect(() => {
    if (selectedIndex === null) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setSelectedIndex(null);
      if (e.key === "ArrowRight") {
        setSelectedIndex((prev) =>
          prev === null ? null : (prev + 1) % photos.length
        );
      }
      if (e.key === "ArrowLeft") {
        setSelectedIndex((prev) =>
          prev === null ? null : (prev - 1 + photos.length) % photos.length
        );
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedIndex, photos.length]);

  const activePhoto =
    selectedIndex !== null ? photos[selectedIndex] ?? null : null;

  return (
    <>
      <div className="grid gap-4 grid-cols-2 sm:grid-cols-3 lg:grid-cols-4">
        {photos.map((photo, idx) => (
          <button
            key={photo.id}
            type="button"
            onClick={() => setSelectedIndex(idx)}
            className="group relative aspect-square overflow-hidden rounded-2xl border border-[#183D32]/12 bg-white text-left shadow-xs transition hover:-translate-y-0.5 hover:border-[#C6A66A]/65 cursor-pointer"
          >
            <Image
              src={photo.thumbnailUrl}
              alt={photo.chapter ? `${photo.chapter.name} activity` : "Approved community photograph"}
              fill
              sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw"
              loading="lazy"
              unoptimized={photo.thumbnailUrl.startsWith("http")}
              className="object-cover transition-transform duration-300 group-hover:scale-105"
            />
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/35 to-transparent p-3 text-white opacity-95">
              {photo.chapter && (
                <p className="text-[11px] font-semibold truncate">
                  {photo.chapter.name}
                </p>
              )}
              <p className="text-[10px] text-white/80">
                {GALLERY_DATE_FORMATTER.format(new Date(photo.publishedAt))}
              </p>
            </div>
          </button>
        ))}
      </div>

      {/* Lightbox Modal */}
      {activePhoto && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Gallery photograph viewer"
          onClick={() => setSelectedIndex(null)}
        >
          <button
            type="button"
            onClick={() => setSelectedIndex(null)}
            className="absolute right-4 top-4 rounded-full bg-white/15 p-2 text-white hover:bg-white/25"
            aria-label="Close photograph"
          >
            <X className="h-5 w-5" />
          </button>

          {photos.length > 1 && (
            <>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedIndex((prev) =>
                    prev === null
                      ? 0
                      : (prev - 1 + photos.length) % photos.length
                  );
                }}
                className="absolute left-3 sm:left-6 top-1/2 -translate-y-1/2 rounded-full bg-white/15 p-2.5 text-white hover:bg-white/25"
                aria-label="Previous photograph"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedIndex((prev) =>
                    prev === null ? 0 : (prev + 1) % photos.length
                  );
                }}
                className="absolute right-3 sm:right-6 top-1/2 -translate-y-1/2 rounded-full bg-white/15 p-2.5 text-white hover:bg-white/25"
                aria-label="Next photograph"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            </>
          )}

          <div
            className="w-full max-w-4xl overflow-hidden rounded-2xl bg-[#17221E] text-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="relative h-[58vh] w-full bg-black">
              <Image
                src={activePhoto.fullUrl}
                alt="Approved community photograph"
                fill
                sizes="(max-width: 1024px) 100vw, 896px"
                unoptimized={activePhoto.fullUrl.startsWith("http")}
                className="object-contain"
              />
            </div>

            <div className="p-5 sm:p-6 bg-white text-[#17221E] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {activePhoto.chapter && (
                    <Badge tone="sage">
                      <MapPin className="h-3 w-3" />
                      {activePhoto.chapter.name} ({activePhoto.chapter.district})
                    </Badge>
                  )}
                  {activePhoto.category && (
                    <Badge tone="gold">
                      {POST_CATEGORY_LABELS[activePhoto.category]}
                    </Badge>
                  )}
                </div>
                <span className="inline-flex items-center gap-1 text-xs text-[#4D5E57]">
                  <Calendar className="h-3.5 w-3.5 text-[#C6A66A]" />
                  {GALLERY_DATE_FORMATTER.format(new Date(activePhoto.publishedAt))}
                </span>
              </div>

              <p className="text-sm leading-relaxed text-[#263B35] line-clamp-3">
                {activePhoto.caption}
              </p>

              <div className="flex items-center justify-between pt-2 border-t border-[#183D32]/10 text-xs">
                <span className="text-[#4D5E57]">
                  Shared by {activePhoto.authorName}
                </span>
                <Link
                  href={`/community/post/${activePhoto.postId}`}
                  className="font-semibold text-[#183D32] underline underline-offset-4"
                >
                  Open full post →
                </Link>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
