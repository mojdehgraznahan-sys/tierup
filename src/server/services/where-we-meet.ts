import "server-only";
import type { Format } from "@prisma/client";
import { z } from "zod";
import { db } from "@/server/db";
import { UserError } from "@/server/errors";

// Settings › Where & when, independent path (PLAN-nearby-libraries.md, decision 5): how you meet (Online, In person
// at a library, or both) and which libraries, after sign-up. Libraries are chosen with the nearby search.

export const whereWeMeetSchema = z.object({
  meet: z.enum(["online", "in_person", "both"]),
  libraryIds: z.array(z.string().min(1)).max(30).default([]),
});

const formatsFor = (meet: "online" | "in_person" | "both"): Format[] =>
  meet === "in_person" ? ["in_person"] : meet === "both" ? ["online", "in_person"] : ["online"];

/** What the section shows: how you meet now, and your libraries (active ones, with names). */
export async function whereWeMeetView(userId: string) {
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    include: { independentTutor: { select: { formats: true } }, places: { include: { place: true }, orderBy: { place: { name: "asc" } } } },
  });
  const formats = user.roles.includes("tutor") && user.independentTutor ? user.independentTutor.formats : user.formats;
  const meet = formats.includes("in_person") && formats.includes("online") ? "both" : formats.includes("in_person") ? "in_person" : "online";
  return {
    meet: meet as "online" | "in_person" | "both",
    libraries: user.places.filter((p) => p.place.active).map((p) => ({ id: p.place.id, name: p.place.name, city: p.place.city, state: p.place.state })),
  };
}

/**
 * Saves how an independent tutor or learner meets, and their libraries (replacing the old list). Tutors who meet in
 * person need at least one library. Booked sessions keep their place.
 */
export async function saveWhereWeMeet(userId: string, raw: z.input<typeof whereWeMeetSchema>) {
  const input = whereWeMeetSchema.parse(raw);
  const user = await db.user.findUniqueOrThrow({ where: { id: userId }, include: { paths: true, independentTutor: true } });
  if (!user.paths.some((p) => p.path === "independent")) throw new UserError("Where & when is for the independent path.");
  const tutor = user.roles.includes("tutor");
  const libraryIds = input.meet === "online" ? [] : [...new Set(input.libraryIds)];
  if (tutor && input.meet !== "online" && libraryIds.length === 0) throw new UserError("Find and pick at least one library where you'll meet, or choose Online.");
  if (libraryIds.length) {
    const found = await db.publicPlace.count({ where: { id: { in: libraryIds }, active: true } });
    if (found !== libraryIds.length) throw new UserError("One of those libraries isn't available. Search again and reselect.");
  }
  const independentOnly = !user.paths.some((p) => p.path === "school");
  const formats = formatsFor(input.meet);

  await db.$transaction(async (tx) => {
    if (tutor && user.independentTutor) await tx.independentTutorProfile.update({ where: { tutorId: userId }, data: { formats } });
    // Learners: how they meet lives on the account, which the school path shares, so only independent-only learners.
    if (!tutor && independentOnly) await tx.user.update({ where: { id: userId }, data: { formats } });
    await tx.tutorPlace.deleteMany({ where: { tutorId: userId, publicPlaceId: { notIn: libraryIds } } });
    if (libraryIds.length) await tx.tutorPlace.createMany({ data: libraryIds.map((publicPlaceId) => ({ tutorId: userId, publicPlaceId })), skipDuplicates: true });
  });
  return { toast: "Saved" };
}
