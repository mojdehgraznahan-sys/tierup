import type { Format, Prisma } from "@prisma/client";
import { crossSchoolEnabled, parentConsentEnabled, schoolOnlineEnabled } from "./rules";
import { adultCutoff } from "./independent";

/**
 * BACKEND.md › Discoverability: a tutor shows for a subject only if that TutorSubject is approved,
 * the tutor isn't paused, and (when parent consent is on) their parent consent is approved.
 */
export function discoverableTutorSubject(subjectId?: string): Prisma.TutorSubjectWhereInput {
  return {
    status: "approved",
    ...(subjectId ? { subjectId } : {}),
    tutor: discoverableTutor(),
  };
}

/** SPEC §8 rules 2 and 4: a tutor is listed only with a complete profile for that path that no report has hidden. */
export function listedProfile(path: "school" | "independent"): Prisma.UserWhereInput {
  return { tutorProfiles: { some: { path, completeness: 100, hiddenAt: null } } };
}

export function discoverableTutor(): Prisma.UserWhereInput {
  return {
    ...listedProfile("school"),
    onboardedAt: { not: null },
    roles: { has: "tutor" },
    ...(parentConsentEnabled() ? { consent: { is: { status: "approved" as const } } } : {}),
    OR: [{ tutorStatus: { is: null } }, { tutorStatus: { is: { paused: false } } }],
  };
}

/**
 * Formats a learner can actually use with a tutor (BACKEND.md › Cross-school):
 * different schools (or no school) → online only, or nothing while cross-school is off.
 * Discovery, requests and booking all go through this, so it's the one switch.
 */
export function effectiveFormats(tutor: { schoolId: string | null; formats: Format[] }, learnerSchoolId: string | null): Format[] {
  const sameSchool = !!learnerSchoolId && tutor.schoolId === learnerSchoolId;
  if (!sameSchool && !crossSchoolEnabled()) return [];
  // With SCHOOL_ONLINE off, school sessions are in person at school only (v2 spec), whatever the tutor picked before.
  const formats: Format[] = schoolOnlineEnabled() ? tutor.formats : sameSchool ? ["in_person"] : [];
  return formats.filter((f) => f === "online" || sameSchool);
}

export function formatLabel(formats: Format[]): string {
  if (formats.includes("in_person") && formats.includes("online")) return "In person + online";
  if (formats.includes("online")) return "Online only";
  if (formats.includes("in_person")) return "In person only";
  return "Unavailable";
}

/**
 * The same rule as isIndependentListed(), as a query: Browse, Match, booking and request fan-out on
 * the independent path all use this.
 */
export function independentListedWhere(now = new Date()): Prisma.UserWhereInput {
  return {
    ...listedProfile("independent"),
    onboardedAt: { not: null },
    roles: { has: "tutor" },
    paths: { some: { role: "tutor", path: "independent" } },
    // Offerings and Stripe never affect listing (FEATURE_SPEC §5); bookableOptions() decides what can be booked.
    independentTutor: { is: { idVerificationStatus: "verified" } },
    AND: [
      { OR: [{ birthDate: { lte: adultCutoff(now) } }, { consent: { is: { status: "approved" } } }] },
      // Pauses are per path: only a Trust & Safety pause hides a tutor here.
      { OR: [{ tutorStatus: { is: null } }, { tutorStatus: { is: { pausedIndependent: false } } }] },
    ],
  };
}
