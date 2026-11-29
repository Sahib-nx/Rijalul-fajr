"use client";

import React, { useActionState, useEffect, useRef, useState } from "react";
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
  const lastStateRef = useRef(state);

  const profileKey = `${profile.display_name}|${profile.district ?? ""}|${profile.area ?? ""}|${profile.bio ?? ""}`;
  const [prevProfileKey, setPrevProfileKey] = useState(profileKey);
  const [displayName, setDisplayName] = useState(profile.display_name);
  const [district, setDistrict] = useState(profile.district ?? "");
  const [area, setArea] = useState(profile.area ?? "");
  const [bio, setBio] = useState(profile.bio ?? "");

  if (prevProfileKey !== profileKey) {
    setPrevProfileKey(profileKey);
    setDisplayName(profile.display_name);
    setDistrict(profile.district ?? "");
    setArea(profile.area ?? "");
    setBio(profile.bio ?? "");
  }

  useEffect(() => {
    if (lastStateRef.current === state) return;
    lastStateRef.current = state;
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
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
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
            value={district}
            onChange={(e) => setDistrict(e.target.value)}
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
            value={area}
            onChange={(e) => setArea(e.target.value)}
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
          value={bio}
          onChange={(e) => setBio(e.target.value)}
          placeholder="Brief community introduction..."
        />
      </div>

      <Button type="submit" loading={pending}>
        Save Profile Settings
      </Button>
    </form>
  );
}
