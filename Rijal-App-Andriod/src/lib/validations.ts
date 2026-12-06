import { z } from "zod";
import { KASHMIR_DISTRICTS } from "@/lib/constants";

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

export const createPostSchema = z
  .object({
    chapterId: z.string().uuid("Please select an approved Masjid."),
    content: z
      .string()
      .trim()
      .min(5, "Please share at least a few words about the activity.")
      .max(2500, "Post content must be 2500 characters or fewer."),
    activityCategory: z
      .enum([
        "fajr_gathering",
        "community_activity",
        "educational_session",
        "community_announcement",
        "general_update",
      ])
      .optional()
      .nullable(),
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

export const joinRequestSchema = z
  .object({
    requestType: z.enum(["general_member", "volunteer", "parent_guardian"]),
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
    guardianRelationship: z.string().trim().max(60).optional(),
    guardianConsent: z.boolean().default(false),
    notes: z.string().trim().max(1500).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.requestType === "parent_guardian" && !data.guardianConsent) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["guardianConsent"],
        message:
          "Please confirm you are the parent or legal guardian submitting this enquiry.",
      });
    }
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

export const profileUpdateSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(2, "Display name must be at least 2 characters.")
    .max(60, "Display name must be 60 characters or fewer."),
  district: z
    .enum(KASHMIR_DISTRICTS)
    .optional()
    .or(z.literal("")),
  area: z.string().trim().max(100).optional().or(z.literal("")),
  bio: z.string().trim().max(400).optional().or(z.literal("")),
});
