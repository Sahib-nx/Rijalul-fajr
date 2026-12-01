"use client";

import React, { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { cancelJoinRequestAction } from "@/app/(member)/actions";
import { useToast } from "@/components/providers/ToastProvider";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";

export function CancelJoinRequestButton({
  requestId,
  masjidName,
}: {
  requestId: string;
  masjidName?: string | null;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pending, startTransition] = useTransition();

  function handleConfirmCancel() {
    startTransition(async () => {
      try {
        const res = await cancelJoinRequestAction(requestId);
        if (res.error) {
          toast({
            title: "Could not cancel request",
            description: res.error,
            type: "error",
          });
          setConfirmOpen(false);
          return;
        }
        setConfirmOpen(false);
        toast({
          title: "Membership request cancelled",
          description: masjidName
            ? `Your pending request for ${masjidName} has been withdrawn.`
            : "Your pending Masjid membership request has been withdrawn.",
          type: "info",
        });
        router.refresh();
      } catch {
        setConfirmOpen(false);
        toast({
          title: "Connection error",
          description: "Unable to cancel your request right now.",
          type: "error",
        });
      }
    });
  }

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        loading={pending}
        onClick={() => setConfirmOpen(true)}
      >
        Cancel Request
      </Button>
      <ConfirmDialog
        open={confirmOpen}
        title="Cancel Masjid membership request?"
        description={
          masjidName
            ? `Withdraw your pending membership request for ${masjidName}? You can submit another request later if you wish.`
            : "Withdraw your pending Masjid membership request?"
        }
        confirmLabel="Withdraw Request"
        loading={pending}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={handleConfirmCancel}
      />
    </>
  );
}
