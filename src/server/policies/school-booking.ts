import type { Format, TimeBlock } from "@prisma/client";
import { UserError } from "@/server/errors";
import { minuteOfDay, zonedDate } from "@/lib/time";
import { crossSchoolEnabled, schoolOnlineEnabled } from "./rules";

/** Where a school tutor meets: their own spaces that are still approved, or every approved space if none are. */
export function offeredSpaces(approved: string[], tutorSpaces: string[]): string[] {
  const mine = tutorSpaces.filter((s) => approved.includes(s));
  return mine.length ? mine : approved;
}

/** "School hours": the school's own bell-time slots (before school, lunch, after school). */
export const SCHOOL_HOURS: TimeBlock[] = ["before_school", "lunch", "after_school"];

/**
 * SPEC §8 rule 1, checked on the server for every school booking (direct or from a request): in person
 * at one of the school's approved spaces that the tutor meets in, during school hours, with both students
 * at the same school. Online only with SCHOOL_ONLINE (and across schools only with CROSS_SCHOOL_SESSIONS).
 */
export function assertSchoolBooking(b: {
  learnerSchoolId: string | null;
  tutorSchoolId: string | null;
  /** The learner's school: its approved spaces and bell-time slots. */
  school: { approvedSpaces: string[]; slots: { startMinute: number; block: TimeBlock }[] } | null;
  /** The tutor's own spaces (`User.schoolSpaces`); empty means any approved space. */
  tutorSpaces: string[];
  format: Format;
  location: string | null | undefined;
  startsAt: Date;
}): { location: string | null } {
  const sameSchool = !!b.learnerSchoolId && b.learnerSchoolId === b.tutorSchoolId;
  if (b.format === "online") {
    if (!schoolOnlineEnabled()) throw new UserError("School sessions are in person at school only.");
    if (!sameSchool && !crossSchoolEnabled()) throw new UserError("You can only book tutors at your own school.");
  } else if (!sameSchool) {
    throw new UserError("In-person sessions need you both at the same school.");
  }

  const { weekday } = zonedDate(b.startsAt);
  const slot = b.school?.slots.find((s) => s.startMinute === minuteOfDay(b.startsAt));
  const allowed = b.format === "online" ? slot && slot.block !== "weekend" : slot && SCHOOL_HOURS.includes(slot.block);
  if (weekday < 1 || weekday > 5 || !allowed) throw new UserError("School sessions happen during school hours. Pick an open time on the grid.");

  if (b.format === "online") return { location: null };
  if (!b.location || !offeredSpaces(b.school?.approvedSpaces ?? [], b.tutorSpaces).includes(b.location)) throw new UserError("Pick one of your school's approved spaces.");
  return { location: b.location };
}
