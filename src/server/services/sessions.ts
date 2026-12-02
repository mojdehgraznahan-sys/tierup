import "server-only";
import type { Path } from "@prisma/client";
import { db } from "@/server/db";
import { DEFAULT_TZ } from "@/lib/windows";
import { displayName } from "@/lib/names";
import { checkInState } from "@/server/services/checkin";
import { minuteLabel, minuteOfDay, shortDay, slotInstant, weekStart } from "@/lib/time";

/** "Tue Oct 20 · 3:30 pm" (uses the school's slot label, e.g. "Lunch", when the time matches one). */
export function sessionWhen(startsAt: Date, slotLabels: Map<number, string>): string {
  const minute = minuteOfDay(startsAt);
  return `${shortDay(startsAt)} · ${slotLabels.get(minute) ?? minuteLabel(minute)}`;
}

/**
 * "When" for a session list. School sessions use the school's bell-time labels ("Lunch");
 * independent ones use the viewer's own time zone.
 */
function whenFor(s: { path: Path; startsAt: Date }, slots: { startMinute: number; label: string }[] | undefined, tz: string | null) {
  if (s.path === "independent") {
    const zone = tz ?? DEFAULT_TZ;
    return `${shortDay(s.startsAt, zone)} · ${minuteLabel(minuteOfDay(s.startsAt, zone))}`;
  }
  return sessionWhen(s.startsAt, new Map((slots ?? []).map((sl) => [sl.startMinute, sl.label])));
}

/** Where a session happens, for lists: the school space or library, or Google Meet. */
function whereFor(s: { locationKind: string | null; format: string; location: string | null }) {
  if (s.locationKind === "online" || (!s.locationKind && s.format === "online")) return "Google Meet";
  return s.location ?? (s.locationKind === "public_place" ? "Library" : "School");
}

/** What an upcoming-session row shows: the place, the price on the independent path, and check-in. */
function rowExtras(
  s: Parameters<typeof checkInState>[0] & { locationKind: string | null; path: Path; sessionType: string; payMethod: string; priceCents: number | null; serviceFeeCents: number | null },
  viewerId: string,
  tz: string | null,
) {
  const learner = viewerId === s.learnerId;
  const cents = learner ? (s.priceCents ?? 0) + (s.serviceFeeCents ?? 0) : (s.priceCents ?? 0);
  return {
    locationKind: s.locationKind,
    priceText:
      s.path !== "independent"
        ? null
        : s.sessionType === "volunteer"
          ? "free (volunteer)"
          : s.payMethod === "direct"
            ? `${learner ? "pay directly " : "paid directly "}$${((s.priceCents ?? 0) / 100).toFixed(2).replace(".00", "")}`
          : s.priceCents
            ? `${learner ? "paid " : ""}$${(cents / 100).toFixed(2).replace(".00", "")}`
            : null,
    checkIn: checkInState(s, viewerId, tz),
  };
}

/** Learner's confirmed sessions on one path that haven't ended yet, soonest first (pre-booking chats excluded). */
export async function upcomingForLearner(learnerId: string, path: Path) {
  const now = Date.now();
  const sessions = await db.tutoringSession.findMany({
    where: { learnerId, path, status: "confirmed", startsAt: { gte: new Date(now - 3 * 3600000) } },
    include: { tutor: { select: { name: true } }, subject: true, learner: { select: { timeZone: true, school: { include: { slots: true } } } } },
    orderBy: { startsAt: "asc" },
  });
  return sessions
    .filter((s) => s.startsAt.getTime() + s.durationMin * 60000 > now)
    .map((s) => ({
      id: s.id,
      threadId: s.threadId,
      subjectName: s.subject.name,
      tutorName: displayName(s.tutor.name),
      when: whenFor(s, s.learner.school?.slots, s.learner.timeZone),
      startsAt: s.startsAt,
      durationMin: s.durationMin,
      format: s.format,
      where: whereFor(s),
      meetUrl: s.meetUrl,
      ...rowExtras(s, learnerId, s.learner.timeZone),
    }));
}

