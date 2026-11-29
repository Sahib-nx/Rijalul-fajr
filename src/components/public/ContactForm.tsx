"use client";

import React, { useActionState, useEffect } from "react";
import {
  submitContactMessageAction,
  type PublicFormState,
} from "@/app/(public)/actions";
import { useToast } from "@/components/providers/ToastProvider";
import { Button } from "@/components/ui/Button";
import {
  FieldLabel,
  SelectInput,
  TextareaInput,
  TextInput,
} from "@/components/ui/FormFields";
import { KASHMIR_DISTRICTS } from "@/lib/constants/districts";

const initialState: PublicFormState = {};

export function ContactForm() {
  const [state, action, pending] = useActionState(
    submitContactMessageAction,
    initialState
  );
  const { toast } = useToast();

  useEffect(() => {
    if (state.success) {
      toast({ title: "Message sent", description: state.success, type: "success" });
    } else if (state.error) {
      toast({ title: "Unable to send", description: state.error, type: "error" });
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
          className="rounded-xl border border-[#183D32]/20 bg-[#DCE6DE]/75 px-4 py-4 text-sm font-medium text-[#183D32]"
        >
          {state.success}
        </div>
      )}

      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <FieldLabel htmlFor="senderName" required>
            Your name
          </FieldLabel>
          <TextInput
            id="senderName"
            name="senderName"
            required
            placeholder="Full name"
          />
        </div>
        <div>
          <FieldLabel htmlFor="email" required>
            Email address
          </FieldLabel>
          <TextInput
            id="email"
            name="email"
            type="email"
            required
            placeholder="you@example.com"
          />
        </div>
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <FieldLabel htmlFor="district">District (optional)</FieldLabel>
          <SelectInput id="district" name="district" defaultValue="">
            <option value="">General Valley Inquiry</option>
            {KASHMIR_DISTRICTS.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </SelectInput>
        </div>
        <div>
          <FieldLabel htmlFor="subject" required>
            Subject
          </FieldLabel>
          <TextInput
            id="subject"
            name="subject"
            required
            placeholder="How can we assist?"
          />
        </div>
      </div>

      <div>
        <FieldLabel htmlFor="message" required>
          Message
        </FieldLabel>
        <TextareaInput
          id="message"
          name="message"
          rows={5}
          required
          placeholder="Write your message for the coordination team..."
        />
      </div>

      <Button type="submit" loading={pending} size="lg">
        Send Message
      </Button>
    </form>
  );
}
