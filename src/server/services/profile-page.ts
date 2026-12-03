import "server-only";
import { stripeConnectEnabled } from "@/server/policies/rules";
import type { Path } from "@prisma/client";
import { db } from "@/server/db";
import { rateFor } from "@/server/policies/independent";
import { ratings } from "@/server/services/discovery";
import { displayName, gradeLabel } from "@/lib/names";
import { teachingStyleLabel } from "@/lib/tutor-profile";

// The public tutor profile page (SPEC §3): what every viewer sees. Who may open it, and booking, are decided by
// the page: learners through the discovery rules, the tutor themself ("View my profile"), and school staff (the
// approval queue).

export type WhereWeMeet =
  | { kind: "school"; schoolName: string | null; spaces: string[] }
  | { kind: "independent"; online: boolean; libraries: { id: string; name: string; city: string }[] };

export type ProfilePageData = NonNullable<Awaited<ReturnType<typeof profilePageData>>>;

/** The page's content for one tutor on one path, or null when they have no profile or path there. */
export async function profilePageData(tutorId: string, path: Path) {
  const tutor = await db.user.findFirst({
    where: { id: tutorId, roles: { has: "tutor" }, paths: { some: { role: "tutor", path } } },
    include: {
      school: true,
      tutorProfiles: { where: { path } },
      tutorSubjects: { where: { status: "approved" }, include: { subject: true, endorser: { select: { name: true } } }, orderBy: { subject: { name: "asc" } } },
      independentTutor: true,
      independentSubjects: { include: { subject: true }, orderBy: { subject: { name: "asc" } } },
      places: { include: { place: true }, orderBy: { place: { name: "asc" } } },
    },
  });
  const profile = tutor?.tutorProfiles[0];
  if (!tutor || !profile) return null;
  const school = path === "school";

  const [rated, sessionCount, reviews] = await Promise.all([
    ratings([tutor.id], path),
    db.tutoringSession.count({ where: { tutorId, path, status: "completed" } }),
    db.review.findMany({
      where: { session: { tutorId, path }, happened: "yes", comment: { not: null } },
      include: { learner: { select: { grade: true } }, session: { include: { subject: true } } },
      orderBy: { createdAt: "desc" },
      take: 5,
    }),
  ]);
  const base = tutor.independentTutor?.baseRateCents ?? null;
  const it = tutor.independentTutor;
  // Independent: free (volunteer) and/or paid, per the tutor's offerings (the learner's page shows what's bookable).
  const volunteer = !school && !!it?.volunteerOn;
  const paid = !school && !!it?.paidOn;
  const subjects = school
    ? tutor.tutorSubjects.map((s) => ({ id: s.subjectId, name: s.subject.name, rateCents: null as number | null }))
    : tutor.independentSubjects.map((s) => ({ id: s.subjectId, name: s.subject.name, rateCents: paid ? rateFor(base, s.rateCents) : null }));
  const formats = tutor.independentTutor?.formats ?? ["online"];
  const where: WhereWeMeet = school
    ? { kind: "school", schoolName: tutor.school?.name ?? null, spaces: tutor.schoolSpaces.length ? tutor.schoolSpaces : (tutor.school?.approvedSpaces ?? []) }
    : {
        kind: "independent",
        online: formats.includes("online"),
        libraries: formats.includes("in_person") ? tutor.places.filter((p) => p.place.active).map((p) => ({ id: p.place.id, name: p.place.name, city: p.place.city })) : [],
      };
  const rates = subjects.map((s) => s.rateCents).filter((c): c is number => c !== null);

  return {
    id: tutor.id,
    path,
    name: profile.displayName || displayName(tutor.name),
    meta: school
      ? [tutor.grade ? `${gradeLabel(tutor.grade)} grade` : null, tutor.school?.name].filter(Boolean).join(" · ")
      : [tutor.grade ? gradeLabel(tutor.grade) : "College", profile.locationText].filter(Boolean).join(" · "),
    headline: profile.headline ?? "",
    bio: profile.bio ?? "",
    styles: profile.teachingStyles.map(teachingStyleLabel),
    listedComplete: profile.completeness === 100 && !profile.hiddenAt,
    hidden: !!profile.hiddenAt,
    sessionCount,
    rating: rated.get(tutor.id) ?? null,
    endorsers: [...new Set(tutor.tutorSubjects.map((s) => s.endorser?.name).filter((n): n is string => !!n))],
    idVerified: tutor.independentTutor?.idVerificationStatus === "verified",
    /** Independent: offers free (volunteer) sessions ("ID-verified · Volunteer"). */
    volunteer,
    /** Independent: offers paid sessions (the rates, and "Paid sessions: how you can pay"). */
    paid,
    /** Paid sessions can be paid directly and/or through TierUp (the profile's "how you can pay" list). */
    payWays: { direct: paid && !!it?.payDirectOn, stripe: paid && !!it?.payStripeOn && stripeConnectEnabled() },
    subjects,
    fromCents: rates.length ? Math.min(...rates) : null,
    where,
    schoolId: tutor.schoolId,
    reviews: reviews.map((r) => ({
      id: r.id,
      text: r.comment!,
      by: [
        r.learner.grade ? `${gradeLabel(r.learner.grade)} grader` : null,
        r.session.subject.name,
        r.createdAt.toLocaleString("en-US", { month: "short", timeZone: "America/New_York" }),
      ]
        .filter(Boolean)
        .join(" · "),
    })),
  };
}
