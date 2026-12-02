import "server-only";
import type { Path } from "@prisma/client";
import { z } from "zod";
import { db } from "@/server/db";
import { UserError } from "@/server/errors";
import { sendEmailSafely } from "@/server/email/send";
import { newRequestEmail, requestResponseEmail } from "@/server/email/templates";
import { independentListedWhere, discoverableTutor, discoverableTutorSubject, effectiveFormats } from "@/server/policies/discoverability";
import { dollars, rateFor } from "@/server/policies/independent";
import { displayName, gradeLabel } from "@/lib/names";
import { redactContactInfo } from "@/lib/moderation";
import { independentPathEnabled, parentConsentEnabled, schoolFormats } from "@/server/policies/rules";
import type { Format, MeetPreference, Prisma } from "@prisma/client";

export const REQUEST_TTL_MS = 48 * 60 * 60 * 1000;
const MAX_OPEN_REQUESTS = 5;
const appUrl = () => process.env.APP_URL ?? "http://localhost:3000";

export const createRequestSchema = z.object({
  subjectId: z.string().min(1, "Pick a subject"),
  description: z.string().trim().min(5, "Tell tutors a bit more about what you need").max(500),
  path: z.enum(["school", "independent"]).default("school"),
  /** Independent only: Online / Library / Either (SPEC §4). */
  meetPref: z.enum(["online", "library", "either"]).optional(),
  /** Independent only: a free (volunteer) session, a paid one, or either (decided 2026-12-02). */
  wants: z.enum(["free", "paid", "either"]).default("either"),
});

type Wants = "free" | "paid" | "either";

/** A tutor's offerings that can serve this request: free needs volunteering on, paid needs paid on. */
const offersFor = (wants: Wants): Prisma.IndependentTutorProfileWhereInput =>
  wants === "free" ? { volunteerOn: true } : wants === "paid" ? { paidOn: true } : {};

/** Why this tutor can't take a request of this type, or null (the prototype's hints). */
export function requestTypeProblem(wants: Wants, t: { volunteerOn: boolean; paidOn: boolean }): string | null {
  if (wants === "free" && !t.volunteerOn) return "Turn on volunteer sessions to accept free requests.";
  if (wants === "paid" && !t.paidOn) return "Turn on paid sessions to accept paid requests.";
  return null;
}

/** The formats an independent request accepts. */
const prefFormats = (pref: MeetPreference | null | undefined): Format[] =>
  pref === "online" ? ["online"] : pref === "library" ? ["in_person"] : ["online", "in_person"];

/**
 * Independent tutors a request reaches: listed on the independent path, teaching the subject, able to meet the
 * way the learner asked, and never at the learner's own school (they tutor for free on the school path).
 */
function independentTutorsFor(
  learner: { id: string; schoolId: string | null },
  subjectId: string,
  pref: MeetPreference | null | undefined,
  wants: Wants = "either",
): Prisma.UserWhereInput {
  return {
    AND: [
      independentListedWhere(),
      { id: { not: learner.id }, independentSubjects: { some: { subjectId } } },
      { independentTutor: { is: { formats: { hasSome: prefFormats(pref) }, ...offersFor(wants) } } },
      ...(learner.schoolId ? [{ OR: [{ schoolId: null }, { schoolId: { not: learner.schoolId } }] }] : []),
    ],
  };
}

const MEET_TEXT: Record<MeetPreference, string> = { online: "Online", library: "At a library", either: "Online or at a library" };

/** Open = status open and not past expiry (the expiry job may not have run yet). */
const isOpen = () => ({ status: "open" as const, expiresAt: { gt: new Date() } });

/**
 * Learner posts a request. Approved tutors in the subject are notified: same-school tutors,
 * plus tutors at other schools who meet online (BACKEND.md › Journey B).
 */
