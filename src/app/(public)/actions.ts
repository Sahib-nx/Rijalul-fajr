"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { getSessionContext } from "@/lib/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { submitContactMessageService } from "@/lib/contact/contact-service";
import { submitJoinRequestService } from "@/lib/community/member-services";
import {
  eventRegistrationSchema,
} from "@/lib/validations/schemas";

export interface PublicFormState {
  error?: string;
  success?: string;
  fieldErrors?: Partial<
    Record<"senderName" | "email" | "district" | "subject" | "message", string>
  >;
  referenceId?: string;
  submittedAt?: string;
  duplicate?: boolean;
}

export async function submitJoinRequestAction(
  _prev: PublicFormState,
  formData: FormData
): Promise<PublicFormState> {
  const session = await getSessionContext();
  if (!session) {
    return {
      error: "Please sign in first before submitting a Masjid membership application.",
    };
  }
  if (session.profile.status !== "active") {
    return {
      error: "Your account must be active to submit a Masjid application.",
    };
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return {
      error:
        "Backend connection is not configured yet. Please configure Supabase environment variables.",
    };
  }

  const result = await submitJoinRequestService(
    {
      userId: session.userId,
      input: {
        requestType: formData.get("requestType"),
        applicantName: formData.get("applicantName"),
        email: formData.get("email"),
        phone: formData.get("phone")?.toString() ?? "",
        district: formData.get("district"),
        area: formData.get("area"),
        chapterId: formData.get("chapterId")?.toString() ?? "",
        proposedChapterName:
          formData.get("proposedChapterName")?.toString() ?? "",
        guardianRelationship:
          formData.get("guardianRelationship")?.toString() ?? "",
        guardianConsent: formData.get("guardianConsent") === "on",
        notes: formData.get("notes")?.toString() ?? "",
      },
    },
    { userSupabase: supabase }
  );

  if (result.error) {
    return { error: result.error };
  }

  revalidatePath("/settings");
  revalidatePath("/join");
  revalidatePath("/masjids");
  revalidatePath("/admin/masjids");
  revalidatePath("/admin/chapters");
  revalidatePath("/admin");

  return {
    success:
      result.success ??
      "JazākAllāhu Khayran. Your application has been received. You can track its status in Settings, and you will be notified once reviewed.",
  };
}

export async function submitContactMessageAction(
  _prev: PublicFormState,
  formData: FormData
): Promise<PublicFormState> {
  const [supabase, reqHeaders] = await Promise.all([
    createSupabaseServerClient(),
    headers(),
  ]);

  const forwardedFor = reqHeaders.get("x-forwarded-for");
  const realIp = reqHeaders.get("x-real-ip");
  const clientIp =
    forwardedFor?.split(",")[0]?.trim() || realIp?.trim() || null;

  const result = await submitContactMessageService(
    {
      senderName: formData.get("senderName")?.toString() ?? "",
      email: formData.get("email")?.toString() ?? "",
      district: formData.get("district")?.toString() ?? "",
      subject: formData.get("subject")?.toString() ?? "",
      message: formData.get("message")?.toString() ?? "",
      website: formData.get("website")?.toString() ?? "",
      idempotencyKey: formData.get("idempotencyKey")?.toString() ?? "",
      formStartedAt: formData.get("formStartedAt")?.toString() ?? "",
      clientIp,
    },
    { userSupabase: supabase, requestHeaders: reqHeaders }
  );

  if (result.error) {
    return {
      error: result.error,
      fieldErrors: result.fieldErrors,
    };
  }

  revalidatePath("/admin/messages");
  revalidatePath("/admin");
  revalidatePath("/notifications");

  return {
    success:
      result.success ??
      "Thank you for reaching out. A coordinator will respond to your email.",
    referenceId: result.referenceId,
    submittedAt: result.submittedAt,
    duplicate: result.duplicate,
  };
}

export async function registerForEventAction(
  _prev: PublicFormState,
  formData: FormData
): Promise<PublicFormState> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return {
      error: "Backend connection is not configured yet.",
    };
  }

  const parsed = eventRegistrationSchema.safeParse({
    eventId: formData.get("eventId"),
    registrantName: formData.get("registrantName"),
    registrantEmail: formData.get("registrantEmail"),
    participantType: formData.get("participantType"),
    guardianConfirmed: formData.get("guardianConfirmed") === "on",
    notes: formData.get("notes")?.toString() ?? "",
  });

  if (!parsed.success) {
    return {
      error:
        parsed.error.issues[0]?.message ??
        "Please check your registration details.",
    };
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { error } = await supabase.from("event_registrations").insert({
    event_id: parsed.data.eventId,
    profile_id: user?.id ?? null,
    registrant_name: parsed.data.registrantName,
    registrant_email: parsed.data.registrantEmail,
    participant_type: parsed.data.participantType,
    guardian_confirmed: parsed.data.guardianConfirmed,
    notes: parsed.data.notes || null,
  });

  if (error) {
    return {
      error:
        "Registration could not be completed. Ensure this event is open for registration.",
    };
  }

  return {
    success:
      "Your registration has been recorded. Please look out for Masjid updates.",
  };
}
