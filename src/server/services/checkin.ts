import "server-only";
import { db } from "@/server/db";
import { UserError } from "@/server/errors";
import { sendEmailSafely } from "@/server/email/send";
import { checkInNudgeEmail } from "@/server/email/templates";
import { checkInField, checkInProblem, checkInWindow, missingSide } from "@/server/policies/checkin";
import { displayName } from "@/lib/names";
import { DEFAULT_TZ } from "@/lib/windows";

const appUrl = () => process.env.APP_URL ?? "http://localhost:3000";
const HOUR = 3600000;

/**
 * "I'm here: check in" (SPEC §5). Only a participant of a confirmed in-person session, from 15 minutes
 * before the start until it ends. Checking in twice keeps the first time.
 */
export async function checkIn(userId: string, sessionId: string, now = new Date()) {
  const s = await db.tutoringSession.findUnique({ where: { id: sessionId } });
  if (!s || (s.learnerId !== userId && s.tutorId !== userId)) throw new UserError("Only the two people in this session can check in.");
  const problem = checkInProblem(s, userId, now);
  if (problem) throw new UserError(problem);

  const field = checkInField(s, userId);
  const { count } = await db.tutoringSession.updateMany({ where: { id: s.id, [field]: null }, data: { [field]: now } });
  const after = await db.tutoringSession.findUniqueOrThrow({ where: { id: s.id }, select: { learnerCheckInAt: true, tutorCheckInAt: true } });
  return { checkedInAt: after[field]!, already: count === 0 };
}

/**
 * Job (every few minutes): 15 minutes after the start of an in-person session, if only one side has
 * checked in, flag a possible no-show and nudge the side that hasn't. Each session is flagged once.
 * Sessions more than a day old are left alone, so a long outage doesn't email about old sessions.
 */
export async function checkInWatchdog(now = new Date()) {
  const due = await db.tutoringSession.findMany({
    where: {
      format: "in_person",
      status: "confirmed",
      noShowFlaggedAt: null,
      startsAt: { gt: new Date(now.getTime() - 24 * HOUR), lte: now },
      OR: [{ learnerCheckInAt: { not: null } }, { tutorCheckInAt: { not: null } }],
    },
    include: { subject: true, learner: true, tutor: true },
  });
  let flagged = 0;
  for (const s of due) {
    const missing = missingSide(s, now);
    if (!missing) continue;
    const { count } = await db.tutoringSession.updateMany({ where: { id: s.id, noShowFlaggedAt: null }, data: { noShowFlaggedAt: now } });
    if (count === 0) continue;
    flagged++;
    // Nudging only helps while the session is still on.
    if (now.getTime() >= s.startsAt.getTime() + s.durationMin * 60000) continue;
    const absent = missing === "learner" ? s.learner : s.tutor;
    const present = missing === "learner" ? s.tutor : s.learner;
    await sendEmailSafely(
      checkInNudgeEmail({
        to: absent.email,
        otherName: displayName(present.name),
        subject: s.subject.name,
        where: s.location ?? "the meeting spot",
        url: `${appUrl()}/sessions/${s.threadId}`,
      }),
    );
  }
  return { flagged };
}

export type CheckInState = {
  /** ISO times; the page enables the button between them. */
  opensAt: string;
  closesAt: string;
  learner: string | null;
  tutor: string | null;
  /** The viewer's side, or null for someone who only watches (staff, a parent). */
  me: "learner" | "tutor" | null;
  flagged: boolean;
};

/** What a page shows about check-in for an in-person session (null for online ones). */
export function checkInState(
  s: { format: string; learnerId: string; tutorId: string; startsAt: Date; durationMin: number; learnerCheckInAt: Date | null; tutorCheckInAt: Date | null; noShowFlaggedAt: Date | null },
  viewerId: string | null,
  timeZone: string | null,
): CheckInState | null {
  if (s.format !== "in_person") return null;
  const w = checkInWindow(s.startsAt, s.durationMin);
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: timeZone ?? DEFAULT_TZ, hour: "numeric", minute: "2-digit" });
  return {
    opensAt: w.opensAt.toISOString(),
    closesAt: w.closesAt.toISOString(),
    learner: s.learnerCheckInAt ? fmt.format(s.learnerCheckInAt) : null,
    tutor: s.tutorCheckInAt ? fmt.format(s.tutorCheckInAt) : null,
    me: viewerId === s.learnerId ? "learner" : viewerId === s.tutorId ? "tutor" : null,
    flagged: !!s.noShowFlaggedAt,
  };
}
