"use client";

import React, { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toggleChapterMembershipAction } from "@/app/(member)/actions";
import { useToast } from "@/components/providers/ToastProvider";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";

export function ChapterJoinButton({
  chapterId,
  initialJoined,
  isPending = false,
}: {
  chapterId: string;
  initialJoined: boolean;
  isPending?: boolean;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [joined, setJoined] = useState(initialJoined);
  const [pending, startTransition] = useTransition();

  function handleLeave() {
    startTransition(async () => {
      const res = await toggleChapterMembershipAction(chapterId);
      if (res.error) {
        toast({ title: res.error, type: "error" });
        return;
      }
      setJoined(Boolean(res.joined));
      toast({
        title: "Left chapter",
        type: "success",
      });
      router.refresh();
    });
  }

  if (joined) {
    return (
      <Button
        type="button"
        variant="secondary"
        size="sm"
        loading={pending}
        onClick={handleLeave}
      >
        Member ✓ (Leave)
      </Button>
    );
  }

  if (isPending) {
    return (
      <Link href="/settings#applications">
        <Badge tone="warning">Application Pending</Badge>
      </Link>
    );
  }

  return (
    <ButtonLink href={`/join?chapter=${chapterId}`} size="sm">
      Apply to Join Chapter
    </ButtonLink>
  );
}
