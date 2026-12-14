import "server-only";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { Format, Prisma } from "@prisma/client";
import { db } from "@/server/db";
import { ratedReason } from "@/lib/format";
import { UserError } from "@/server/errors";
import { sendEmailSafely } from "@/server/email/send";
import { parentPaymentEmail, parentVolunteerBookingEmail } from "@/server/email/templates";
import { getPayments } from "@/server/integrations/payments";
import { independentListedWhere } from "@/server/policies/discoverability";
import { BookingNotOffered, MAX_UPCOMING_FREE_SESSIONS, SESSION_LENGTHS, anyBookable, bookableOptions, dollars, isMinor, offeringsPriceText, priceBooking, rateFor, type SessionLength } from "@/server/policies/independent";
import { stripeConnectEnabled } from "@/server/policies/rules";
import { hasPayInstructions, tutorsWithInstructions } from "@/server/services/pay-instructions";
import { independentOpenStarts, nextOpenStart } from "@/server/services/availability";
import { ratings } from "@/server/services/reviews";
import { afterBooking, afterPayment, whenText } from "@/server/services/independent-sessions";
import { DEFAULT_TZ, startLabel } from "@/lib/windows";
import { displayName, gradeLabel } from "@/lib/names";
import { directionsUrl } from "@/lib/places";
import { checkInState } from "@/server/services/checkin";

// The independent (paid) path for learners: browse (2g), profile (2k), times, checkout (2h).
// Everything that matters (slot, rate, discoverability, who may book) is re-checked on the server
// when the booking is created and again when the payment lands.

const appUrl = () => process.env.APP_URL ?? "http://localhost:3000";
/** How long an unpaid booking holds its slot. */
export const SELF_PAY_HOLD_MIN = 20;
/** A parent gets up to 12 h to approve and pay (ending no later than 30 min before the start). */
export const PARENT_HOLD_MIN = 12 * 60;

type Learner = Awaited<ReturnType<typeof loadLearner>>;

async function loadLearner(learnerId: string) {
  return db.user.findUniqueOrThrow({ where: { id: learnerId }, include: { paths: true, consent: true } });
}

export function isIndependentLearner(l: { roles: string[]; paths: { role: string; path: string }[] }) {
  return l.roles.includes("learner") && l.paths.some((p) => p.role === "learner" && p.path === "independent");
}

/**
 * Rule 14 plus the agreed cross-path rule: the learner holds the independent path (and, under 18,
 * an approved parent consent), and a tutor at the learner's own school can't be booked for pay.
 */
function bookingProblem(learner: Learner, tutor: { id: string; schoolId: string | null }): string | null {
  if (!isIndependentLearner(learner)) return "Add the independent path in Settings to book paid tutors.";
  if (tutor.id === learner.id) return "You can't book yourself.";
  if (isMinor(learner.birthDate) && learner.consent?.status !== "approved") return "You can book once your parent approves your account.";
  if (learner.schoolId && tutor.schoolId === learner.schoolId) return "Tutors from your own school tutor for free on the school path.";
  return null;
}

const tutorInclude = {
  independentTutor: true,
  tutorProfiles: { where: { path: "independent" as const } },
  independentSubjects: { include: { subject: true }, orderBy: { subject: { name: "asc" as const } } },
} as const;

/** Discoverable independent tutors this learner may book (never someone from their own school). */
function bookableWhere(learner: Learner, subjectId?: string) {
  return {
    ...independentListedWhere(),
    id: { not: learner.id },
    ...(learner.schoolId ? { OR: [{ schoolId: null }, { schoolId: { not: learner.schoolId } }] } : {}),
    ...(subjectId ? { independentSubjects: { some: { subjectId } } } : {}),
  };
}

type TutorRow = Awaited<ReturnType<typeof findTutors>>[number];
async function findTutors(learner: Learner, subjectId?: string) {
  return db.user.findMany({ where: bookableWhere(learner, subjectId), include: tutorInclude });
}

/** What this tutor can be booked for right now (the offerings, with instructions and Stripe applied). */
function optionsFor(t: { id: string; independentTutor: Parameters<typeof bookableOptions>[0] | null }, withInstructions: Set<string>) {
  return bookableOptions(t.independentTutor!, { hasInstructions: withInstructions.has(t.id), stripeConnect: stripeConnectEnabled() });
}
type Options = ReturnType<typeof optionsFor>;

/** Per-subject paid rates (null when paid sessions can't be booked right now). */
function subjectRates(t: TutorRow, o: Options) {
  const base = t.independentTutor!.baseRateCents;
  const paid = o.direct || o.stripe;
  return t.independentSubjects.map((s) => ({ id: s.subjectId, name: s.subject.name, rateCents: paid ? rateFor(base, s.rateCents) : null }));
}

const place = (t: { city: string | null; region: string | null }) => (t.city && t.region ? `${t.city}, ${t.region}` : null);
const level = (grade: number | null) => (grade ? `${gradeLabel(grade)}` : "College");

