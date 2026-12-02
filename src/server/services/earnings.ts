import "server-only";
import { checkInState } from "@/server/services/checkin";
import { db } from "@/server/db";
import { getPayments } from "@/server/integrations/payments";
import { instantFeeCents, isPayoutDay, nextPayoutDay, payoutKey, tutorShareCents, type CalendarDay } from "@/server/policies/independent";
import { zonedDate } from "@/lib/time";
import { DEFAULT_TZ } from "@/lib/windows";
import { displayName } from "@/lib/names";
import { sendEmailSafely } from "@/server/email/send";
import { payoutFailedEmail, payoutSentEmail } from "@/server/email/templates";

const appUrl = () => process.env.APP_URL ?? "http://localhost:3000";

// Independent tutors' money (screen 2j). A session's tutor share is "released" (paymentStatus
// captured) when the learner confirms, auto-confirms after 48 h, or cancels late. On each tutor's
// payout day the payout job groups released sessions into one Payout and transfers each share to
// the tutor's (or parent's) Stripe account; Stripe then deposits it in their bank or on their card.

const share = tutorShareCents;
const releasedUnpaid = { path: "independent" as const, paymentStatus: "captured" as const, transferRef: null };

function today(now: Date, tz: string): CalendarDay {
  return zonedDate(now, tz);
}

// ─── Payout job ─────────────────────────────────────────────────────────────

/** Job: on each tutor's payout day, pay out released sessions; retry failed payouts any day. */
export async function runPayouts(now = new Date()) {
  const tutors = await db.independentTutorProfile.findMany({
    where: { payoutsEnabled: true, payoutAccountRef: { not: null } },
    include: { tutor: { select: { timeZone: true } } },
  });
  let paid = 0;
  let failed = 0;
  for (const t of tutors) {
    const day = today(now, t.tutor.timeZone ?? DEFAULT_TZ);
    if (isPayoutDay(t.payoutSchedule, day)) await claimSessions(t.tutorId, payoutKey(day));
    const open = await db.payout.findMany({ where: { tutorId: t.tutorId, status: { in: ["scheduled", "failed"] } } });
    for (const p of open) {
      const ok = await sendPayout(p.id, t.payoutAccountRef!, t.payoutProvider === "debit_instant", now);
      if (ok) paid++;
      else failed++;
    }
  }
  return { paid, failed };
}

/** Creates today's payout (once) and attaches every released, unpaid session to it. */
async function claimSessions(tutorId: string, key: Date) {
  const pending = await db.tutoringSession.count({ where: { tutorId, ...releasedUnpaid, payoutId: null } });
  if (!pending) return;
  await db.$transaction(async (tx) => {
    const existing = await tx.payout.findUnique({ where: { tutorId_periodEnd: { tutorId, periodEnd: key } } });
    // Already paid out today: anything released later waits for the next payout day.
    if (existing?.status === "paid") return;
    const last = await tx.payout.findFirst({ where: { tutorId, periodEnd: { lt: key } }, orderBy: { periodEnd: "desc" } });
    const payout =
      existing ?? (await tx.payout.create({ data: { tutorId, periodStart: last?.periodEnd ?? new Date(0), periodEnd: key, amountCents: 0, status: "scheduled" } }));
    await tx.tutoringSession.updateMany({ where: { tutorId, ...releasedUnpaid, payoutId: null }, data: { payoutId: payout.id } });
  });
}

