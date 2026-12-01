import "server-only";
import type { Path } from "@prisma/client";
import { db } from "@/server/db";
import { UserError } from "@/server/errors";
import { detectContactInfo } from "@/lib/moderation";
import { consume } from "@/server/rate-limit";
import { profileCompleteness } from "@/lib/tutor-profile";
import { tutorProfileSchema, type TutorProfileInput } from "@/lib/validation/tutor-profile";

// Tutor profiles (SPEC §3): one per tutor per path. No photo or video (no uploads, by decision).

const FIELD_LABEL = { displayName: "name", headline: "headline", bio: "About", locationText: "city or area" } as const;

/** Refused profile text: which field, and what the contact-details filter found there. */
export class ProfileContactError extends UserError {
  constructor(
    readonly field: keyof typeof FIELD_LABEL,
    readonly found: string,
    readonly text: string,
  ) {
    super(`Take the ${found} out of your ${FIELD_LABEL[field]}. Learners contact you through TierUp.`);
  }
}

/** The 3rd refused save within this window files an automatic report (decided 2026-12-01). */
export const PROFILE_REFUSALS_BEFORE_REPORT = 2;
const REFUSAL_WINDOW_MS = 24 * 3600000;

/**
 * Validates a profile and refuses contact details in its text (phone numbers, emails, social handles,
 * "text me", payment outside TierUp). Profiles are public, so they're refused rather than cleaned up.
 */
export function checkTutorProfile(raw: TutorProfileInput, path: Path) {
  const input = tutorProfileSchema.parse(raw);
  if (path === "independent" && (input.locationText ?? "").length < 2) throw new UserError("Enter your city or area.");
  for (const field of ["displayName", "headline", "bio", "locationText"] as const) {
    const found = detectContactInfo(input[field] ?? "");
    if (found.length) throw new ProfileContactError(field, found[0]!, input[field] ?? "");
  }
  return { ...input, locationText: path === "independent" ? input.locationText! : null };
}

type Tx = Pick<typeof db, "tutorProfile">;

/** Creates or updates the profile for one path, and recomputes how complete it is. */
export async function saveTutorProfile(userId: string, path: Path, raw: TutorProfileInput, tx: Tx = db) {
  const p = await checkTutorProfileFor(userId, raw, path);
  const data = { ...p, completeness: profileCompleteness(p, path) };
  return tx.tutorProfile.upsert({
    where: { userId_path: { userId, path } },
    create: { userId, path, ...data },
    update: data,
  });
}

/** checkTutorProfile for a real tutor: a refusal for contact details is counted (and may file a report). */
export async function checkTutorProfileFor(userId: string, raw: TutorProfileInput, path: Path) {
  try {
    return checkTutorProfile(raw, path);
  } catch (err) {
    if (err instanceof ProfileContactError) await recordRefusal(userId, path, err);
    throw err;
  }
}

/**
 * Counts refused saves. Past PROFILE_REFUSALS_BEFORE_REPORT in 24 hours, files one automatic report (at most
 * one a day per tutor) to that path's team: school staff, or Trust & Safety on the independent path. It runs
 * outside any onboarding transaction, so the count survives the rollback.
 */
async function recordRefusal(userId: string, path: Path, err: ProfileContactError, now = new Date()) {
  const { ok } = await consume(`profile-contact:${userId}`, PROFILE_REFUSALS_BEFORE_REPORT, REFUSAL_WINDOW_MS, now);
  if (ok) return;
  const recent = await db.report.count({
    where: { againstUserId: userId, automatic: true, reason: { startsWith: "Repeated contact details" }, createdAt: { gt: new Date(now.getTime() - REFUSAL_WINDOW_MS) } },
  });
  if (recent) return;
  await db.report.create({
    data: {
      automatic: true,
      againstUserId: userId,
      path,
      reason: `Repeated contact details in their tutor profile (refused ${PROFILE_REFUSALS_BEFORE_REPORT + 1}+ times in 24 hours). Last try, ${FIELD_LABEL[err.field]}, a ${err.found}: "${err.text.slice(0, 200)}"`,
    },
  });
}

/** The profile builder's starting values: the saved profile, or a copy of the other path's (Q3), or blanks. */
export async function profileForEditing(userId: string, path: Path) {
  const [mine, other, user] = await Promise.all([
    db.tutorProfile.findUnique({ where: { userId_path: { userId, path } } }),
    db.tutorProfile.findUnique({ where: { userId_path: { userId, path: path === "school" ? "independent" : "school" } } }),
    db.user.findUniqueOrThrow({ where: { id: userId }, include: { school: true } }),
  ]);
  const from = mine ?? other;
  return {
    exists: !!mine,
    displayName: from?.displayName ?? "",
    headline: from?.headline ?? "",
    bio: from?.bio ?? user.bio ?? "",
    teachingStyles: from?.teachingStyles ?? [],
    locationText: mine?.locationText ?? (user.city && user.region ? `${user.city}, ${user.region}` : ""),
    // The school path shows grade · school, read-only.
    schoolLine: [user.grade ? `${user.grade}th grade` : null, user.school?.name].filter(Boolean).join(" · "),
  };
}