// ─── Browse (2g) ────────────────────────────────────────────────────────────

export type IndependentCard = {
  id: string;
  /** The profile's display name. */
  name: string;
  headline: string;
  /** How they meet: online (Google Meet) and/or in person at a library. */
  formats: ("online" | "in_person")[];
  level: string;
  place: string | null;
  /** The lowest price a learner can book: 0 when free (volunteer) sessions are offered, else the paid rate. */
  rateCents: number;
  /** Free (volunteer) sessions can be booked. */
  volunteer: boolean;
  /** The paid hourly rate when paid sessions can be booked (directly and/or through TierUp), else null. */
  paidRateCents: number | null;
  /** "Free", "$18/hr" or "Free or $18/hr". */
  priceText: string;
  rating: { avg: number; count: number } | null;
  next: { label: string; at: number } | null;
  subjects: { id: string; name: string; rateCents: number | null }[];
};

export const browseSchema = z.object({
  subjectId: z.string().optional(),
  minCents: z.number().int().nonnegative().optional(),
  /** 0 = "Free (volunteers) only". Otherwise volunteers, plus paid tutors at or below this rate. */
  maxCents: z.number().int().nonnegative().optional(),
  evenings: z.boolean().default(false),
  weekends: z.boolean().default(false),
  sort: z.enum(["price", "soonest", "rating"]).default("price"),
  /** "How you meet": any, online (Google Meet) or at a library. */
  meet: z.enum(["any", "online", "library"]).default("any"),
});

export async function browseIndependent(learnerId: string, raw: z.input<typeof browseSchema>, now = new Date()) {
  const f = browseSchema.parse(raw);
  const learner = await loadLearner(learnerId);
  const tz = learner.timeZone ?? DEFAULT_TZ;
  const tutors = await findTutors(learner, f.subjectId);
  const [windows, rated, withInstructions] = await Promise.all([
    db.availabilityWindow.findMany({ where: { userId: { in: tutors.map((t) => t.id) } } }),
    ratings(tutors.map((t) => t.id), "independent"),
    tutorsWithInstructions(tutors.map((t) => t.id)),
  ]);

  const cards: IndependentCard[] = [];
  for (const t of tutors) {
    const o = optionsFor(t, withInstructions);
    // Listed but nothing bookable yet (paid only, Stripe pending, no instructions): left out of Browse (Q10).
    if (!anyBookable(o)) continue;
    const subjects = subjectRates(t, o);
    const paidRates = (f.subjectId ? subjects.filter((s) => s.id === f.subjectId) : subjects).map((s) => s.rateCents).filter((c): c is number => c !== null);
    const paidRateCents = paidRates.length ? Math.min(...paidRates) : null;
    const rateCents = o.volunteer ? 0 : paidRateCents!;
    // Free only: tutors who volunteer. A max price: volunteers, plus paid tutors at or below it.
    if (f.maxCents === 0 && !o.volunteer) continue;
    if (f.maxCents && !o.volunteer && paidRateCents! > f.maxCents) continue;
    if (f.minCents !== undefined && (paidRateCents ?? 0) < f.minCents) continue;
    const formats = t.independentTutor!.formats;
    if (f.meet === "online" && !formats.includes("online")) continue;
    if (f.meet === "library" && !formats.includes("in_person")) continue;
    const mine = windows.filter((w) => w.userId === t.id);
    // In the tutor's own time zone: weekday time after 5 pm, or any weekend time.
    if (f.evenings && !mine.some((w) => w.weekday >= 1 && w.weekday <= 5 && w.endMinute > 17 * 60)) continue;
    if (f.weekends && !mine.some((w) => w.weekday === 0 || w.weekday === 6)) continue;
    const next = await nextOpenStart(t.id, now);
    cards.push({
      id: t.id,
      name: t.tutorProfiles[0]?.displayName ?? displayName(t.name),
      headline: t.tutorProfiles[0]?.headline ?? "",
      formats,
      level: level(t.grade),
      place: place(t),
      rateCents,
      volunteer: o.volunteer,
      paidRateCents,
      priceText: offeringsPriceText({ volunteer: o.volunteer, paid: paidRateCents !== null, rateCents: paidRateCents }),
      rating: rated.get(t.id) ?? null,
      next: next ? { label: startLabel(next, tz), at: next.getTime() } : null,
      subjects,
    });
  }
  const sorters = {
    price: (a: IndependentCard, b: IndependentCard) => a.rateCents - b.rateCents,
    soonest: (a: IndependentCard, b: IndependentCard) => (a.next?.at ?? Infinity) - (b.next?.at ?? Infinity),
    rating: (a: IndependentCard, b: IndependentCard) => (b.rating?.avg ?? 0) - (a.rating?.avg ?? 0),
  };
  return cards.sort((a, b) => sorters[f.sort](a, b) || a.name.localeCompare(b.name));
}

