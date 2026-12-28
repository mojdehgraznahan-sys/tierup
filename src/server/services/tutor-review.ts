import "server-only";
import { db } from "@/server/db";
import { sendEmailSafely } from "@/server/email/send";
import { newTutorReviewEmail, tutorApprovalDigestEmail } from "@/server/email/templates";
import { adminEmails } from "@/server/policies/admin";
import { isMinor } from "@/server/policies/independent";
import { consume } from "@/server/rate-limit";
import { displayName } from "@/lib/names";

// Decided 2026-12-02: no Stripe Identity. TierUp's Trust & Safety team approves each new independent tutor by hand
// (/safety?tab=ids, "New tutors"). This tells the team, and TierUp's admins, when someone is waiting: right away, and
// with a daily reminder while anyone still is.

const appUrl = () => process.env.APP_URL ?? "http://localhost:3000";

/**
 * Who hears about tutors waiting for approval: the Trust & Safety team, who approve them at /safety?tab=ids, and
 * TierUp's admins (ADMIN_EMAILS), whose link is the admin page's Trust & Safety tab. Each address once.
 */
async function approvalRecipients() {
  const team = await db.user.findMany({ where: { roles: { has: "trust_safety" } }, select: { email: true } });
  const out = new Map<string, string>();
  for (const m of team) out.set(m.email.toLowerCase(), `${appUrl()}/safety?tab=ids`);
  for (const e of adminEmails()) if (!out.has(e)) out.set(e, `${appUrl()}/admin?tab=safety`);
  return { recipients: [...out].map(([to, url]) => ({ to, url })), noTeam: team.length === 0 };
}

/** Emails the Trust & Safety team and the admins that an independent tutor is waiting for approval. */
export async function notifySafetyOfNewTutor(tutorId: string) {
  const tutor = await db.user.findUnique({
    where: { id: tutorId },
    select: { name: true, tutorProfiles: { where: { path: "independent" }, select: { displayName: true, locationText: true } } },
  });
  if (!tutor) return;
  const profile = tutor.tutorProfiles[0];
  const { recipients, noTeam } = await approvalRecipients();
  for (const r of recipients) {
    await sendEmailSafely(newTutorReviewEmail({ to: r.to, name: profile?.displayName ?? displayName(tutor.name), area: profile?.locationText ?? null, url: r.url, noTeam }));
  }
}

/** Independent tutors waiting for TierUp's approval, longest-waiting first. */
export async function waitingTutors(now = new Date()) {
  const tutors = await db.user.findMany({
    where: {
      onboardedAt: { not: null },
      paths: { some: { role: "tutor", path: "independent" } },
      independentTutor: { is: { idVerificationStatus: "pending" } },
    },
    select: {
      id: true,
      name: true,
      birthDate: true,
      consent: { select: { status: true } },
      independentTutor: { select: { createdAt: true } },
      tutorProfiles: { where: { path: "independent" }, select: { displayName: true, locationText: true } },
    },
  });
  return tutors
    .map((t) => {
      const since = t.independentTutor!.createdAt;
      return {
        id: t.id,
        name: t.tutorProfiles[0]?.displayName ?? displayName(t.name),
        area: t.tutorProfiles[0]?.locationText ?? null,
        since,
        waiting: waitingText(since, now),
        /** Under 18 without a parent's consent yet: they also wait for that before learners can find them. */
        needsConsent: isMinor(t.birthDate, now) && t.consent?.status !== "approved",
      };
    })
    .sort((a, b) => a.since.getTime() - b.since.getTime());
}

const waitingText = (since: Date, now: Date) => {
  const h = Math.max(0, Math.floor((now.getTime() - since.getTime()) / 3600000));
  return h < 1 ? "under an hour" : h < 24 ? `${h} hour${h === 1 ? "" : "s"}` : `${Math.floor(h / 24)} day${h < 48 ? "" : "s"}`;
};

/**
 * Job (daily): while any tutor is waiting for approval, the Trust & Safety team and the admins get one reminder
 * listing them. At most one a day, even if the job runs twice.
 */
export async function tutorApprovalDigest(now = new Date()) {
  const waiting = await waitingTutors(now);
  if (waiting.length === 0) return { sent: 0, waiting: 0 };
  const { ok } = await consume("tutor-approval-digest", 1, 20 * 3600000, now);
  if (!ok) return { sent: 0, waiting: waiting.length };
  const { recipients, noTeam } = await approvalRecipients();
  for (const r of recipients) {
    await sendEmailSafely(tutorApprovalDigestEmail({ to: r.to, url: r.url, noTeam, tutors: waiting.map((w) => ({ name: w.name, area: w.area, waiting: w.waiting, needsConsent: w.needsConsent })) }));
  }
  return { sent: recipients.length, waiting: waiting.length };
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
