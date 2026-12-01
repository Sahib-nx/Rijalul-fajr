import { z } from "zod";
import { KASHMIR_DISTRICTS } from "@/lib/constants/districts";
import { isValidYmd } from "@/lib/constants/salah";

export const loginSchema = z.object({
  email: z.string().trim().email("Please enter a valid email address."),
  password: z.string().min(8, "Password must be at least 8 characters."),
});

export const signupSchema = z
  .object({
    displayName: z
      .string()
      .trim()
      .min(2, "Display name must be at least 2 characters.")
      .max(60, "Display name must be 60 characters or fewer."),
    email: z.string().trim().email("Please enter a valid email address."),
    password: z
      .string()
      .min(8, "Password must be at least 8 characters.")
      .regex(/[A-Za-z]/, "Password must contain at least one letter.")
      .regex(/[0-9]/, "Password must contain at least one number."),
    district: z.enum(KASHMIR_DISTRICTS, {
      error: "Please select your district in Kashmir.",
    }),
    isMinorManaged: z.boolean().default(false),
    guardianName: z.string().trim().max(80).optional(),
    guardianConsentConfirmed: z.boolean().default(false),
  })
  .superRefine((data, ctx) => {
    if (data.isMinorManaged) {
      if (!data.guardianName || data.guardianName.length < 2) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["guardianName"],
          message:
            "Parent or guardian name is required for youth-managed accounts.",
        });
      }
      if (!data.guardianConsentConfirmed) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["guardianConsentConfirmed"],
          message:
            "Parent or guardian consent is required before creating a youth-managed account.",
        });
      }
    }
  });

export const joinRequestSchema = z
  .object({
    requestType: z.enum([
      "general_member",
      "volunteer",
      "parent_guardian",
      "new_chapter",
    ]),
    applicantName: z
      .string()
      .trim()
      .min(2, "Please provide your name.")
      .max(100),
    email: z.string().trim().email("Please provide a valid email address."),
    phone: z
      .string()
      .trim()
      .max(25, "Phone number looks too long.")
      .optional()
      .or(z.literal("")),
    district: z.enum(KASHMIR_DISTRICTS, {
      error: "Please select a Kashmir district.",
    }),
    area: z
      .string()
      .trim()
      .min(2, "Please specify your town, locality, or village.")
      .max(100),
    chapterId: z.string().uuid().optional().or(z.literal("")),
    proposedChapterName: z.string().trim().max(100).optional(),
    guardianRelationship: z.string().trim().max(60).optional(),
    guardianConsent: z.boolean().default(false),
    notes: z.string().trim().max(1500).optional(),
  })
  .superRefine((data, ctx) => {
    if (
      data.requestType === "new_chapter" &&
      (!data.proposedChapterName || data.proposedChapterName.length < 3)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["proposedChapterName"],
        message: "Please enter the Masjid name.",
      });
    }
    if (data.requestType === "parent_guardian" && !data.guardianConsent) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["guardianConsent"],
        message:
          "Please confirm you are the parent or legal guardian submitting this enquiry.",
      });
    }
  });

function hasHeaderControlChars(value: string): boolean {
  return /[\r\n\0]/.test(value);
}

export const contactMessageSchema = z.object({
  senderName: z
    .string()
    .trim()
    .min(2, "Please enter your full name (at least 2 characters).")
    .max(100, "Name must be 100 characters or fewer.")
    .refine(
      (v) => !hasHeaderControlChars(v),
      "Name contains invalid line-break or control characters."
    ),
  email: z
    .string()
    .trim()
    .max(254, "Email address must be 254 characters or fewer.")
    .email("Please enter a valid email address.")
    .refine(
      (v) => !hasHeaderControlChars(v),
      "Email address contains invalid characters."
    )
    .transform((v) => v.toLowerCase()),
  district: z
    .string()
    .trim()
    .max(60, "District name is too long.")
    .refine(
      (v) => !hasHeaderControlChars(v),
      "District contains invalid characters."
    )
    .optional(),
  subject: z
    .string()
    .trim()
    .min(3, "Please enter a brief subject (at least 3 characters).")
    .max(140, "Subject must be 140 characters or fewer.")
    .refine(
      (v) => !hasHeaderControlChars(v),
      "Subject cannot contain line breaks."
    ),
  message: z
    .string()
    .trim()
    .min(10, "Please share at least a brief message (minimum 10 characters).")
    .max(3000, "Message must be 3000 characters or fewer."),
  idempotencyKey: z
    .string()
    .trim()
    .uuid()
    .optional()
    .or(z.literal("")),
});