/** Learner's sessions on one path that have ended but haven't been marked complete yet ("How did it go?"). */
export async function awaitingReview(learnerId: string, path: Path, now = new Date()) {
  const sessions = await db.tutoringSession.findMany({
    where: { learnerId, path, status: "confirmed", startsAt: { lt: now }, review: { is: null } },
    include: { tutor: { select: { name: true } }, subject: true, learner: { select: { timeZone: true, school: { include: { slots: true } } } } },
    orderBy: { startsAt: "desc" },
    take: 5,
  });
  return sessions
    .filter((s) => s.startsAt.getTime() + s.durationMin * 60000 <= now.getTime())
    .map((s) => ({
      id: s.id,
      threadId: s.threadId,
      subjectName: s.subject.name,
      tutorName: displayName(s.tutor.name),
      when: whenFor(s, s.learner.school?.slots, s.learner.timeZone),
    }));
}

/** Days a finished session keeps asking the tutor to wrap it up. */
const TUTOR_WRAP_UP_DAYS = 14;

/** Tutor's recent sessions on one path that have ended without the tutor's wrap-up ("How did it go?"). */
export async function awaitingTutorWrapUp(tutorId: string, path: Path, now = new Date()) {
  const sessions = await db.tutoringSession.findMany({
    where: {
      tutorId,
      path,
      status: { in: ["confirmed", "completed"] },
      tutorWrappedUpAt: null,
      startsAt: { lt: now, gte: new Date(now.getTime() - TUTOR_WRAP_UP_DAYS * 86400000) },
    },
    include: { learner: { select: { name: true, school: { include: { slots: true } } } }, tutor: { select: { timeZone: true } }, subject: true },
    orderBy: { startsAt: "desc" },
    take: 5,
  });
  return sessions
    .filter((s) => s.startsAt.getTime() + s.durationMin * 60000 <= now.getTime())
    .map((s) => ({
      id: s.id,
      threadId: s.threadId,
      subjectName: s.subject.name,
      learnerName: displayName(s.learner.name),
      when: whenFor(s, s.learner.school?.slots, s.tutor.timeZone),
    }));
}

/** Tutor's confirmed sessions on one path that haven't ended, soonest first. */
export async function upcomingForTutor(tutorId: string, path: Path, now = new Date()) {
  const sessions = await db.tutoringSession.findMany({
    where: { tutorId, path, status: "confirmed", startsAt: { gte: new Date(now.getTime() - 3 * 3600000) } },
    include: { learner: { select: { name: true, school: { include: { slots: true } } } }, tutor: { select: { timeZone: true } }, subject: true },
    orderBy: { startsAt: "asc" },
  });
  return sessions
    .filter((s) => s.startsAt.getTime() + s.durationMin * 60000 > now.getTime())
    .map((s) => ({
      id: s.id,
      threadId: s.threadId,
      subjectName: s.subject.name,
      learnerName: displayName(s.learner.name),
      when: whenFor(s, s.learner.school?.slots, s.tutor.timeZone),
      startsAt: s.startsAt,
      durationMin: s.durationMin,
      format: s.format,
      where: whereFor(s),
      meetUrl: s.meetUrl,
      ...rowExtras(s, tutorId, s.tutor.timeZone),
    }));
}

export type UpcomingSession = Awaited<ReturnType<typeof upcomingForTutor>>[number];

/** Tutor's confirmed school-path sessions in the current school week (the weekly cap is a school rule). */
export async function tutorWeekCount(tutorId: string, now = new Date()) {
  const week = weekStart(now);
  const from = slotInstant(week, 1, 0);
  const to = new Date(from.getTime() + 7 * 86400000);
  return db.tutoringSession.count({ where: { tutorId, path: "school", status: "confirmed", startsAt: { gte: from, lt: to } } });
}
