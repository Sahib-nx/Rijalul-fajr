"use client";

import React, { useActionState, useEffect } from "react";
import { updateProfileSettingsAction } from "@/app/(member)/actions";
import { useToast } from "@/components/providers/ToastProvider";
import { KASHMIR_DISTRICTS } from "@/lib/constants/districts";
import type { Profile } from "@/lib/types/database";
import { Button } from "@/components/ui/Button";
import {
  FieldLabel,
  SelectInput,
  TextareaInput,
  TextInput,
} from "@/components/ui/FormFields";

const initialState: { error?: string; success?: string } = {};

export function ProfileSettingsForm({ profile }: { profile: Profile }) {
  const [state, action, pending] = useActionState(
    updateProfileSettingsAction,
    initialState
  );
  const { toast } = useToast();

  useEffect(() => {
    if (state.success) {
      toast({ title: "Profile updated", type: "success" });
    } else if (state.error) {
      toast({ title: "Update failed", description: state.error, type: "error" });
    }
  }, [state, toast]);

  return (
    <form action={action} className="space-y-5">
      {state.error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          {state.error}
        </div>
      )}
      {state.success && (
        <div
          role="status"
          className="rounded-xl border border-[#183D32]/20 bg-[#DCE6DE]/75 px-4 py-3 text-sm font-medium text-[#183D32]"
        >
          {state.success}
        </div>
      )}

      <div>
        <FieldLabel htmlFor="displayName" required>
          Display Name
        </FieldLabel>
        <TextInput
          id="displayName"
          name="displayName"
          defaultValue={profile.display_name}
          required
          maxLength={60}
        />
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <FieldLabel htmlFor="district">District</FieldLabel>
          <SelectInput
            id="district"
            name="district"
            defaultValue={profile.district ?? ""}
          >
            <option value="">Select district</option>
            {KASHMIR_DISTRICTS.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </SelectInput>
        </div>

        <div>
          <FieldLabel htmlFor="area">Locality / Area</FieldLabel>
          <TextInput
            id="area"
            name="area"
            defaultValue={profile.area ?? ""}
            placeholder="Your town or mohalla"
          />
        </div>
      </div>

      <div>
        <FieldLabel htmlFor="bio">Short Bio (optional)</FieldLabel>
        <TextareaInput
          id="bio"
          name="bio"
          rows={3}
          maxLength={400}
          defaultValue={profile.bio ?? ""}
          placeholder="Brief community introduction..."
        />
      </div>

      <Button type="submit" loading={pending}>
        Save Profile Settings
      </Button>
    </form>
  );
}
