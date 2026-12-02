import { z } from "zod";
import { US_STATES } from "@/server/policies/independent";
import { tutorProfileSchema } from "./tutor-profile";

// Shared by the onboarding wizard (client-side step checks) and the server action.

export const TIME_BLOCKS = [
  { value: "before_school", label: "Before school" },
  { value: "lunch", label: "Lunch" },
  { value: "after_school", label: "After school" },
  { value: "evening", label: "Evenings" },
  { value: "weekend", label: "Weekends" },
] as const;

export const COURSE_GRADES = ["A+", "A", "A−", "B+", "B"] as const;
export const STUDENT_GRADES = [9, 10, 11, 12] as const;

/** Catalog subjects are keyed by id; custom ("Other") courses by `custom:<name>`. */
export const customKey = (name: string) => `custom:${name}`;
export const isCustomKey = (key: string) => key.startsWith("custom:");
export const customName = (key: string) => key.slice("custom:".length);

const email = z.string().trim().toLowerCase().email("Enter a valid email address");
export const emailDomain = (address: string) => address.trim().toLowerCase().split("@")[1] ?? "";

/** Optional class details for a subject a learner wants help with (their teacher gets a weekly digest). */
export const classInfoSchema = z.object({
  className: z.string().trim().max(60, "Keep the class name under 60 characters").optional(),
  teacherName: z.string().trim().max(80, "Keep the teacher's name under 80 characters").optional(),
  teacherEmail: z.union([email, z.literal("")]).optional(),
});
export type ClassInfo = z.input<typeof classInfoSchema>;

export const onboardingSchema = z
  .object({
    role: z.enum(["learner", "tutor"]),
    /** "independent" needs no school: paid sessions, no teacher approval (INDEPENDENT_PATH=on). */
    path: z.enum(["school", "independent"]).default("school"),
    firstName: z.string().trim().min(1, "Enter your first name").max(40),
    lastName: z.string().trim().min(1, "Enter your last name").max(40),
    // School path only.
    school: z
      .discriminatedUnion("kind", [
        z.object({ kind: z.literal("listed"), schoolId: z.string().min(1, "Pick your school") }),
        z.object({ kind: z.literal("unlisted"), schoolName: z.string().trim().min(2, "Tell us your school's name").max(120) }),
      ])
      .optional(),
    // Required on the school path; optional on the independent path (college students, adults).
    grade: z.number().int().min(9).max(12).nullable().optional(),
    // Independent path only.
    birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter your date of birth").optional(),
    city: z.string().trim().max(60, "Keep the city under 60 characters").optional(),
    region: z.enum(US_STATES).optional(),
    timeZone: z.string().max(64).optional(),
    schoolEmail: z.union([email, z.literal("")]).optional(),
    subjectKeys: z.array(z.string().min(1)).min(1, "Pick at least one subject").max(40),
    endorsements: z
      .record(
        z.string(),
        z.object({ teacherEmail: email, courseGrade: z.enum(COURSE_GRADES).optional() }),
      )
      .default({}),
    blocks: z
      .array(z.enum(["before_school", "lunch", "after_school", "evening", "weekend"]))
      .min(1, "Pick at least one time you're usually free"),
    format: z.enum(["in_person", "online", "both"]),
    // Learners only: optional class and teacher per subject (subject key → details).
    classes: z.record(z.string(), classInfoSchema).default({}),
    // Required while parent consent is on (PARENT_CONSENT=true); otherwise optional, for FYI summaries.
    parentEmail: z.union([email, z.literal("")]).optional(),
    sendSummaries: z.boolean().default(true),
    // Tutors, both paths: the "Your profile" step.
    profile: tutorProfileSchema.optional(),
    // School tutors: the school spaces they'll meet in (from the school's approved spaces).
    schoolSpaces: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
    // Independent, "Where & when": how they meet, and the libraries (tutors: where they meet; learners: near them).
    meet: z.enum(["online", "in_person", "both"]).optional(),
    libraryIds: z.array(z.string().min(1)).max(30).default([]),
    // Independent tutors, "How you tutor" (FEATURE_SPEC 2026-12-02): volunteering (on by default) and/or paid
    // tutoring with a rate, paid directly (default) and/or through TierUp with Stripe (set up after sign-up).
    volunteerOn: z.boolean().default(true),
    paidOn: z.boolean().default(false),
    payDirectOn: z.boolean().default(true),
    payStripeOn: z.boolean().default(false),
    rateCents: z.number().int().optional(),
    payoutProvider: z.enum(["stripe_bank", "debit_instant"]).optional(),
    payoutSchedule: z.enum(["weekly", "biweekly", "monthly"]).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.path === "school") {
      if (!v.school) ctx.addIssue({ code: "custom", path: ["school"], message: "Pick your school" });
      if (v.grade == null) ctx.addIssue({ code: "custom", path: ["grade"], message: "Pick your grade" });
    } else {
      if (!v.birthDate) ctx.addIssue({ code: "custom", path: ["birthDate"], message: "Enter your date of birth" });
      if (!v.city || v.city.length < 2) ctx.addIssue({ code: "custom", path: ["city"], message: "Enter your city" });
      if (!v.region) ctx.addIssue({ code: "custom", path: ["region"], message: "Pick your state" });
    }
    for (const key of v.subjectKeys) {
      if (isCustomKey(key) && (customName(key).trim().length < 2 || customName(key).length > 60)) {
        ctx.addIssue({ code: "custom", path: ["subjectKeys"], message: "Custom course names need 2–60 characters" });
      }
    }
    if (v.role === "tutor" && !v.profile) ctx.addIssue({ code: "custom", path: ["profile"], message: "Create your tutor profile" });
    if (v.path === "independent") {
      if (!v.meet) ctx.addIssue({ code: "custom", path: ["meet"], message: "Pick how you want to meet" });
      if (v.role === "tutor" && v.meet !== "online" && v.libraryIds.length === 0) {
        ctx.addIssue({ code: "custom", path: ["libraryIds"], message: "Pick at least one library where you'll meet" });
      }
      if (v.role === "tutor") {
        if (!v.volunteerOn && !v.paidOn) ctx.addIssue({ code: "custom", path: ["volunteerOn"], message: "Turn on volunteer or paid tutoring." });
        if (v.paidOn && !v.payDirectOn && !v.payStripeOn) ctx.addIssue({ code: "custom", path: ["payDirectOn"], message: "Pick at least one way to get paid." });
        if (v.paidOn && v.rateCents == null) ctx.addIssue({ code: "custom", path: ["rateCents"], message: "Set your hourly rate" });
      }
    }
    if (v.role === "tutor" && v.path === "school") {
      const missing = v.subjectKeys.filter((k) => !v.endorsements[k]);
      if (missing.length) {
        ctx.addIssue({ code: "custom", path: ["endorsements"], message: "Add a teacher's email for every subject you want to teach" });
      }
      const emails = Object.values(v.endorsements).map((e) => e.teacherEmail);
      if (v.parentEmail && emails.includes(v.parentEmail)) {
        ctx.addIssue({ code: "custom", path: ["parentEmail"], message: "Your parent and your teacher need different email addresses" });
      }
    }
  });

export type OnboardingInput = z.input<typeof onboardingSchema>;

export const staffOnboardingSchema = z.object({
  schoolId: z.string().min(1, "Pick your school"),
  displayName: z.string().trim().min(2, "Enter the name students know you by").max(60),
});

export type StaffOnboardingInput = z.input<typeof staffOnboardingSchema>;

/** First human-readable message from a ZodError. */
export function firstIssue(err: z.ZodError): string {
  return err.issues[0]?.message ?? "Please check the form";
}
