"use client";

import React, { useActionState, useEffect, useRef, useState } from "react";
import { CheckCircle2, MailCheck, RotateCcw, Send } from "lucide-react";
import {
  submitContactMessageAction,
  type PublicFormState,
} from "@/app/(public)/actions";
import { useToast } from "@/components/providers/ToastProvider";
import { Button } from "@/components/ui/Button";
import {
  FieldError,
  FieldHint,
  FieldLabel,
  SelectInput,
  TextareaInput,
  TextInput,
} from "@/components/ui/FormFields";
import { KASHMIR_DISTRICTS } from "@/lib/constants/districts";
import { contactMessageSchema } from "@/lib/validations/schemas";

const initialState: PublicFormState = {};

type FieldName = "senderName" | "email" | "district" | "subject" | "message";
type FieldErrorsMap = Partial<Record<FieldName, string>>;

function createClientUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "";
}

export function ContactForm() {
  const [state, action, pending] = useActionState(
    submitContactMessageAction,
    initialState
  );
  const { toast } = useToast();

  const [senderName, setSenderName] = useState("");
  const [email, setEmail] = useState("");
  const [district, setDistrict] = useState("");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [clientErrors, setClientErrors] = useState<FieldErrorsMap>({});
  const [dismissedSuccessRef, setDismissedSuccessRef] = useState<string | null>(
    null
  );

  // Lazy initializers keep first render pure while giving each submission a
  // unique client idempotency key and bot-timing marker once mounted.
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() =>
    createClientUuid()
  );
  const [formStartedAt, setFormStartedAt] = useState<string>(() =>
    String(Date.now())
  );
  const lastNotifiedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    const eventKey = state.success
      ? `ok:${state.referenceId ?? ""}:${state.success}`
      : state.error
      ? `err:${state.error}`
      : null;

    if (!eventKey || eventKey === lastNotifiedKeyRef.current) return;
    lastNotifiedKeyRef.current = eventKey;

    if (state.success) {
      toast({
        title: "Message sent",
        description: state.success,
        type: "success",
      });
    } else if (state.error) {
      toast({
        title: "Unable to send",
        description: state.error,
        type: "error",
      });
    }
  }, [state, toast]);

  const activeSuccessKey = state.success
    ? `${state.referenceId ?? ""}:${state.success}`
    : null;
  const showConfirmation =
    Boolean(state.success) && activeSuccessKey !== dismissedSuccessRef;

  const mergedErrors: FieldErrorsMap = {
    ...(state.fieldErrors ?? {}),
    ...clientErrors,
  };

  function clearFieldError(field: FieldName) {
    setClientErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }

  function handleValidateBeforeSubmit(e: React.FormEvent<HTMLFormElement>) {
    if (pending) {
      e.preventDefault();
      return;
    }

    const parsed = contactMessageSchema.safeParse({
      senderName,
      email,
      district,
      subject,
      message,
      idempotencyKey,
    });

    if (!parsed.success) {
      e.preventDefault();
      const nextErrors: FieldErrorsMap = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] as FieldName | undefined;
        if (key && !nextErrors[key]) {
          nextErrors[key] = issue.message;
        }
      }
      setClientErrors(nextErrors);
      toast({
        title: "Please check your message",
        description:
          parsed.error.issues[0]?.message ??
          "Please review the highlighted fields.",
        type: "error",
      });
      return;
    }

    setClientErrors({});
  }

  function handleResetForNewMessage() {
    setDismissedSuccessRef(activeSuccessKey);
    setSenderName("");
    setEmail("");
    setDistrict("");
    setSubject("");
    setMessage("");
    setClientErrors({});
    setIdempotencyKey(createClientUuid());
    setFormStartedAt(String(Date.now()));
  }

  if (showConfirmation) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="rounded-2xl border border-[#C6A66A]/45 bg-[#F3F1E8]/65 p-6 sm:p-8 text-center space-y-5"
      >
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#183D32] text-[#C6A66A] shadow-xs">
          <MailCheck className="h-7 w-7" />
        </div>

        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#7C5F2A]">
            Submission Confirmed
          </p>
          <h2 className="font-serif text-2xl sm:text-3xl font-semibold text-[#183D32]">
            Message Received Safely
          </h2>
          <p className="mx-auto max-w-md text-sm text-[#4D5E57] leading-relaxed">
            {state.success}
          </p>
        </div>

        <div className="mx-auto max-w-md rounded-xl border border-[#183D32]/12 bg-white px-4 py-3.5 text-left text-xs text-[#263B35] space-y-1.5">
          {subject.trim() && (
            <div className="flex items-center justify-between gap-3">
              <span className="text-[#4D5E57]">Subject</span>
              <span className="font-medium text-[#183D32] truncate max-w-[220px]">
                {subject.trim()}
              </span>
            </div>
          )}
          {email.trim() && (
            <div className="flex items-center justify-between gap-3">
              <span className="text-[#4D5E57]">Reply Address</span>
              <span className="font-medium text-[#183D32] truncate max-w-[220px]">
                {email.trim()}
              </span>
            </div>
          )}
          {state.referenceId && (
            <div className="flex items-center justify-between gap-3">
              <span className="text-[#4D5E57]">Reference ID</span>
              <span className="font-mono text-[11px] text-[#7C5F2A]">
                {state.referenceId.slice(0, 8).toUpperCase()}
              </span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
          <Button
            type="button"
            variant="outline"
            size="md"
            onClick={handleResetForNewMessage}
          >
            <RotateCcw className="h-4 w-4" />
            Send Another Message
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form
      action={action}
      onSubmit={handleValidateBeforeSubmit}
      noValidate
      className="space-y-5"
    >
      <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
      <input type="hidden" name="formStartedAt" value={formStartedAt} />

      {/* Honeypot spam trap — hidden from real users and assistive tech */}
      <div className="sr-only" aria-hidden="true">
        <label htmlFor="contact-website">Leave this field empty</label>
        <input
          id="contact-website"
          name="website"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          defaultValue=""
        />
      </div>

      {state.error && (
        <div
          role="alert"
          className="rounded-xl border border-[#8B2E2E]/25 bg-red-50 px-4 py-3 text-sm text-[#8B2E2E]"
        >
          {state.error}
        </div>
      )}

      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <FieldLabel htmlFor="senderName" required>
            Full name
          </FieldLabel>
          <TextInput
            id="senderName"
            name="senderName"
            required
            maxLength={100}
            autoComplete="name"
            disabled={pending}
            value={senderName}
            onChange={(e) => {
              setSenderName(e.target.value);
              clearFieldError("senderName");
            }}
            aria-invalid={Boolean(mergedErrors.senderName)}
            placeholder="Your full name"
          />
          <FieldError message={mergedErrors.senderName} />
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
            maxLength={254}
            autoComplete="email"
            disabled={pending}
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              clearFieldError("email");
            }}
            aria-invalid={Boolean(mergedErrors.email)}
            placeholder="you@example.com"
          />
          <FieldError message={mergedErrors.email} />
        </div>
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <FieldLabel htmlFor="district">District (optional)</FieldLabel>
          <SelectInput
            id="district"
            name="district"
            disabled={pending}
            value={district}
            onChange={(e) => {
              setDistrict(e.target.value);
              clearFieldError("district");
            }}
            aria-invalid={Boolean(mergedErrors.district)}
          >
            <option value="">General Valley Inquiry</option>
            {KASHMIR_DISTRICTS.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </SelectInput>
          <FieldError message={mergedErrors.district} />
        </div>
        <div>
          <FieldLabel htmlFor="subject" required>
            Subject
          </FieldLabel>
          <TextInput
            id="subject"
            name="subject"
            required
            maxLength={140}
            disabled={pending}
            value={subject}
            onChange={(e) => {
              setSubject(e.target.value);
              clearFieldError("subject");
            }}
            aria-invalid={Boolean(mergedErrors.subject)}
            placeholder="How can we assist?"
          />
          <FieldError message={mergedErrors.subject} />
        </div>
      </div>

      <div>
        <div className="flex items-center justify-between gap-2">
          <FieldLabel htmlFor="message" required>
            Message
          </FieldLabel>
          <span className="text-xs text-[#4D5E57] mb-1.5">
            {message.length} / 3000
          </span>
        </div>
        <TextareaInput
          id="message"
          name="message"
          rows={5}
          required
          maxLength={3000}
          disabled={pending}
          value={message}
          onChange={(e) => {
            setMessage(e.target.value);
            clearFieldError("message");
          }}
          aria-invalid={Boolean(mergedErrors.message)}
          placeholder="Write your message for the coordination team..."
        />
        <FieldError message={mergedErrors.message} />
        <FieldHint>
          Your message is stored privately and reviewed only by verified Rijāl
          al-Fajr administrators.
        </FieldHint>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <p className="inline-flex items-center gap-1.5 text-xs text-[#4D5E57]">
          <CheckCircle2 className="h-3.5 w-3.5 text-[#183D32]" />
          Replies are sent to your email address
        </p>
        <Button type="submit" loading={pending} disabled={pending} size="lg">
          <Send className="h-4 w-4" />
          Send Message
        </Button>
      </div>
    </form>
  );
}