export const contactReplySchema = z.object({
  messageId: z.string().uuid("Invalid contact message identifier."),
  subject: z
    .string()
    .trim()
    .min(2, "Reply subject must be at least 2 characters.")
    .max(200, "Reply subject must be 200 characters or fewer.")
    .refine(
      (v) => !hasHeaderControlChars(v),
      "Reply subject cannot contain line breaks."
    ),
  body: z
    .string()
    .trim()
    .min(2, "Please write a reply before sending.")
    .max(5000, "Reply must be 5000 characters or fewer."),
});

export const contactToggleReadSchema = z.object({
  messageId: z.string().uuid("Invalid contact message identifier."),
  isRead: z.boolean(),
});

export const POST_CATEGORIES = [
  "fajr_gathering",
  "community_activity",
  "educational_session",
  "community_announcement",
  "general_update",
] as const;

export const createPostSchema = z
  .object({
    chapterId: z.string().uuid("Please select an approved Masjid."),
    content: z
      .string()
      .trim()
      .min(5, "Please share at least a few words about the activity.")
      .max(2500, "Post content must be 2500 characters or fewer."),
    activityCategory: z.enum(POST_CATEGORIES).optional().nullable(),
    containsMinorImagery: z.boolean().default(false),
    parentalConsentAttested: z.boolean().default(false),
  })
  .superRefine((data, ctx) => {
    if (data.containsMinorImagery && !data.parentalConsentAttested) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["parentalConsentAttested"],
        message:
          "Explicit parental/guardian consent is mandatory before uploading identifiable images of minors.",
      });
    }
  });

export const commentSchema = z.object({
  postId: z.string().uuid(),
  content: z
    .string()
    .trim()
    .min(1, "Comment cannot be empty.")
    .max(1000, "Comment must be 1000 characters or fewer."),
});

export const reportSchema = z.object({
  targetType: z.enum(["post", "comment"]),
  targetId: z.string().uuid(),
  reasonCategory: z.enum([
    "child_safeguarding",
    "minor_privacy",
    "inappropriate_content",
    "misinformation",
    "spam_or_commercial",
    "other",
  ]),
  details: z.string().trim().max(800).optional(),
});

export const eventRegistrationSchema = z
  .object({
    eventId: z.string().uuid(),
    registrantName: z.string().trim().min(2).max(100),
    registrantEmail: z.string().trim().email(),
    participantType: z.enum(["adult", "parent_for_minor"]),
    guardianConfirmed: z.boolean().default(false),
    notes: z.string().trim().max(400).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.participantType === "parent_for_minor" && !data.guardianConfirmed) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["guardianConfirmed"],
        message:
          "Parent or guardian confirmation is required when registering a child or teenager.",
      });
    }
  });

export const chapterSchema = z.object({
  id: z.string().uuid().optional(),
  name: z
    .string()
    .trim()
    .min(3, "Masjid name must be at least 3 characters.")
    .max(100, "Masjid name must be 100 characters or fewer."),
  slug: z
    .string()
    .trim()
    .regex(
      /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
      "Slug may only contain lowercase letters, numbers, and hyphens."
    ),
  district: z.enum(KASHMIR_DISTRICTS, {
    error: "Please select a district in Kashmir.",
  }),
  area: z
    .string()
    .trim()
    .min(2, "Area / locality must be at least 2 characters.")
    .max(100, "Area / locality must be 100 characters or fewer."),
  address: z
    .string()
    .trim()
    .max(300, "Full address must be 300 characters or fewer.")
    .optional()
    .or(z.literal("")),
  landmark: z
    .string()
    .trim()
    .max(180, "Nearby landmark must be 180 characters or fewer.")
    .optional()
    .or(z.literal("")),
  description: z
    .string()
    .trim()
    .max(2000, "Description must be 2000 characters or fewer.")
    .optional()
    .or(z.literal("")),
  approvedContact: z.string().trim().max(160).optional().or(z.literal("")),
  coordinatorId: z.string().uuid().optional().or(z.literal("")),
  status: z.enum(["pending", "active", "rejected", "suspended", "inactive"]),
});

export function isValidPhoneNumber(phone: string): boolean {
  const trimmed = phone.trim();
  if (!/^[+\d\s()-]{7,25}$/.test(trimmed)) return false;
  const digits = trimmed.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15;
}

