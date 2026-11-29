"use client";

import React, { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toggleChapterMembershipAction } from "@/app/(member)/actions";
import { useToast } from "@/components/providers/ToastProvider";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";

export function ChapterJoinButton({
  chapterId,
  initialJoined,
  isPending = false,
  alreadyInChapterName = null,
}: {
  chapterId: string;
  initialJoined: boolean;
  isPending?: boolean;
  alreadyInChapterName?: string | null;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [prevInitial, setPrevInitial] = useState(initialJoined);
  const [joined, setJoined] = useState(initialJoined);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pending, startTransition] = useTransition();

  if (prevInitial !== initialJoined) {
    setPrevInitial(initialJoined);
    setJoined(initialJoined);
  }

  function handleConfirmLeave() {
    startTransition(async () => {
      try {
        const res = await toggleChapterMembershipAction(chapterId);
        if (res.error) {
          toast({ title: res.error, type: "error" });
          setConfirmOpen(false);
          return;
        }
        setJoined(Boolean(res.joined));
        setConfirmOpen(false);
        toast({
          title: "You have left the chapter",
          description: "You may now apply to join another local chapter.",
          type: "success",
        });
        router.refresh();
      } catch {
        setConfirmOpen(false);
        toast({
          title: "Connection error",
          description: "Could not leave chapter right now. Please try again.",
          type: "error",
        });
      }
    });
  }

  if (joined) {
    return (
      <>
        <Button
          type="button"
          variant="danger"
          size="sm"
          loading={pending}
          onClick={() => setConfirmOpen(true)}
        >
          Leave Chapter
        </Button>
        <ConfirmDialog
          open={confirmOpen}
          title="Leave this chapter?"
          description="Leaving removes your current chapter membership so you can apply to join another chapter if you wish."
          confirmLabel="Leave Chapter"
          loading={pending}
          onCancel={() => setConfirmOpen(false)}
          onConfirm={handleConfirmLeave}
        />
      </>
    );
  }

  if (isPending) {
    return (
      <Link href="/settings#applications">
        <Badge tone="warning">Application Pending</Badge>
      </Link>
    );
  }

  if (alreadyInChapterName) {
    return (
      <Link href="/profile">
        <Badge tone="neutral">
          Member of {alreadyInChapterName} (Manage)
        </Badge>
      </Link>
    );
  }

  return (
    <ButtonLink href={`/join?chapter=${chapterId}`} size="sm">
      Apply to Join Chapter
    </ButtonLink>
  );
}