/** Transfers each session's share (minus the instant fee for debit cards). Safe to retry. */
async function sendPayout(payoutId: string, accountId: string, instant: boolean, now: Date) {
  const payments = await getPayments();
  const before = await db.payout.findUniqueOrThrow({ where: { id: payoutId } });
  const sessions = await db.tutoringSession.findMany({ where: { payoutId } });
  let amount = 0;
  let fees = 0;
  let failure: string | null = null;
  for (const s of sessions) {
    const gross = share(s);
    const fee = instant ? instantFeeCents(gross) : 0;
    if (!s.transferRef) {
      try {
        const ref = await payments.transferShare({ chargeId: s.paymentRef!, destination: accountId, amountCents: gross - fee, group: payoutId, key: `transfer-${s.id}` });
        await db.tutoringSession.update({ where: { id: s.id }, data: { transferRef: ref } });
      } catch (err) {
        console.error(`Transfer failed for session ${s.id}`, err);
        failure = err instanceof Error ? err.message : "Transfer failed";
        continue;
      }
    }
    amount += gross - fee;
    fees += fee;
  }
  if (failure) {
    await db.payout.update({ where: { id: payoutId }, data: { status: "failed", failure, amountCents: amount, feeCents: fees } });
    // Tell them once, not on every retry.
    if (before.status !== "failed") {
      const owed = sessions.reduce((a, s) => a + share(s) - (instant ? instantFeeCents(share(s)) : 0), 0);
      await notifyPayout(before.tutorId, "failed", owed, sessions.length);
    }
    return false;
  }
  await db.payout.update({ where: { id: payoutId }, data: { status: "paid", failure: null, amountCents: amount, feeCents: fees, paidAt: now, providerRef: payoutId } });
  await notifyPayout(before.tutorId, "paid", amount, sessions.length);
  if (instant && amount > 0) {
    try {
      await payments.instantPayout({ accountId, amountCents: amount, key: `instant-${payoutId}` });
    } catch (err) {
      // Stripe's standard payout still delivers it, just not in minutes.
      console.error(`Instant payout failed for ${payoutId}; Stripe will pay it out on the standard schedule`, err);
    }
  }
  return true;
}

/** Payout emails go to the tutor, and to the parent when the parent holds the account (under 18). */
async function notifyPayout(tutorId: string, outcome: "paid" | "failed", amountCents: number, sessions: number) {
  const tutor = await db.user.findUniqueOrThrow({ where: { id: tutorId }, include: { independentTutor: true, consent: true } });
  const p = tutor.independentTutor;
  const destination = `your ${p?.payoutProvider === "debit_instant" ? "debit card" : "bank account"}${p?.payoutLast4 ? ` ••${p.payoutLast4}` : ""}`;
  const amount = `$${(amountCents / 100).toFixed(2)}`;
  const to = [tutor.email, ...(p?.payoutHolder === "parent" && tutor.consent ? [tutor.consent.parentEmail] : [])];
  for (const email of to) {
    const forStudent = email === tutor.email ? undefined : displayName(tutor.name);
    await sendEmailSafely(
      outcome === "paid"
        ? payoutSentEmail({ to: email, amount, sessions, destination, forStudent })
        : payoutFailedEmail({ to: email, amount, url: `${appUrl()}/dashboard/setup/payout` }),
    );
  }
}

// ─── Dashboard (2j) ─────────────────────────────────────────────────────────

export async function earningsView(tutorId: string, now = new Date()) {
  const tutor = await db.user.findUniqueOrThrow({ where: { id: tutorId }, include: { independentTutor: true } });
  const tz = tutor.timeZone ?? DEFAULT_TZ;
  const d = today(now, tz);
  const monthStart = new Date(Date.UTC(d.year, d.month - 1, 1));
  const monthEnd = new Date(Date.UTC(d.year, d.month, 1));
  const p = tutor.independentTutor;

  const [released, held, payouts, todays] = await Promise.all([
    db.tutoringSession.findMany({ where: { tutorId, path: "independent", paymentStatus: "captured", startsAt: { gte: monthStart, lt: monthEnd } } }),
    db.tutoringSession.findMany({ where: { tutorId, path: "independent", paymentStatus: "held", startsAt: { lt: now } } }),
    db.payout.findMany({ where: { tutorId }, include: { _count: { select: { sessions: true } } }, orderBy: { periodEnd: "desc" }, take: 8 }),
    todaySessions(tutorId, tz, now),
  ]);
  const owed = await db.tutoringSession.findMany({
    where: { tutorId, path: "independent", paymentStatus: "captured", transferRef: null },
    select: { priceCents: true, platformFeeCents: true, refundedCents: true },
  });
  const owedCents = owed.reduce((a, s) => a + share(s), 0);
  const next = p ? nextPayoutDay(p.payoutSchedule, d) : null;
  const instant = p?.payoutProvider === "debit_instant";

  return {
    monthLabel: new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" }).format(monthStart),
    earnedCents: released.reduce((a, s) => a + share(s), 0),
    sessionCount: released.length,
    waitingCents: held.reduce((a, s) => a + share(s), 0),
    nextPayout: next
      ? {
          label: new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).format(payoutKey(next)),
          amountCents: owedCents - (instant ? instantFeeCents(owedCents) : 0),
          destination: p?.payoutsEnabled
            ? `${instant ? "Debit card" : "Bank"} ${p.payoutLast4 ? `••${p.payoutLast4}` : ""}`.trim()
            : null,
        }
      : null,
    payouts: payouts.map((x) => ({
      id: x.id,
      date: new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(x.periodEnd),
      sessions: x._count.sessions,
      amountCents: x.amountCents,
      status: x.status,
      failure: x.failure,
    })),
    today: todays,
  };
}