export async function createRequest(learnerId: string, raw: z.input<typeof createRequestSchema>) {
  const input = createRequestSchema.parse(raw);
  // Requests reach many tutors: contact details are removed (the same filter as chats).
  const description = redactContactInfo(input.description).text;
  const learner = await db.user.findUniqueOrThrow({ where: { id: learnerId }, include: { paths: true } });
  if (!learner.roles.includes("learner")) throw new UserError("Only learners can post requests.");
  const independent = input.path === "independent";
  if (independent && (!independentPathEnabled() || !learner.paths.some((p) => p.role === "learner" && p.path === "independent"))) {
    throw new UserError("Add the independent path in Settings to post a request to paid tutors.");
  }
  const meetPref = independent ? (input.meetPref ?? "either") : null;

  const subject = await db.subject.findUnique({ where: { id: input.subjectId } });
  if (!subject) throw new UserError("Pick a subject from the list.");

  const openCount = await db.helpRequest.count({ where: { learnerId, ...isOpen() } });
  if (openCount >= MAX_OPEN_REQUESTS) throw new UserError(`You can have up to ${MAX_OPEN_REQUESTS} open requests. Close one first.`);

  const request = await db.helpRequest.create({
    data: {
      learnerId,
      subjectId: subject.id,
      description,
      path: input.path,
      meetPref,
      wants: independent ? input.wants : "either",
      formats: independent ? prefFormats(meetPref) : schoolFormats(learner.formats),
      expiresAt: new Date(Date.now() + REQUEST_TTL_MS),
    },
  });

  const tutors = independent
    ? await db.user.findMany({ where: independentTutorsFor(learner, subject.id, meetPref, input.wants), select: { id: true, email: true } })
    : await eligibleTutorsFor(learner.id, learner.schoolId, subject.id);
  const learnerLabel = learner.grade ? `${gradeLabel(learner.grade)} grader` : "student";
  for (const t of tutors) {
    await sendEmailSafely(
      newRequestEmail({ to: t.email, subject: subject.name, learnerLabel, description, url: `${appUrl()}/dashboard` }),
    );
  }
  return { request, notified: tutors.length };
}

/** Discoverable tutors for a subject that this learner can meet (same school, or online). */
async function eligibleTutorsFor(learnerId: string, learnerSchoolId: string | null, subjectId: string) {
  const tutors = await db.user.findMany({
    where: { ...discoverableTutor(), id: { not: learnerId }, tutorSubjects: { some: discoverableTutorSubject(subjectId) } },
    select: { id: true, email: true, schoolId: true, formats: true },
  });
  return tutors.filter((t) => effectiveFormats(t, learnerSchoolId).length > 0);
}

/** Learner's open requests on one path, with tutor responses, newest first. */
export async function myOpenRequests(learnerId: string, path: Path) {
  const requests = await db.helpRequest.findMany({
    where: { learnerId, path, ...isOpen() },
    include: {
      subject: true,
      responses: {
        include: {
          tutor: {
            select: {
              id: true,
              name: true,
              independentTutor: { select: { baseRateCents: true, volunteerOn: true, paidOn: true } },
              independentSubjects: { select: { subjectId: true, rateCents: true } },
            },
          },
        },
        orderBy: { createdAt: "desc" },
      },
    },
    orderBy: { createdAt: "desc" },
  });
  return requests.map((r) => ({
    id: r.id,
    path: r.path,
    meetText: r.meetPref ? MEET_TEXT[r.meetPref] : null,
    wants: r.wants,
    subjectId: r.subjectId,
    subjectName: r.subject.name,
    description: r.description,
    createdAt: r.createdAt,
    expiresAt: r.expiresAt,
    responses: r.responses.map((x) => ({
      id: x.id,
      tutorId: x.tutor.id,
      tutorName: displayName(x.tutor.name),
      // Independent: the paid rate for this subject when the tutor offers paid sessions (and the learner may want one).
      rateCents:
        r.path === "independent" && x.tutor.independentTutor?.paidOn && r.wants !== "free"
          ? rateFor(x.tutor.independentTutor.baseRateCents, x.tutor.independentSubjects.find((s) => s.subjectId === r.subjectId)?.rateCents)
          : null,
      /** Free (volunteer) sessions are on offer for this request: " · Volunteer" (or " · Free or $X/hr"). */
      volunteer: r.path === "independent" && !!x.tutor.independentTutor?.volunteerOn && r.wants !== "paid",
      message: x.message,
      createdAt: x.createdAt,
    })),
  }));
}