/** Subjects some bookable independent tutor teaches (the Browse subject filter). */
export async function independentSubjects(learnerId: string) {
  const learner = await loadLearner(learnerId);
  const rows = await db.independentTutorSubject.findMany({
    where: { tutor: bookableWhere(learner) },
    select: { subject: { select: { id: true, name: true } } },
    distinct: ["subjectId"],
  });
  return rows.map((r) => r.subject).sort((a, b) => a.name.localeCompare(b.name));
}

// ─── Match me (independent) ─────────────────────────────────────────────────

export type IndependentMatch = IndependentCard & { reasons: string[]; score: number };

/**
 * Match me on the independent path (SPEC §4): reasons are the times that fit both schedules, the rate, and
 * online or a library (a library the learner picked counts extra). Top `limit`, best first.
 */
export async function matchIndependent(learnerId: string, subjectId: string, limit = 3, now = new Date()): Promise<IndependentMatch[]> {
  const learner = await loadLearner(learnerId);
  const tz = learner.timeZone ?? DEFAULT_TZ;
  const [tutors, mine] = await Promise.all([
    db.user.findMany({
      where: bookableWhere(learner, subjectId),
      include: { ...tutorInclude, places: { include: { place: true } } },
    }),
    db.tutorPlace.findMany({ where: { tutorId: learnerId }, select: { publicPlaceId: true } }),
  ]);
  if (tutors.length === 0) return [];
  const myLibraries = new Set(mine.map((m) => m.publicPlaceId));
  const [rated, withInstructions] = await Promise.all([ratings(tutors.map((t) => t.id), "independent"), tutorsWithInstructions(tutors.map((t) => t.id))]);

  const out: IndependentMatch[] = [];
  for (const t of tutors) {
    const o = optionsFor(t, withInstructions);
    if (!anyBookable(o)) continue;
    const subjects = subjectRates(t, o);
    const paidRateCents = subjects.find((s) => s.id === subjectId)!.rateCents;
    const rateCents = o.volunteer ? 0 : paidRateCents!;
    const formats = t.independentTutor!.formats;
    const starts = await independentOpenStarts(learnerId, t.id, 60, now);
    const libraries = formats.includes("in_person") ? t.places.filter((p) => p.place.active) : [];
    const sharedLibrary = libraries.find((p) => myLibraries.has(p.publicPlaceId));
    const rating = rated.get(t.id) ?? null;

    const priceText = offeringsPriceText({ volunteer: o.volunteer, paid: paidRateCents !== null, rateCents: paidRateCents });
    const reasons = [
      `${starts.length} open time${starts.length === 1 ? "" : "s"} in the next two weeks fit your schedule`,
      o.volunteer && paidRateCents === null ? "Volunteer, so it’s free" : o.volunteer ? `Volunteer (free), or ${priceText.replace("Free or ", "")}` : priceText,
    ];
    const where = [formats.includes("online") ? "online on Google Meet" : null, (sharedLibrary ?? libraries[0]) ? `at ${(sharedLibrary ?? libraries[0])!.place.name}` : null]
      .filter(Boolean)
      .join(" or ");
    if (where) reasons.push(`Meets ${where}`);
    const ratedText = ratedReason(rating);
    if (ratedText) reasons.push(ratedText);

    const score =
      Math.min(starts.length, 6) * 10 + (sharedLibrary ? 10 : 0) + (rating ? (rating.avg - 3) * 5 + Math.min(rating.count, 10) : 0) - rateCents / 500;
    out.push({
      id: t.id,
      name: t.tutorProfiles[0]?.displayName ?? displayName(t.name),
      headline: t.tutorProfiles[0]?.headline ?? "",
      formats,
      level: level(t.grade),
      place: place(t),
      rateCents,
      volunteer: o.volunteer,
      paidRateCents,
      priceText,
      rating,
      next: starts[0] ? { label: startLabel(starts[0], tz), at: starts[0].getTime() } : null,
      subjects,
      reasons,
      score,
    });
  }
  return out.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, limit);
}

// ─── Profile (2k) ───────────────────────────────────────────────────────────

export async function independentProfile(learnerId: string, tutorId: string) {
  const learner = await loadLearner(learnerId);
  const tutor = await db.user.findFirst({
    where: { AND: [{ id: tutorId }, bookableWhere(learner)] },
    include: { ...tutorInclude, places: { where: { place: { active: true } }, include: { place: true }, orderBy: { place: { name: "asc" } } } },
  });
  if (!tutor) return null;
  const [rated, sessionCount, next] = await Promise.all([
    ratings([tutor.id], "independent"),
    db.tutoringSession.count({ where: { tutorId, path: "independent", status: "completed" } }),
    nextOpenStart(tutor.id),
  ]);
  const o = optionsFor(tutor, (await hasPayInstructions(tutor.id)) ? new Set([tutor.id]) : new Set());
  const subjects = subjectRates(tutor, o);
  const paidRates = subjects.map((s) => s.rateCents).filter((c): c is number => c !== null);
  const paidFrom = paidRates.length ? Math.min(...paidRates) : null;
  return {
    id: tutor.id,
    name: displayName(tutor.name),
    level: level(tutor.grade),
    place: place(tutor),
    bio: tutor.bio,
    sessionCount,
    rating: rated.get(tutor.id) ?? null,
    subjects,
    /** What can be booked right now: free (volunteer), paid directly, paid through TierUp. */
    options: o,
    volunteer: o.volunteer,
    paidFromCents: paidFrom,
    priceText: offeringsPriceText({ volunteer: o.volunteer, paid: paidFrom !== null, rateCents: paidFrom }),
    /** How they meet, and the libraries (active ones) for in-person sessions. */
    formats: tutor.independentTutor!.formats,
    libraries: tutor.independentTutor!.formats.includes("in_person") ? tutor.places.map((p) => ({ id: p.publicPlaceId, name: p.place.name })) : [],
    nextOpen: next ? startLabel(next, learner.timeZone ?? DEFAULT_TZ) : null,
    canBook: bookingProblem(learner, tutor) ?? (anyBookable(o) ? null : "This tutor isn't taking bookings yet."),
  };
}

