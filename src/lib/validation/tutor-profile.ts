import { z } from "zod";
import { BIO_MAX, BIO_MIN, HEADLINE_MAX } from "@/lib/tutor-profile";

// The tutor profile form (SPEC §3), shared by the builder (client checks) and the server.
// The server also rejects contact details in the text (src/server/services/tutor-profile.ts).

export const teachingStyleSchema = z.enum(["step_by_step", "uses_homework", "practice_problems", "practice_quizzes", "visual", "test_prep", "patient_beginners"]);

export const tutorProfileSchema = z.object({
  displayName: z.string().trim().min(2, "Enter the name learners see").max(40, "Keep your name under 40 characters"),
  headline: z.string().trim().min(1, "Add a headline").max(HEADLINE_MAX, `Keep your headline to ${HEADLINE_MAX} characters`),
  bio: z
    .string()
    .trim()
    .min(BIO_MIN, `Write at least ${BIO_MIN} characters about yourself`)
    .max(BIO_MAX, `Keep it to ${BIO_MAX} characters`),
  teachingStyles: z.array(teachingStyleSchema).min(1, "Pick at least one way you teach").max(7),
  /** Independent path: city or area ("Vienna, VA"). Ignored on the school path, which shows grade · school. */
  locationText: z.string().trim().max(60, "Keep it under 60 characters").optional(),
});

export type TutorProfileInput = z.input<typeof tutorProfileSchema>;