/** Learner closes their own request (e.g. solved, or booked elsewhere). */
export async function closeRequest(learnerId: string, requestId: string) {
  const { count } = await db.helpRequest.updateMany({ where: { id: requestId, learnerId, status: "open" }, data: { status: "closed" } });
  if (count === 0) throw new UserError("That request is already closed.");
}

/**
 * A tutor replies to an open request. They must be approved for the subject, have parent
 * consent, not be paused, and be able to meet the learner (same school or online).
 */
export async function respondToRequest(tutorId: string, requestId: string, message: string) {
  // Contact details are removed, as in chats.
  const body = redactContactInfo(z.string().trim().min(2, "Write a short reply").max(500).parse(message)).text;
  const request = await db.helpRequest.findFirst({
    where: { id: requestId, ...isOpen() },
    include: { learner: true, subject: true },
  });
  if (!request) throw new UserError("That request has closed or expired.");
  if (request.learnerId === tutorId) throw new UserError("You can't reply to your own request.");

  if (request.path === "independent") {
    const indep = await db.user.findFirst({
      where: { AND: [{ id: tutorId }, independentTutorsFor(request.learner, request.subjectId, request.meetPref)] },
      include: { independentTutor: true },
    });
    if (!indep) throw new UserError(`You can reply once you're listed on the independent path, teach ${request.subject.name}, and can meet the way they asked.`);
    const typeProblem = requestTypeProblem(request.wants, indep.independentTutor!);
    if (typeProblem) throw new UserError(typeProblem);
    return saveResponse(request, indep, tutorId, body);
  }

  const tutor = await db.user.findFirst({
    where: { id: tutorId, ...discoverableTutor(), tutorSubjects: { some: discoverableTutorSubject(request.subjectId) } },
  });
  if (!tutor) {
    throw new UserError(`You need teacher approval for ${request.subject.name}${parentConsentEnabled() ? " (and parent consent)" : ""} to reply.`);
  }
  if (effectiveFormats(tutor, request.learner.schoolId).length === 0) {
    throw new UserError("This learner is at another school, so you'd need to offer online sessions.");
  }

  return saveResponse(request, tutor, tutorId, body);
}

async function saveResponse(
  request: { id: string; learner: { email: string }; subject: { name: string } },
  tutor: { name: string | null },
  tutorId: string,
  body: string,
) {
  const requestId = request.id;
  const existing = await db.requestResponse.findUnique({ where: { requestId_tutorId: { requestId, tutorId } } });
  if (existing) throw new UserError("You already replied to this request.");

  const response = await db.requestResponse.create({ data: { requestId, tutorId, message: body } });
  await sendEmailSafely(
    requestResponseEmail({
      to: request.learner.email,
      tutorName: displayName(tutor.name),
      subject: request.subject.name,
      message: body,
      url: `${appUrl()}/home`,
    }),
  );
  return response;
}

/**
 * Tutor dashboard › Open requests in your subjects: open requests in subjects the tutor is
 * approved for, from learners they can meet, that they haven't replied to or passed on.
 */