// ─── Times ──────────────────────────────────────────────────────────────────

/** Open start times grouped by day in the learner's time zone. */
export async function independentTimes(learnerId: string, tutorId: string, durationMin: SessionLength, now = new Date()) {
  const learner = await loadLearner(learnerId);
  const tz = learner.timeZone ?? DEFAULT_TZ;
  const starts = await independentOpenStarts(learnerId, tutorId, durationMin, now);
  const dayFmt = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric" });
  const timeFmt = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" });
  const days = new Map<string, { label: string; times: { iso: string; label: string }[] }>();
  for (const s of starts) {
    const label = dayFmt.format(s);
    if (!days.has(label)) days.set(label, { label, times: [] });
    days.get(label)!.times.push({ iso: s.toISOString(), label: timeFmt.format(s) });
  }
  return { timeZone: tz, days: [...days.values()] };
}

// ─── The one-free-session cap ───────────────────────────────────────────────

/** Upcoming free (volunteer) sessions of this learner: booked and not over yet. */
async function upcomingFree(client: Prisma.TransactionClient, learnerId: string, now: Date) {
  const rows = await client.tutoringSession.findMany({
    where: { learnerId, path: "independent", sessionType: "volunteer", status: "confirmed", startsAt: { gt: new Date(now.getTime() - 3 * 3600000) } },
    include: { tutor: { select: { name: true } }, learner: { select: { timeZone: true } } },
    orderBy: { startsAt: "asc" },
  });
  return rows.filter((r) => r.startsAt.getTime() + r.durationMin * 60000 > now.getTime());
}

/**
 * Decided 2026-12-01: a learner holds at most MAX_UPCOMING_FREE_SESSIONS upcoming free session(s). Returns
 * the message and the booked session when they're at the cap, else null. Paid bookings are never capped.
 */
export async function freeSessionLimit(learnerId: string, now = new Date(), client: Prisma.TransactionClient = db) {
  const upcoming = await upcomingFree(client, learnerId, now);
  if (upcoming.length < MAX_UPCOMING_FREE_SESSIONS) return null;
  const first = upcoming[0]!;
  const when = whenText(first.startsAt, first.durationMin, first.learner.timeZone ?? DEFAULT_TZ);
  return {
    threadId: first.threadId,
    message: `You already have a free session booked (${displayName(first.tutor.name)}, ${when}). You can book another free session after it, or book a paid session now.`,
  };
}

// ─── Checkout (2h) ──────────────────────────────────────────────────────────

export const checkoutSchema = z.object({
  tutorId: z.string().min(1),
  subjectId: z.string().min(1),
  startsAt: z.string().datetime(),
  durationMin: z.union([z.literal(30), z.literal(60)]),
  /** Online (Google Meet) or in person at one of the tutor's libraries. */
  format: z.enum(["online", "in_person"]).default("online"),
  /** In person: the library's PublicPlace ID. Never a free-text address (rule 3). */
  placeId: z.string().optional(),
  /** Free (volunteer) or paid. Left out: what the tutor offers, free first (the panel's default too). */
  sessionType: z.enum(["volunteer", "paid"]).optional(),
  /** Paid: through TierUp (Stripe) or directly between families. */
  payMethod: z.enum(["stripe", "direct"]).optional(),
  /** Direct: "My parent and I understand this payment is between our families" (18+ learners tick it here). */
  directAck: z.boolean().default(false),
});

/**
 * SPEC §8 rule 3: an independent session is online or in person, the tutor must offer that format, and in
 * person must be at an active public place (a library) that the tutor lists. There's no address field at all.
 */
export function assertIndependentLocation(
  tutor: { formats: Format[]; places: { publicPlaceId: string; place: { name: string; active: boolean } }[] },
  input: { format: Format; placeId?: string },
) {
  if (!tutor.formats.includes(input.format)) {
    throw new UserError(input.format === "online" ? "This tutor only meets at a library." : "This tutor only meets online.");
  }
  if (input.format === "online") return { format: "online" as const, locationKind: "online" as const, publicPlaceId: null, location: null };
  const place = tutor.places.find((p) => p.publicPlaceId === input.placeId && p.place.active);
  if (!place) throw new UserError("Pick one of the tutor's libraries.");
  return { format: "in_person" as const, locationKind: "public_place" as const, publicPlaceId: place.publicPlaceId, location: place.place.name };
}