async function todaySessions(tutorId: string, tz: string, now: Date) {
  const d = today(now, tz);
  const sessions = await db.tutoringSession.findMany({
    where: {
      tutorId,
      path: "independent",
      status: "confirmed",
      // A generous UTC window; filtered to the tutor's calendar day below.
      startsAt: { gte: new Date(Date.UTC(d.year, d.month - 1, d.day) - 86400000), lt: new Date(Date.UTC(d.year, d.month - 1, d.day + 2)) },
    },
    include: { learner: { select: { name: true } }, subject: true },
    orderBy: { startsAt: "asc" },
  });
  const time = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" });
  return sessions
    .filter((s) => {
      const sd = zonedDate(s.startsAt, tz);
      return sd.year === d.year && sd.month === d.month && sd.day === d.day;
    })
    .map((s) => ({
      id: s.id,
      threadId: s.threadId,
      time: time.format(s.startsAt),
      learner: displayName(s.learner.name),
      subject: s.subject.name,
      priceCents: s.priceCents ?? 0,
      /** Booked with a volunteer tutor: free (a mode switch never changes a booked session). */
      volunteer: s.sessionType === "volunteer",
      /** Paid directly between families: shown as "direct", never part of earnings or payouts. */
      direct: s.payMethod === "direct",
      meetUrl: s.meetUrl,
      startsAt: s.startsAt,
      durationMin: s.durationMin,
      format: s.format,
      /** Library sessions: where, and check-in instead of a Meet. */
      location: s.location,
      checkIn: checkInState(s, tutorId, tz),
    }));
}

// ─── CSV export ─────────────────────────────────────────────────────────────

const STATUS = { held: "Waiting for confirmation", captured: "Released", disputed: "Under review", refunded: "Refunded" } as const;

/** Independent earnings for a date range, for the tutor's (or family's) tax records. */
export async function earningsCsv(tutorId: string, from: Date, to: Date) {
  const tutor = await db.user.findUniqueOrThrow({ where: { id: tutorId } });
  const tz = tutor.timeZone ?? DEFAULT_TZ;
  const sessions = await db.tutoringSession.findMany({
    where: { tutorId, path: "independent", startsAt: { gte: from, lt: to }, paymentStatus: { in: ["held", "captured", "disputed", "refunded"] } },
    include: { learner: { select: { name: true } }, subject: true, payout: true },
    orderBy: { startsAt: "asc" },
  });
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
  const cell = (v: string | number) => {
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const money = (cents: number) => (cents / 100).toFixed(2);
  const rows = [["Date", "Learner", "Subject", "Minutes", "Session price", "TierUp fee", "You receive", "Status", "Paid out"]];
  for (const s of sessions) {
    const st = s.paymentStatus as keyof typeof STATUS;
    const counted = st === "captured" || st === "held";
    rows.push([
      day.format(s.startsAt),
      displayName(s.learner.name),
      s.subject.name,
      String(s.durationMin),
      money(s.priceCents ?? 0),
      money(s.platformFeeCents ?? 0),
      money(counted ? share(s) : 0),
      STATUS[st],
      s.payout?.status === "paid" && s.payout.paidAt ? day.format(s.payout.paidAt) : "",
    ]);
  }
  return rows.map((r) => r.map(cell).join(",")).join("\n") + "\n";
}
