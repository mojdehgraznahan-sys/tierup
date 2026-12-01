import "server-only";
import type { Path } from "@prisma/client";
import { db } from "@/server/db";
import { UserError } from "@/server/errors";
import { detectContactInfo } from "@/lib/moderation";
import { profileCompleteness } from "@/lib/tutor-profile";
import { tutorProfileSchema, type TutorProfileInput } from "@/lib/validation/tutor-profile";

// Tutor profiles (SPEC §3): one per tutor per path. No photo or video (no uploads, by decision).

const FIELD_LABEL = { displayName: "name", headline: "headline", bio: "About", locationText: "city or area" } as const;

/**
 * Validates a profile and refuses contact details in its text (phone numbers, emails, social handles,
 * "text me", payment outside TierUp). Profiles are public, so they're refused rather than cleaned up.
 */
export function checkTutorProfile(raw: TutorProfileInput, path: Path) {
  const input = tutorProfileSchema.parse(raw);
  if (path === "independent" && (input.locationText ?? "").length < 2) throw new UserError("Enter your city or area.");
  for (const field of ["displayName", "headline", "bio", "locationText"] as const) {
    const found = detectContactInfo(input[field] ?? "");
    if (found.length) {
      throw new UserError(`Take the ${found[0]} out of your ${FIELD_LABEL[field]}. Learners contact you through TierUp.`);
    }
  }
  return { ...input, locationText: path === "independent" ? input.locationText! : null };
}

type Tx = Pick<typeof db, "tutorProfile">;

/** Creates or updates the profile for one path, and recomputes how complete it is. */
export async function saveTutorProfile(userId: string, path: Path, raw: TutorProfileInput, tx: Tx = db) {
  const p = checkTutorProfile(raw, path);
  const data = { ...p, completeness: profileCompleteness(p, path) };
  return tx.tutorProfile.upsert({
    where: { userId_path: { userId, path } },
    create: { userId, path, ...data },
    update: data,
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