/**
 * Books an independent session, typed and priced only from the tutor's offerings right now (FEATURE_SPEC §8 rules 1–3).
 * - Volunteer: confirmed at once, no charge, no hold; the Meet is created now (afterBooking).
 * - Direct: holds the slot and charges TierUp's $1 booking fee (on TierUp's own Stripe account). Confirmed, with its
 *   Meet and the payment instructions sent to the payer, once the fee is paid. An 18+ learner acknowledges here;
 *   for an under-18 learner the parent acknowledges and pays at /pay/<token>.
 * - Stripe: holds the slot and creates the charge for the price + service fee, as before.
 * Unpaid holds are released by the expire-checkouts job.
 */
export async function startCheckout(learnerId: string, raw: z.input<typeof checkoutSchema>, now = new Date()) {
  const input = checkoutSchema.parse(raw);
  if (!SESSION_LENGTHS.includes(input.durationMin)) throw new UserError("Pick 30 or 60 minutes.");
  const startsAt = new Date(input.startsAt);

  const created = await db.$transaction(async (tx) => {
    // Same per-person locks as school booking, so paid and free bookings can't take one slot twice.
    for (const id of [learnerId, input.tutorId].sort()) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${id}))`;

    const learner = await tx.user.findUniqueOrThrow({ where: { id: learnerId }, include: { paths: true, consent: true } });
    const tutor = await tx.user.findFirst({
      where: { id: input.tutorId, ...independentListedWhere(now) },
      include: { ...tutorInclude, places: { include: { place: true } } },
    });
    if (!tutor) throw new UserError("This tutor isn't available for booking right now.");
    const problem = bookingProblem(learner, tutor);
    if (problem) throw new UserError(problem);
    const where = assertIndependentLocation({ formats: tutor.independentTutor!.formats, places: tutor.places }, input);
    const subject = tutor.independentSubjects.find((s) => s.subjectId === input.subjectId);
    if (!subject) throw new UserError("This tutor doesn't teach that subject.");

    const open = await independentOpenStarts(learnerId, tutor.id, input.durationMin, now, tx);
    if (!open.some((d) => d.getTime() === startsAt.getTime())) throw new UserError("That time was just taken or isn't open any more. Pick another.");

    const ctx = {
      hasInstructions: !!(await tx.directPayInstructions.count({ where: { tutorId: tutor.id, removedAt: null } })),
      stripeConnect: stripeConnectEnabled(),
    };
    const can = bookableOptions(tutor.independentTutor!, ctx);
    const sessionType = input.sessionType ?? (can.volunteer || (!can.stripe && !can.direct) ? "volunteer" : "paid");
    const choice =
      sessionType === "volunteer"
        ? { sessionType: "volunteer" as const }
        : { sessionType: "paid" as const, payMethod: input.payMethod ?? (can.stripe || !can.direct ? ("stripe" as const) : ("direct" as const)) };
    let price;
    try {
      price = priceBooking(tutor.independentTutor!, subject.rateCents, input.durationMin, choice, ctx);
    } catch (err) {
      if (err instanceof BookingNotOffered) throw new UserError(err.message);
      throw err;
    }
    const parentPays = isMinor(learner.birthDate, now);
    // An 18+ learner acknowledges a direct payment when booking; a parent does it on their pay page.
    if (price.payMethod === "direct" && !parentPays && !input.directAck) {
      throw new UserError("Tick the box to confirm you understand this payment is between your families.");
    }

    const thread =
      (await tx.thread.findFirst({ where: { learnerId, tutorId: tutor.id, subjectId: input.subjectId, path: "independent", session: { is: null } } })) ??
      (await tx.thread.create({ data: { learnerId, tutorId: tutor.id, subjectId: input.subjectId, path: "independent" } }));
    const base = {
      threadId: thread.id,
      learnerId,
      tutorId: tutor.id,
      subjectId: input.subjectId,
      startsAt,
      durationMin: input.durationMin,
      ...where,
      path: "independent" as const,
    };

    if (price.sessionType === "volunteer") {
      // The learner's advisory lock is held, so two free bookings at once can't both pass the cap.
      const limit = await freeSessionLimit(learnerId, now, tx);
      if (limit) throw new UserError(limit.message);
      const session = await tx.tutoringSession.create({
        data: { ...base, status: "confirmed", sessionType: "volunteer", payMethod: "none", paymentStatus: "none" },
      });
      return { kind: "volunteer" as const, session, tutorName: displayName(tutor.name), subjectName: subject.subject.name, learner };
    }

    // Direct with no booking fee: nothing to charge. An 18+ learner's booking is confirmed now; an under-18
    // learner's waits for their parent to approve (and acknowledge) from their own link.
    const noFee = price.payMethod === "direct" && price.chargeCents === 0;
    const confirmedNow = noFee && !parentPays;
    const holdMin = parentPays ? PARENT_HOLD_MIN : SELF_PAY_HOLD_MIN;
    const holdExpiresAt = confirmedNow ? null : new Date(Math.min(now.getTime() + holdMin * 60000, startsAt.getTime() - 30 * 60000));
    if (holdExpiresAt && holdExpiresAt.getTime() < now.getTime() + 10 * 60000) {
      throw new UserError(parentPays ? "Pick a time at least an hour away, so your parent has time to approve." : "Pick a later time.");
    }

    const session = await tx.tutoringSession.create({
      data: {
        ...base,
        status: confirmedNow ? "confirmed" : "requested",
        sessionType: "paid",
        payMethod: price.payMethod,
        // Direct: TierUp's money is only the $1 fee (bookingFeeStatus); paymentStatus stays "none", so the payout
        // job never pays out a direct session's price.
        paymentStatus: price.payMethod === "stripe" ? "pending" : "none",
        rateCentsAtBooking: price.rateCentsAtBooking,
        priceCents: price.priceCents,
        serviceFeeCents: price.serviceFeeCents,
        platformFeeCents: price.platformFeeCents,
        bookingFeeCents: price.bookingFeeCents,
        // "pending": the fee is waiting to be paid. No fee: "none" (an under-18 booking then waits for the parent).
        bookingFeeStatus: price.payMethod === "direct" && !noFee ? "pending" : "none",
        ...(price.payMethod === "direct" && !parentPays ? { directAckAt: now, directAckBy: "learner" } : {}),
        holdExpiresAt,
        payToken: parentPays ? randomBytes(24).toString("base64url") : null,
      },
    });
    return {
      kind: "paid" as const,
      session,
      direct: price.payMethod === "direct",
      noFee,
      confirmedNow,
      total: price.chargeCents,
      tutorName: displayName(tutor.name),
      subjectName: subject.subject.name,
      learner,
      receiptEmail: parentPays ? learner.consent!.parentEmail : learner.email,
    };
  });

  if (created.kind === "volunteer") {
    const { session, learner } = created;
    // Online: the one-time Meet is created now, at booking (paid sessions wait for the payment).
    await afterBooking(session.id);
    // Under 18: the parent gets a heads-up. A parent only approves payments, so there's nothing to approve.
    if (isMinor(learner.birthDate, now) && learner.consent) {
      await sendEmailSafely(
        parentVolunteerBookingEmail({
          to: learner.consent.parentEmail,
          studentName: displayName(learner.name),
          tutorName: created.tutorName,
          subject: created.subjectName,
          when: sessionWhenText(session.startsAt, session.durationMin, learner.timeZone ?? DEFAULT_TZ),
          durationMin: session.durationMin,
          where: session.format === "online" ? "Google Meet" : (session.location ?? "A public library"),
        }),
      );
    }
    return { sessionId: session.id, parentPays: false, volunteer: true, confirmed: true };
  }

  const { session } = created;
  if (created.confirmedNow) {
    // No fee and an 18+ learner: booked now. The Meet and the booked emails (with the instructions) go out.
    await afterBooking(session.id);
    return { sessionId: session.id, parentPays: false, volunteer: false, direct: true, confirmed: true };
  }
  if (!created.noFee) try {
    const charge = await (await getPayments()).createCharge({
      sessionId: session.id,
      amountCents: created.total,
      description: created.direct
        ? `TierUp booking fee: ${created.subjectName} with ${created.tutorName} (${session.durationMin} min)`
        : `${created.subjectName} with ${created.tutorName} (${session.durationMin} min)`,
      receiptEmail: created.receiptEmail,
    });
    await db.tutoringSession.update({ where: { id: session.id }, data: created.direct ? { bookingFeeRef: charge.id } : { paymentRef: charge.id } });
  } catch (err) {
    // Never leave a hold without a charge behind.
    await db.tutoringSession.update({
      where: { id: session.id },
      data: { status: "cancelled", paymentStatus: "none", ...(created.direct ? { bookingFeeStatus: "none" as const } : {}), cancelReason: "Payment couldn't start" },
    });
    console.error("Couldn't start the payment", session.id, err);
    throw new UserError("Payments aren't working right now. Please try again in a few minutes.");
  }

  if (session.payToken) {
    await sendEmailSafely(
      parentPaymentEmail({
        to: created.receiptEmail,
        studentName: displayName(created.learner.name),
        tutorName: created.tutorName,
        subjectName: created.subjectName,
        when: sessionWhenText(session.startsAt, session.durationMin, created.learner.timeZone ?? DEFAULT_TZ),
        total: dollars(created.total),
        url: `${appUrl()}/pay/${session.payToken}`,
        direct: created.direct ? { priceText: dollars(session.priceCents!), noFee: created.noFee } : null,
      }),
    );
  }
  return { sessionId: session.id, parentPays: !!session.payToken, volunteer: false, direct: created.direct, confirmed: false };
}

/** The charge this booking is waiting on: the $1 booking fee (direct) or the session payment (Stripe). */
export function chargeRef(s: { payMethod: string; paymentRef: string | null; bookingFeeRef: string | null }) {
  return s.payMethod === "direct" ? s.bookingFeeRef : s.paymentRef;
}

/** A paid booking waiting for its card payment (the fee, for direct). */
function awaitingCharge(s: { status: string; payMethod: string; paymentStatus: string; bookingFeeStatus: string }) {
  return s.status === "requested" && (s.payMethod === "direct" ? s.bookingFeeStatus === "pending" : s.paymentStatus === "pending");
}

export function sessionWhenText(startsAt: Date, durationMin: number, tz: string) {
  const end = new Date(startsAt.getTime() + durationMin * 60000);
  const day = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric" }).format(startsAt);
  const t = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(d).replace(" ", "").toLowerCase();
  return `${day.replace(",", "")} · ${t(startsAt)}–${t(end)}`;
}

/** What the checkout page (learner) or the parent's pay page shows. */
export async function checkoutView(by: { learnerId: string; sessionId: string } | { payToken: string }) {
  const session = await db.tutoringSession.findFirst({
    where: "payToken" in by ? { payToken: by.payToken, path: "independent" } : { id: by.sessionId, learnerId: by.learnerId, path: "independent" },
    include: { tutor: true, subject: true, learner: { include: { consent: true } }, publicPlace: true, review: true },
  });
  if (!session) return null;
  const tz = session.learner.timeZone ?? DEFAULT_TZ;
  const r = session.review;
  return {
    id: session.id,
    status: session.status,
    paymentStatus: session.paymentStatus,
    tutorId: session.tutorId,
    tutorName: displayName(session.tutor.name),
    learnerName: displayName(session.learner.name),
    subjectName: session.subject.name,
    when: sessionWhenText(session.startsAt, session.durationMin, tz),
    durationMin: session.durationMin,
    rateCents: session.rateCentsAtBooking!,
    priceCents: session.priceCents!,
    /** "stripe": the price + service fee by card. "direct": only TierUp's booking fee by card; the price goes to the tutor's family. */
    payMethod: session.payMethod as "stripe" | "direct",
    serviceFeeCents: session.serviceFeeCents ?? 0,
    bookingFeeCents: session.bookingFeeCents ?? 0,
    bookingFeeStatus: session.bookingFeeStatus,
    /** Direct: the payer acknowledged the payment is between the families (required before paying the fee). */
    directAcked: !!session.directAckAt,
    /** Direct with no booking fee, under 18: waiting for the parent to approve (no payment step). */
    awaitingApproval: session.status === "requested" && session.payMethod === "direct" && session.bookingFeeStatus === "none",
    /** What the card is charged now. */
    totalCents: session.payMethod === "direct" ? session.bookingFeeCents! : session.priceCents! + session.serviceFeeCents!,
    holdExpiresAt: session.holdExpiresAt,
    holdUntil: session.holdExpiresAt
      ? new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", hour: "numeric", minute: "2-digit" }).format(session.holdExpiresAt)
      : null,
    parentPays: !!session.payToken,
    parentEmail: session.learner.consent?.parentEmail ?? null,
    awaitingPayment: awaitingCharge(session) && !!chargeRef(session),
    meetUrl: session.status === "confirmed" ? session.meetUrl : null,
    startsAt: session.startsAt,
    threadId: session.threadId,
    /** "Google Meet", or the library's name. */
    where: session.format === "online" ? "Google Meet" : (session.location ?? "A public library"),
    online: session.format === "online",
    place: session.publicPlace ? { name: session.publicPlace.name, directionsUrl: directionsUrl(session.publicPlace) } : null,
    /** In person, once paid: who has checked in (the parent's page shows it, SPEC §5). */
    checkIn: ["confirmed", "completed", "no_show"].includes(session.status) ? checkInState(session, null, tz) : null,
    /** The parent's page only (decision Q5): the review their child posted of this session, as shown on the profile. */
    review:
      "payToken" in by && r
        ? { stars: r.stars, tags: r.tags, comment: r.comment, reviewerLabel: r.reviewerLabel, hidden: r.status === "hidden" || (!!r.comment && r.commentStatus === "hidden") }
        : null,
  };
}

/**
 * The Payment Element needs the charge's client secret; only the payer's page asks for it. A direct booking's fee
 * can't be paid until the payer has acknowledged the payment is between the families (FEATURE_SPEC §3).
 */
export async function clientSecretFor(by: { learnerId: string; sessionId: string } | { payToken: string }) {
  const session = await db.tutoringSession.findFirst({
    where: "payToken" in by ? { payToken: by.payToken } : { id: by.sessionId, learnerId: by.learnerId, payToken: null },
  });
  const ref = session && chargeRef(session);
  if (!session || !ref || !awaitingCharge(session)) return null;
  if (session.payMethod === "direct" && !session.directAckAt) return null;
  return (await getPayments()).chargeClientSecret(ref);
}

/** A parent paying for an under-18 learner's direct booking ticks the acknowledgement on their pay page. */
export async function acknowledgeDirect(payToken: string, now = new Date()) {
  const { count } = await db.tutoringSession.updateMany({
    where: { payToken, payMethod: "direct", status: "requested", directAckAt: null },
    data: { directAckAt: now, directAckBy: "parent" },
  });
  // No booking fee: the parent's approval is the last step, so the booking is confirmed now.
  const approved = await db.tutoringSession.updateMany({
    where: { payToken, payMethod: "direct", status: "requested", bookingFeeStatus: "none", directAckAt: { not: null } },
    data: { status: "confirmed", holdExpiresAt: null },
  });
  if (approved.count) {
    const s = await db.tutoringSession.findUniqueOrThrow({ where: { payToken }, select: { id: true } });
    await afterBooking(s.id);
  }
  return { acknowledged: count > 0, confirmed: approved.count > 0 };
}

/**
 * Applies the charge's real status from Stripe (on return from checkout and from webhooks).
 * A payment that lands after the hold was released is refunded at once.
 */
export async function syncPayment(sessionId: string) {
  const session = await db.tutoringSession.findUnique({ where: { id: sessionId } });
  const ref = session && chargeRef(session);
  if (!session || !ref || session.path !== "independent") return null;
  const direct = session.payMethod === "direct";
  const payments = await getPayments();
  const status = await payments.chargeStatus(ref);

  if (status === "succeeded") {
    // Direct: the $1 fee is TierUp's (paid); the session is confirmed. Stripe: the payment is held until the session happens.
    const { count } = await db.tutoringSession.updateMany({
      where: direct ? { id: sessionId, status: "requested", bookingFeeStatus: "pending" } : { id: sessionId, status: "requested", paymentStatus: "pending" },
      data: direct ? { status: "confirmed", bookingFeeStatus: "paid", holdExpiresAt: null } : { status: "confirmed", paymentStatus: "held", holdExpiresAt: null },
    });
    // Online: the Meet is created now (direct: at booking; Stripe: after payment). Library: no Meet.
    if (count) await afterPayment(sessionId);
    const refunded = direct ? session.bookingFeeStatus === "refunded" : session.paymentStatus === "refunded";
    if (count === 0 && session.status === "cancelled" && !refunded) {
      await payments.refundCharge(ref, { key: `late-${sessionId}` });
      await db.tutoringSession.update({ where: { id: sessionId }, data: direct ? { bookingFeeStatus: "refunded" } : { paymentStatus: "refunded" } });
    }
  } else if (status === "canceled") {
    await db.tutoringSession.updateMany({
      where: { id: sessionId, status: "requested" },
      data: { status: "cancelled", paymentStatus: "none", ...(direct ? { bookingFeeStatus: "none" as const } : {}), cancelReason: "Payment canceled" },
    });
  }
  return status;
}

/** The learner backs out of checkout ("Change"): releases the hold. */
export async function cancelCheckout(learnerId: string, sessionId: string) {
  const session = await db.tutoringSession.findFirst({ where: { id: sessionId, learnerId, status: "requested", path: "independent" } });
  if (!session) return { tutorId: null };
  await releaseHold(session.id, chargeRef(session), "Changed at checkout");
  return { tutorId: session.tutorId };
}

/** Releases an unpaid hold: cancels the charge (unless it just succeeded) and the session. */
export async function releaseHold(sessionId: string, chargeId: string | null, reason: string) {
  if (chargeId) {
    const payments = await getPayments();
    const status = await payments.chargeStatus(chargeId);
    // Paid at the last moment: keep it.
    if (status === "succeeded") return syncPayment(sessionId);
    // Still settling (a slower method): keep holding; the payment webhook decides.
    if (status === "processing") return null;
    await payments.cancelCharge(chargeId);
  }
  await db.tutoringSession.updateMany({
    where: { id: sessionId, status: "requested" },
    data: { status: "cancelled", paymentStatus: "none", cancelReason: reason, cancelledAt: new Date() },
  });
  await db.tutoringSession.updateMany({ where: { id: sessionId, status: "cancelled", bookingFeeStatus: "pending" }, data: { bookingFeeStatus: "none" } });
}

/** Job: unpaid holds past their time are released. */
export async function expireCheckouts(now = new Date()) {
  const stale = await db.tutoringSession.findMany({
    // Waiting for a payment, the booking fee, or (no fee, under 18) the parent's approval.
    where: {
      path: "independent",
      status: "requested",
      holdExpiresAt: { lt: now },
      OR: [{ paymentStatus: "pending" }, { bookingFeeStatus: "pending" }, { payMethod: "direct", bookingFeeStatus: "none" }],
    },
    select: { id: true, paymentRef: true, bookingFeeRef: true, payMethod: true },
  });
  for (const s of stale) await releaseHold(s.id, chargeRef(s), "Payment not completed in time");
  return { released: stale.length };
}
