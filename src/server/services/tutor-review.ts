import "server-only";
import { db } from "@/server/db";
import { sendEmailSafely } from "@/server/email/send";
import { newTutorReviewEmail } from "@/server/email/templates";
import { displayName } from "@/lib/names";

// Decided 2026-12-02: no Stripe Identity. TierUp's Trust & Safety team approves each new independent tutor by hand
// (/safety?tab=ids, "New tutors"). This tells the team when someone is waiting.

const appUrl = () => process.env.APP_URL ?? "http://localhost:3000";

/** Emails the Trust & Safety team that an independent tutor is waiting for approval. */
export async function notifySafetyOfNewTutor(tutorId: string) {
  const tutor = await db.user.findUnique({
    where: { id: tutorId },
    select: { name: true, tutorProfiles: { where: { path: "independent" }, select: { displayName: true, locationText: true } } },
  });
  if (!tutor) return;
  const profile = tutor.tutorProfiles[0];
  const team = await db.user.findMany({ where: { roles: { has: "trust_safety" } }, select: { email: true } });
  for (const m of team) {
    await sendEmailSafely(
      newTutorReviewEmail({
        to: m.email,
        name: profile?.displayName ?? displayName(tutor.name),
        area: profile?.locationText ?? null,
        url: `${appUrl()}/safety?tab=ids`,
      }),
    );
  }
}

/** A tutor who wasn't approved updated their independent profile: back in the queue, and the team hears about it. */
export async function reviewAgainAfterEdit(tutorId: string) {
  const { count } = await db.independentTutorProfile.updateMany({
    where: { tutorId, idVerificationStatus: "failed" },
    data: { idVerificationStatus: "pending" },
  });
  if (count) await notifySafetyOfNewTutor(tutorId);
  return count > 0;
}