export async function tutorInbox(tutorId: string, path: "school" | "independent" = "school") {
  if (path === "independent") return independentInbox(tutorId);
  const tutor = await db.user.findFirst({
    where: { id: tutorId, ...discoverableTutor() },
    include: { tutorSubjects: { where: discoverableTutorSubject() } },
  });
  if (!tutor) return { eligible: false as const, requests: [] };

  // School requests only: independent requests reach independent tutors (milestone 3).
  const requests = await db.helpRequest.findMany({
    where: {
      ...isOpen(),
      path: "school",
      subjectId: { in: tutor.tutorSubjects.map((ts) => ts.subjectId) },
      learnerId: { not: tutorId },
      responses: { none: { tutorId } },
      passes: { none: { tutorId } },
    },
    include: { subject: true, learner: { select: { name: true, grade: true, schoolId: true } } },
    orderBy: { createdAt: "asc" },
  });
  return {
    eligible: true as const,
    requests: requests
      .filter((r) => effectiveFormats(tutor, r.learner.schoolId).length > 0)
      .map((r) => {
        const formats = effectiveFormats(tutor, r.learner.schoolId).filter((f) => r.formats.length === 0 || r.formats.includes(f));
        return {
          id: r.id,
          subjectName: r.subject.name,
          description: r.description,
          learnerLabel: `${displayName(r.learner.name)}${r.learner.grade ? ` (${gradeLabel(r.learner.grade)})` : ""}`,
          formatText: formats.includes("in_person") && formats.includes("online") ? "In person or online" : formats.includes("in_person") ? "In person" : "Online",
          createdAt: r.createdAt,
          expiresAt: r.expiresAt,
        };
      }),
  };
}

/** Tutor hides a request from their inbox. */
export async function passRequest(tutorId: string, requestId: string) {
  const request = await db.helpRequest.findUnique({ where: { id: requestId } });
  if (!request) throw new UserError("That request no longer exists.");
  await db.requestPass.upsert({ where: { requestId_tutorId: { requestId, tutorId } }, create: { requestId, tutorId }, update: {} });
}

/** Independent tutor dashboard › Open requests: independent requests they could take (SPEC §4). */
async function independentInbox(tutorId: string) {
  const tutor = await db.user.findFirst({
    where: { AND: [{ id: tutorId }, independentListedWhere()] },
    include: { independentSubjects: true, independentTutor: true },
  });
  if (!tutor) return { eligible: false as const, requests: [] };
  const formats = tutor.independentTutor?.formats ?? [];
  const p = tutor.independentTutor!;
  const requests = await db.helpRequest.findMany({
    where: {
      ...isOpen(),
      path: "independent",
      subjectId: { in: tutor.independentSubjects.map((s) => s.subjectId) },
      learnerId: { not: tutorId },
      responses: { none: { tutorId } },
      passes: { none: { tutorId } },
    },
    include: { subject: true, learner: { select: { name: true, grade: true, schoolId: true } } },
    orderBy: { createdAt: "asc" },
  });
  return {
    eligible: true as const,
    requests: requests
      // Never a learner at the tutor's own school, and only the ways the tutor meets.
      .filter((r) => !(tutor.schoolId && r.learner.schoolId === tutor.schoolId))
      .filter((r) => prefFormats(r.meetPref).some((f) => formats.includes(f)))
      .map((r) => ({
        id: r.id,
        subjectName: r.subject.name,
        description: r.description,
        learnerLabel: `${displayName(r.learner.name)}${r.learner.grade ? ` (${gradeLabel(r.learner.grade)})` : ""}`,
        formatText: r.meetPref ? MEET_TEXT[r.meetPref] : "Online or at a library",
        /** "Free (volunteer)", "$18" (for an hour), or both when the learner takes either. */
        typeText: typeText(r.wants, p, tutor.independentSubjects.find((s) => s.subjectId === r.subjectId)?.rateCents),
        /** Set when the tutor's offerings don't fit this request (replying is refused with this hint). */
        blocked: requestTypeProblem(r.wants, p),
        createdAt: r.createdAt,
        expiresAt: r.expiresAt,
      })),
  };
}

function typeText(wants: Wants, p: { paidOn: boolean; volunteerOn: boolean; baseRateCents: number | null }, subjectRate: number | null | undefined) {
  const rate = rateFor(p.baseRateCents, subjectRate);
  const paid = rate ? `${dollars(rate)}/hr` : "Paid";
  if (wants === "free") return "Free (volunteer)";
  if (wants === "paid") return paid;
  return p.volunteerOn && p.paidOn ? `Free (volunteer) or ${paid}` : p.paidOn ? paid : "Free (volunteer)";
}
