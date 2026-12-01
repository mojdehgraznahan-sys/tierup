import "server-only";
import type { Role } from "@prisma/client";
import { z } from "zod";
import { db } from "@/server/db";
import { demoSchoolsEnabled } from "@/server/demo";
import { UserError } from "@/server/errors";
import { sendEmailSafely } from "@/server/email/send";
import { parentConsentEmail } from "@/server/email/templates";
import { independentPathEnabled } from "@/server/policies/rules";
import { US_STATES, independentAgeProblem, isMinor } from "@/server/policies/independent";
import { newToken } from "@/server/services/onboarding";
import { assertIndependentSignIn } from "@/server/services/sign-in";
import { displayName } from "@/lib/names";
import { windowsFromBlocks } from "@/lib/windows";

// Settings › Your paths: a student adds the other path later. One account can hold both, per role.

const appUrl = () => process.env.APP_URL ?? "http://localhost:3000";
const email = z.string().trim().toLowerCase().email("Enter a valid email address");

export const addPathSchema = z.discriminatedUnion("path", [
  z.object({
    path: z.literal("independent"),
    // Only asked for when the account doesn't have them yet.
    birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter your date of birth").optional(),
    city: z.string().trim().min(2, "Enter your city").max(60).optional(),
    region: z.enum(US_STATES).optional(),
    timeZone: z.string().max(64).optional(),
    parentEmail: z.union([email, z.literal("")]).optional(),
  }),
  z.object({
    path: z.literal("school"),
    schoolId: z.string().min(1, "Pick your school"),
    grade: z.number().int().min(9).max(12).optional(),
  }),
]);
export type AddPathInput = z.input<typeof addPathSchema>;

/** The student roles a user holds (learner and/or tutor). */
const studentRoles = (roles: Role[]) => roles.filter((r): r is "learner" | "tutor" => r === "learner" || r === "tutor");

export async function addPath(userId: string, raw: AddPathInput, now = new Date()) {
  const input = addPathSchema.parse(raw);
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    include: { paths: true, consent: true, tutorSubjects: { where: { status: { not: "revoked" } } }, _count: { select: { windows: true } } },
  });
  const roles = studentRoles(user.roles);
  if (!roles.length) throw new UserError("Only students can add a path.");
  const missing = roles.filter((role) => !user.paths.some((p) => p.role === role && p.path === input.path));
  if (!missing.length) throw new UserError("You already have this path.");

  if (input.path === "independent") {
    if (!independentPathEnabled()) throw new UserError("Independent tutoring isn't open yet.");
    // Sign-in by path (PLAN.md §5b): the independent path needs a linked Gmail Google login.
    await assertIndependentSignIn(userId);
    const birthDate = user.birthDate ?? (input.birthDate ? new Date(`${input.birthDate}T00:00:00Z`) : null);
    if (!birthDate || Number.isNaN(birthDate.getTime())) throw new UserError("Enter your date of birth.");
    for (const role of missing) {
      const problem = independentAgeProblem(role, birthDate, now);
      if (problem) throw new UserError(problem);
    }
    const city = user.city ?? input.city;
    const region = user.region ?? input.region;
    if (!city || !region) throw new UserError("Enter your city and state.");

    // Under 18 on the independent path always needs an approved (or freshly requested) parent consent.
    const needsConsent = isMinor(birthDate, now) && user.consent?.status !== "approved";
    const parentEmail = input.parentEmail || user.consent?.parentEmail || "";
    if (needsConsent && !parentEmail) throw new UserError("Enter your parent's email.");
    if (needsConsent && parentEmail === user.email.toLowerCase()) throw new UserError("Enter your parent's email, not your own.");
    const token = newToken();

    await db.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { birthDate, city, region, timeZone: user.timeZone ?? (input.timeZone || null) },
      });
      await tx.pathProfile.createMany({ data: missing.map((role) => ({ userId, role, path: "independent" as const })), skipDuplicates: true });
      if (user._count.windows === 0) {
        await tx.availabilityWindow.createMany({ data: windowsFromBlocks(user.availabilityBlocks).map((w) => ({ userId, ...w })) });
      }
      if (missing.includes("tutor")) {
        await tx.independentTutorProfile.upsert({ where: { tutorId: userId }, create: { tutorId: userId }, update: {} });
        // Start from the subjects they already teach; no teacher approval on this path.
        await tx.independentTutorSubject.createMany({
          data: user.tutorSubjects.map((t) => ({ tutorId: userId, subjectId: t.subjectId })),
          skipDuplicates: true,
        });
        await tx.tutorStatus.upsert({ where: { tutorId: userId }, create: { tutorId: userId }, update: {} });
      }
      if (needsConsent) {
        await tx.parentConsent.upsert({
          where: { studentId: userId },
          create: { studentId: userId, parentEmail, token },
          update: { parentEmail, token, status: "pending", decidedAt: null, lastSentAt: now },
        });
      }
    });
    if (needsConsent) {
      await sendEmailSafely(
        parentConsentEmail({
          to: parentEmail,
          studentName: displayName(user.name),
          schoolName: null,
          role: roles.includes("tutor") ? "tutor" : "learner",
          url: `${appUrl()}/consent/${token}`,
          path: "independent",
        }),
      );
    }
    return { toast: needsConsent ? "Independent path added. Consent link sent to your parent" : "Independent path added" };
  }

  const school = await db.school.findUnique({ where: { id: input.schoolId } });
  if (!school || (school.isDemo && !demoSchoolsEnabled())) throw new UserError("Pick your school from the list.");
  if (user.schoolId && user.schoolId !== school.id) throw new UserError("Your account is already linked to another school.");
  const grade = user.grade ?? input.grade;
  if (grade == null) throw new UserError("Pick your grade.");

  await db.$transaction([
    db.user.update({ where: { id: userId }, data: { schoolId: school.id, grade } }),
    db.pathProfile.createMany({ data: missing.map((role) => ({ userId, role, path: "school" as const })), skipDuplicates: true }),
  ]);
  return {
    toast: missing.includes("tutor") ? "School path added. Add a subject below to ask a teacher for approval" : "School path added",
  };
}
