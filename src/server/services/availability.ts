import "server-only";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "@/server/db";
import { UserError } from "@/server/errors";
import type { Busy } from "@/lib/slots";
import { DEFAULT_TZ, isValidTimeZone, normalizeWindows, openStarts, windowsProblem, type Person, type Window } from "@/lib/windows";

// Independent-path availability: clock-time windows in each user's own time zone.
// (The school path keeps using the school's bell schedule.)

export const windowsSchema = z.object({
  timeZone: z.string().min(1).max(64),
  windows: z.array(z.object({ weekday: z.number().int(), startMinute: z.number().int(), endMinute: z.number().int() })).max(60),
});

export async function saveWindows(userId: string, raw: z.input<typeof windowsSchema>) {
  const input = windowsSchema.parse(raw);
  const user = await db.user.findUniqueOrThrow({ where: { id: userId }, include: { paths: true } });
  if (!user.paths.some((p) => p.path === "independent")) throw new UserError("Clock-time availability is for the independent path.");
  if (!isValidTimeZone(input.timeZone)) throw new UserError("Pick your time zone.");
  const problem = windowsProblem(input.windows);
  if (problem) throw new UserError(problem);
  const windows = normalizeWindows(input.windows);

  await db.$transaction([
    db.user.update({ where: { id: userId }, data: { timeZone: input.timeZone } }),
    db.availabilityWindow.deleteMany({ where: { userId } }),
    db.availabilityWindow.createMany({ data: windows.map((w) => ({ userId, ...w })) }),
  ]);
  return { toast: windows.length ? "Times saved" : "Times cleared. Nobody can book you until you add some" };
}

type Client = Prisma.TransactionClient;

async function person(userId: string, client: Client = db): Promise<Person> {
  const user = await client.user.findUniqueOrThrow({ where: { id: userId }, include: { windows: true } });
  return {
    timeZone: user.timeZone ?? DEFAULT_TZ,
    windows: user.windows.map(({ weekday, startMinute, endMinute }): Window => ({ weekday, startMinute, endMinute })),
  };
}

/** Sessions (either side, either path) that block new bookings for these users. */
async function busyFor(userIds: string[], now: Date, client: Client = db): Promise<Busy[]> {
  return client.tutoringSession.findMany({
    where: {
      status: { in: ["requested", "confirmed"] },
      startsAt: { gte: new Date(now.getTime() - 86400000) },
      OR: [{ tutorId: { in: userIds } }, { learnerId: { in: userIds } }],
    },
    select: { startsAt: true, durationMin: true },
  });
}

/** When an independent learner and tutor are both free for a session of this length. */
export async function independentOpenStarts(learnerId: string, tutorId: string, durationMin: number, now = new Date(), client: Client = db) {
  const [tutor, learner, busy] = await Promise.all([person(tutorId, client), person(learnerId, client), busyFor([tutorId, learnerId], now, client)]);
  return openStarts({ tutor, learner, durationMin, now, busy });
}

/** The tutor's next open start on their own (Browse: "Next: Tue 7:00 · Google Meet"). */
export async function nextOpenStart(tutorId: string, now = new Date()): Promise<Date | null> {
  const [tutor, busy] = await Promise.all([person(tutorId), busyFor([tutorId], now)]);
  return openStarts({ tutor, learner: tutor, durationMin: 30, now, busy })[0] ?? null;
}
