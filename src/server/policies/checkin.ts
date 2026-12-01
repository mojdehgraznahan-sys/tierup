import type { Format, SessionStatus } from "@prisma/client";

// In-person check-in (SPEC §5): "I'm here: check in" at a school space or a library. Pure rules, so the
// page, the server action and the watchdog job all agree. Check-in is a tap; there's no location check.

const MIN = 60000;
/** Check-in opens this many minutes before the start. */
export const CHECKIN_OPENS_MIN = 15;
/** Only one side checked in this long after the start: nudge the other side and flag a possible no-show. */
export const NO_SHOW_AFTER_MIN = 15;

export type CheckInSession = {
  learnerId: string;
  tutorId: string;
  format: Format;
  status: SessionStatus;
  startsAt: Date;
  durationMin: number;
};

/** From 15 minutes before the start until the session ends. */
export function checkInWindow(startsAt: Date, durationMin: number, now = new Date()) {
  const opensAt = new Date(startsAt.getTime() - CHECKIN_OPENS_MIN * MIN);
  const closesAt = new Date(startsAt.getTime() + durationMin * MIN);
  return { opensAt, closesAt, open: now >= opensAt && now < closesAt, ended: now >= closesAt };
}

/** Why this person can't check in now, or null if they can. */
export function checkInProblem(s: CheckInSession, userId: string, now = new Date()): string | null {
  if (userId !== s.learnerId && userId !== s.tutorId) return "Only the two people in this session can check in.";
  if (s.format !== "in_person") return "Check-in is for in-person sessions. Online sessions use the Meet link.";
  if (s.status !== "confirmed") return "This session isn't on any more.";
  const w = checkInWindow(s.startsAt, s.durationMin, now);
  if (w.ended) return "This session has ended.";
  if (!w.open) return `Check-in opens ${CHECKIN_OPENS_MIN} minutes before the start.`;
  return null;
}

/** The field this person's check-in is stored in. */
export function checkInField(s: { learnerId: string }, userId: string) {
  return userId === s.learnerId ? ("learnerCheckInAt" as const) : ("tutorCheckInAt" as const);
}

/**
 * The watchdog's test: 15 minutes after the start, exactly one side has checked in. Returns the side
 * that's missing, or null. Neither side checking in isn't flagged here (both may simply have cancelled
 * in person; the confirm-it-happened step catches it).
 */
export function missingSide(
  s: { startsAt: Date; learnerCheckInAt: Date | null; tutorCheckInAt: Date | null },
  now = new Date(),
): "learner" | "tutor" | null {
  if (now.getTime() < s.startsAt.getTime() + NO_SHOW_AFTER_MIN * MIN) return null;
  if (s.learnerCheckInAt && !s.tutorCheckInAt) return "tutor";
  if (s.tutorCheckInAt && !s.learnerCheckInAt) return "learner";
  return null;
}
