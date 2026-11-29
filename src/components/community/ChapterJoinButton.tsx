"use client";

import React, { useState, useTransition } from "react";
import { toggleChapterMembershipAction } from "@/app/(member)/actions";
import { useToast } from "@/components/providers/ToastProvider";
import { Button } from "@/components/ui/Button";

export function ChapterJoinButton({
  chapterId,
  initialJoined,
}: {
  chapterId: string;
  initialJoined: boolean;
}) {
  const { toast } = useToast();
  const [joined, setJoined] = useState(initialJoined);
  const [pending, startTransition] = useTransition();

  function handleToggle() {
    startTransition(async () => {
      const res = await toggleChapterMembershipAction(chapterId);
      if (res.error) {
        toast({ title: res.error, type: "error" });
        return;
      }
      setJoined(Boolean(res.joined));
      toast({
        title: res.joined ? "Joined chapter feed" : "Left chapter feed",
        type: "success",
      });
    });
  }

  return (
    <Button
      type="button"
      variant={joined ? "secondary" : "primary"}
      size="sm"
      loading={pending}
      onClick={handleToggle}
    >
      {joined ? "Joined Chapter ✓" : "Follow Chapter"}
    </Button>
  );
}
