import "server-only";
import { z } from "zod";
import { db } from "@/server/db";
import { UserError } from "@/server/errors";
import { decrypt, encrypt } from "@/server/crypto";
import { isMinor } from "@/server/policies/independent";

// Direct-payment instructions (FEATURE_SPEC §4 and §8 rule 5): how a learner's family pays a tutor's family
// directly ("Venmo @parent-name", "Zelle", "cash at the session"). A structured field, the only allowed route:
// - Written by the tutor's parent (under 18, from the consent link; decided 2026-12-02) or the tutor (18+).
// - Read only by: the tutor's parent / the 18+ tutor; the payer of a confirmed direct booking with this tutor (the
//   learner's parent at /pay/<token>, or an 18+ learner); the booking email; Trust & Safety.
//   Never the under-18 learner, never on the profile, never in chat. Every read is logged.
// - Encrypted at rest (crypto.ts).

export const instructionsSchema = z
  .string()
  .trim()
  .min(3, "Add how families can pay you, e.g. Venmo @parent-name, Zelle, or cash at the session.")
  .max(300, "Keep it under 300 characters.");

export type InstructionsWriter = { kind: "parent"; consentToken: string } | { kind: "tutor"; userId: string };

/** Saves (or replaces) a tutor's payment instructions. Clears a Trust & Safety removal. */
export async function savePayInstructions(by: InstructionsWriter, raw: string) {
  const text = instructionsSchema.parse(raw);
  let tutorId: string;
  let email: string;
  if (by.kind === "parent") {
    const consent = await db.parentConsent.findUnique({ where: { token: by.consentToken }, include: { student: { include: { independentTutor: true } } } });
    if (!consent || consent.status === "declined") throw new UserError("This link isn't valid.");
    if (!consent.student.independentTutor) throw new UserError("Your child isn't an independent tutor.");
    tutorId = consent.studentId;
    email = consent.parentEmail;
  } else {
    const tutor = await db.user.findUniqueOrThrow({ where: { id: by.userId }, include: { independentTutor: true } });
    if (!tutor.independentTutor) throw new UserError("This is for independent tutors.");
    if (isMinor(tutor.birthDate)) throw new UserError("Your parent or guardian adds these, from their consent email.");
    tutorId = tutor.id;
    email = tutor.email;
  }
  const ciphertext = encrypt(text);
  await db.directPayInstructions.upsert({
    where: { tutorId },
    create: { tutorId, ciphertext, setBy: by.kind, setByEmail: email },
    update: { ciphertext, setBy: by.kind, setByEmail: email, removedAt: null },
  });
  return { toast: "Payment instructions saved" };
}

/** Direct payment can be offered: instructions are on file and weren't removed by Trust & Safety. */
export async function hasPayInstructions(tutorId: string): Promise<boolean> {
  return (await db.directPayInstructions.count({ where: { tutorId, removedAt: null } })) > 0;
}

/** The same, for many tutors at once (browse, match). */
export async function tutorsWithInstructions(tutorIds: string[]): Promise<Set<string>> {
  const rows = await db.directPayInstructions.findMany({ where: { tutorId: { in: tutorIds }, removedAt: null }, select: { tutorId: true } });
  return new Set(rows.map((r) => r.tutorId));
}

export type InstructionsReader =
  | { kind: "tutor_parent"; consentToken: string }
  | { kind: "tutor"; userId: string }
  /** The parent paying for an under-18 learner's direct booking (their /pay/<token> page). */
  | { kind: "learner_parent"; payToken: string }
  /** An 18+ learner, on their own confirmed direct booking. */
  | { kind: "learner"; userId: string; sessionId: string }
  /** The confirmation email for a confirmed direct booking (sent to the payer). */
  | { kind: "email"; sessionId: string }
  | { kind: "trust_safety"; actor: { id: string; roles: string[] } };

const BOOKED = ["confirmed", "completed", "no_show"] as const;

/**
 * FEATURE_SPEC §8 rule 5: the instructions for `tutorId`, if this reader may see them; null when there are none
 * (or Trust & Safety removed them). Throws when the reader isn't allowed. Every successful read is logged.
 */
export async function readPayInstructions(reader: InstructionsReader, tutorId: string): Promise<{ text: string | null; removed: boolean }> {
  let ref: string;
  let sessionId: string | null = null;
  const deny = () => {
    throw new UserError("You can't see these payment instructions.");
  };

  switch (reader.kind) {
    case "tutor_parent": {
      const consent = await db.parentConsent.findUnique({ where: { token: reader.consentToken } });
      if (!consent || consent.studentId !== tutorId || consent.status === "declined") deny();
      ref = consent!.id;
      break;
    }
    case "tutor": {
      const tutor = await db.user.findUnique({ where: { id: reader.userId } });
      if (!tutor || tutor.id !== tutorId || isMinor(tutor.birthDate)) deny();
      ref = tutor!.id;
      break;
    }
    case "learner_parent": {
      const s = await db.tutoringSession.findUnique({ where: { payToken: reader.payToken } });
      if (!s || s.tutorId !== tutorId || s.payMethod !== "direct" || !BOOKED.includes(s.status as (typeof BOOKED)[number])) deny();
      ref = `pay:${s!.id}`;
      sessionId = s!.id;
      break;
    }
    case "learner": {
      const s = await db.tutoringSession.findUnique({ where: { id: reader.sessionId }, include: { learner: true } });
      if (
        !s ||
        s.learnerId !== reader.userId ||
        s.tutorId !== tutorId ||
        s.payMethod !== "direct" ||
        s.payToken ||
        isMinor(s.learner.birthDate) ||
        !BOOKED.includes(s.status as (typeof BOOKED)[number])
      ) {
        deny();
      }
      ref = reader.userId;
      sessionId = s!.id;
      break;
    }
    case "email": {
      const s = await db.tutoringSession.findUnique({ where: { id: reader.sessionId } });
      if (!s || s.tutorId !== tutorId || s.payMethod !== "direct" || !BOOKED.includes(s.status as (typeof BOOKED)[number])) deny();
      ref = `email:${s!.id}`;
      sessionId = s!.id;
      break;
    }
    case "trust_safety": {
      if (!reader.actor.roles.includes("trust_safety")) deny();
      ref = reader.actor.id;
      break;
    }
  }

  const row = await db.directPayInstructions.findUnique({ where: { tutorId } });
  await db.payInstructionsRead.create({ data: { tutorId, sessionId, reader: reader.kind, readerRef: ref! } });
  if (!row) return { text: null, removed: false };
  if (row.removedAt) return { text: null, removed: true };
  return { text: decrypt(row.ciphertext), removed: false };
}

/** Trust & Safety removes a tutor's instructions: direct payment stops for new bookings until new ones are added. */
export async function removePayInstructions(actor: { id: string; roles: string[] }, tutorId: string, now = new Date()) {
  if (!actor.roles.includes("trust_safety")) throw new UserError("Trust & Safety only.");
  const { count } = await db.directPayInstructions.updateMany({ where: { tutorId, removedAt: null }, data: { removedAt: now } });
  if (count === 0) throw new UserError("There are no payment instructions to remove.");
  return { toast: "Payment instructions removed. Direct payment is off until new ones are added." };
}