export const masjidRegistrationSchema = z.object({
  masjidName: z
    .string()
    .trim()
    .min(3, "Masjid name must be at least 3 characters.")
    .max(100, "Masjid name must be 100 characters or fewer."),
  area: z
    .string()
    .trim()
    .min(2, "Please provide the Masjid area or locality.")
    .max(100, "Area / locality must be 100 characters or fewer."),
  district: z.enum(KASHMIR_DISTRICTS, {
    error: "Please select a district in Kashmir.",
  }),
  address: z
    .string()
    .trim()
    .max(300, "Full address must be 300 characters or fewer.")
    .optional()
    .or(z.literal("")),
  landmark: z
    .string()
    .trim()
    .max(180, "Nearby landmark must be 180 characters or fewer.")
    .optional()
    .or(z.literal("")),
  description: z
    .string()
    .trim()
    .max(2000, "Description must be 2000 characters or fewer.")
    .optional()
    .or(z.literal("")),
  representativeName: z
    .string()
    .trim()
    .min(2, "Representative name must be at least 2 characters.")
    .max(100, "Representative name must be 100 characters or fewer."),
  representativePhone: z
    .string()
    .trim()
    .min(7, "Please enter a valid contact number.")
    .max(25, "Contact number must be 25 characters or fewer.")
    .refine(
      isValidPhoneNumber,
      "Please enter a valid phone number (7–15 digits)."
    ),
  representativeEmail: z
    .string()
    .trim()
    .email("Please enter a valid email address.")
    .max(254, "Email address looks too long."),
  authorizationConfirmed: z
    .boolean()
    .refine(
      (v) => v === true,
      "Please confirm that you are authorised to submit this Masjid registration request or have permission to use the Masjid's name."
    ),
});

export const eventSchema = z.object({
  id: z.string().uuid().optional(),
  title: z.string().trim().min(3).max(140),
  slug: z
    .string()
    .trim()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  chapterId: z.string().uuid().optional().or(z.literal("")),
  summary: z.string().trim().min(10).max(300),
  description: z.string().trim().min(10).max(4000),
  startsAt: z.string().min(1),
  endsAt: z.string().optional().or(z.literal("")),
  locationSummary: z.string().trim().min(3).max(180),
  coverImageUrl: z.string().trim().url().optional().or(z.literal("")),
  coverMediaAssetId: z.string().uuid().optional().nullable().or(z.literal("")),
  registrationRequired: z.boolean().default(false),
  maxCapacity: z.coerce.number().int().positive().optional().or(z.literal(0)),
  status: z.enum(["draft", "published", "cancelled"]),
  reminderDaysBefore: z
    .array(z.number().int().min(0).max(30))
    .max(10)
    .optional(),
});

export const eventReminderSchema = z.object({
  eventId: z.string().uuid(),
  audience: z.enum(["all_members", "registered_only"]).default("all_members"),
  customNote: z.string().trim().max(240).optional().or(z.literal("")),
});

export const curatedSignUploadSchema = z.object({
  purpose: z.literal("event_cover").default("event_cover"),
  overrideUsageGuard: z.boolean().optional().default(false),
  overrideReason: z.string().trim().max(500).optional(),
});

export const curatedConfirmUploadSchema = z.object({
  intentId: z.string().uuid(),
  version: z.coerce.number().int().positive("Cloudinary upload version is required."),
  signature: z
    .string()
    .trim()
    .regex(/^[a-f0-9]{40,64}$/i, "Valid Cloudinary upload signature is required."),
});

export const PRAYER_NAME_VALUES = [
  "fajr",
  "dhuhr",
  "asr",
  "maghrib",
  "isha",
] as const;

export const SALAH_STATUS_VALUES = [
  "on_time",
  "late",
  "missed",
  "not_applicable",
] as const;

export const salahDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must use YYYY-MM-DD format.")
  .refine(isValidYmd, "Please choose a valid calendar date.");

export const salahUpsertSchema = z.object({
  prayerDate: salahDateSchema,
  prayerName: z.enum(PRAYER_NAME_VALUES),
  status: z.enum(SALAH_STATUS_VALUES),
});

export const salahClearSchema = z.object({
  prayerDate: salahDateSchema,
  prayerName: z.enum(PRAYER_NAME_VALUES),
});

export const RESOURCE_TYPES = [
  "article",
  "beneficial_reminder",
  "preparation_guide",
  "parent_guidance",
  "guide",
  "islamic_resource",
  "document",
  "external_link",
] as const;

export const resourceSchema = z.object({
  id: z.string().uuid().optional(),
  title: z.string().trim().min(3).max(160),
  slug: z
    .string()
    .trim()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  summary: z.string().trim().min(10).max(400),
  content: z.string().trim().max(10000).optional().or(z.literal("")),
  resourceType: z.enum(RESOURCE_TYPES),
  externalUrl: z.string().trim().url().optional().or(z.literal("")),
  documentUrl: z.string().trim().url().optional().or(z.literal("")),
  sourceAttribution: z.string().trim().max(240).optional().or(z.literal("")),
  isPublished: z.boolean().default(false),
});
