import React from "react";
import type { Chapter } from "@/lib/types/database";
import { MasjidCard } from "./MasjidCard";

export function ChapterCard({
  chapter,
  isJoined = false,
}: {
  chapter: Chapter;
  isJoined?: boolean;
}) {
  return <MasjidCard chapter={chapter} isJoined={isJoined} />;
}
