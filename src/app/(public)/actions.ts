"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  contactMessageSchema,
  eventRegistrationSchema,
  joinRequestSchema,
} from "@/lib/validations/schemas";

export interface PublicFormState {
  error?: string;
  success?: string;
}

export async function submitJoinRequestAction(
  _prev: PublicFormState,
  formData: FormData
): Promise<PublicFormState> {
  const session = await getSessionContext();
  if (!session) {
    return {
      error: "Please sign in first before submitting a chapter or join application.",
    };
  }
  if (session.profile.status !== "active") {
    return {
      error: "Your account must be active to submit a chapter or join application.",
    };
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return {
      error:
        "Backend connection is not configured yet. Please configure Supabase environment variables.",
    };
  }

  const parsed = joinRequestSchema.safeParse({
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
  });

  if (!parsed.success) {
    return {
      error:
        parsed.error.issues[0]?.message ??
        "Please check the fields in your application.",
    };
  }

  if (parsed.data.requestType === "general_member") {
    const [{ data: anyMembership }, { data: anyPendingGeneral }] =
      await Promise.all([
        supabase
          .from("chapter_members")
          .select("id")
          .eq("profile_id", session.userId)
          .limit(1),
        supabase
          .from("join_requests")
          .select("id")
          .eq("applicant_id", session.userId)
          .eq("request_type", "general_member")
          .eq("status", "pending")
          .limit(1),
      ]);

    if ((anyMembership ?? []).length > 0) {
      return {
        error:
          "You are already a member of a chapter. You may join only one chapter at a time — leave your current chapter in Profile or Settings before applying to another.",
      };
    }

    if ((anyPendingGeneral ?? []).length > 0) {
      return {
        error:
          "You already have a pending chapter membership request. Check its status in Settings.",
      };
    }
  }

  if (parsed.data.chapterId) {
    const { data: existingPending } = await supabase
      .from("join_requests")
      .select("id")
      .eq("applicant_id", session.userId)
      .eq("chapter_id", parsed.data.chapterId)
      .eq("status", "pending")
      .maybeSingle();

    if (existingPending) {
      return {
        error:
          "You already have a pending application for this chapter. You can check its status in Settings.",
      };
    }
  }

  const { error } = await supabase.from("join_requests").insert({
    applicant_id: session.userId,
    request_type: parsed.data.requestType,
    applicant_name: parsed.data.applicantName,
    email: parsed.data.email,
    phone: parsed.data.phone || null,
    district: parsed.data.district,
    area: parsed.data.area,
    chapter_id: parsed.data.chapterId || null,
    proposed_chapter_name: parsed.data.proposedChapterName || null,
    guardian_relationship: parsed.data.guardianRelationship || null,
    guardian_consent: parsed.data.guardianConsent,
    notes: parsed.data.notes || null,
  });

  if (error) {
    return {
      error: "Unable to submit your request right now. Please try again.",
    };
  }

  revalidatePath("/settings");
  revalidatePath("/join");
  revalidatePath("/admin/chapters");
  revalidatePath("/admin");

  return {
    success:
      "JazākAllāhu Khayran. Your application has been received. You can track its status in Settings, and you will be notified once reviewed.",
  };
}

export async function submitContactMessageAction(
  _prev: PublicFormState,
  formData: FormData
): Promise<PublicFormState> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return {
      error:
        "Backend connection is not configured yet. Please configure Supabase environment variables.",
    };
  }

  const parsed = contactMessageSchema.safeParse({
    senderName: formData.get("senderName"),
    email: formData.get("email"),
    district: formData.get("district")?.toString() ?? "",
    subject: formData.get("subject"),
    message: formData.get("message"),
  });

  if (!parsed.success) {
    return {
      error:
        parsed.error.issues[0]?.message ?? "Please complete all required fields.",
    };
  }

  const { error } = await supabase.from("contact_messages").insert({
    sender_name: parsed.data.senderName,
    email: parsed.data.email,
    district: parsed.data.district || null,
    subject: parsed.data.subject,
    message: parsed.data.message,
  });

  if (error) {
    return { error: "Could not send message right now. Please try again." };
  }

  return {
    success:
      "Thank you for reaching out. A coordinator will respond to your email.",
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
      "Your registration has been recorded. Please look out for chapter updates.",
  };
}
