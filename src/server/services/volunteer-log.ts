import "server-only";
import { randomInt } from "node:crypto";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { db } from "@/server/db";
import { UserError } from "@/server/errors";
import { schoolYear } from "@/server/services/hours";
import { DEFAULT_TZ } from "@/lib/windows";

// The volunteer-hours log of an independent volunteer tutor (FEATURE_SPEC §1 "Volunteer-hours log").
// - Hours exist only as VolunteerHourEntry rows (learner-confirmed, auto by attendance, or Trust & Safety).
// - Never "service hours": those are teacher-signed, on the school path only.
// - The PDF shows learner initials only (rule 5). Each download records a VolunteerLogExport with a verify
//   code; /verify/<code> shows the tutor, the period and the snapshot totals, never learner details.
// - No PDFs are stored (no user files): the export row is the record.

const appUrl = () => process.env.APP_URL ?? "http://localhost:3000";

/** "Rosa Lopez" → "R. L.": the only learner detail on a volunteer log. */
export function initials(name: string | null | undefined): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return parts
    .slice(0, 2)
    .map((p) => `${p[0]!.toUpperCase()}.`)
    .join(" ");
}

/** Unambiguous code: no 0/O, 1/I/L. "TU-7KQ4-M9XW". */
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export function newVerifyCode(): string {
  const pick = () => Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  return `TU-${pick()}-${pick()}`;
}

/** 90 → "1.5", 45 → "0.75", 120 → "2". */
export const hoursText = (minutes: number) => String(Math.round((minutes / 60) * 100) / 100);

type Row = { status: "confirmed" | "waiting" | "review" };

/** Dashboard card (wireframe 2p): confirmed hours this school year, and the completed sessions. */
export async function volunteerLogView(tutorId: string, now = new Date()) {
  const year = schoolYear(now);
  const sessions = await db.tutoringSession.findMany({
    where: {
      tutorId,
      path: "independent",
      sessionType: "volunteer",
      startsAt: { gte: year.start, lt: now },
      status: { in: ["confirmed", "completed", "no_show"] },
    },
    include: { volunteerHour: true, subject: true, learner: { select: { name: true } } },
    orderBy: { startsAt: "desc" },
  });
  const tz = (await db.user.findUnique({ where: { id: tutorId }, select: { timeZone: true } }))?.timeZone ?? DEFAULT_TZ;
  const day = new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric" });
  const ended = sessions.filter((s) => s.startsAt.getTime() + s.durationMin * 60000 <= now.getTime());
  const confirmedMinutes = ended.reduce((a, s) => a + (s.volunteerHour?.minutes ?? 0), 0);
  return {
    yearLabel: year.label,
    confirmedMinutes,
    hoursText: hoursText(confirmedMinutes),
    sessions: ended.slice(0, 8).map((s) => {
      const status: Row["status"] = s.volunteerHour ? "confirmed" : s.confirmation === "no_show" || s.confirmation === "problem" ? "review" : "waiting";
      return {
        id: s.id,
        threadId: s.threadId,
        label: `${day.format(s.startsAt)} · ${s.subject.name} · ${s.durationMin} min`,
        status,
        statusText: { confirmed: "Confirmed", waiting: "Waiting for learner", review: "Under review" }[status],
      };
    }),
  };
}

const ymd = (d: Date, tz: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

/**
 * "Download log (PDF)": records a VolunteerLogExport (with its verify code and snapshot totals) and returns
 * the PDF. The period defaults to the current school year.
 */
export async function exportVolunteerLog(tutorId: string, period?: { from: Date; to: Date }, now = new Date()) {
  const tutor = await db.user.findUniqueOrThrow({ where: { id: tutorId }, include: { independentTutor: true } });
  if (!tutor.independentTutor) throw new UserError("This is for independent tutors.");
  const year = schoolYear(now);
  const from = period?.from ?? year.start;
  const to = period?.to ?? (year.end < now ? year.end : now);
  if (!(from < to)) throw new UserError("Pick a period that ends after it starts.");

  const entries = await db.volunteerHourEntry.findMany({
    where: { tutorId, session: { startsAt: { gte: from, lt: to } } },
    include: { session: { include: { subject: true, learner: { select: { name: true } } } } },
    orderBy: { session: { startsAt: "asc" } },
  });
  const totalMinutes = entries.reduce((a, e) => a + e.minutes, 0);

  let exp;
  for (let attempt = 0; ; attempt++) {
    try {
      exp = await db.volunteerLogExport.create({
        data: { tutorId, periodStart: from, periodEnd: to, totalMinutes, sessionCount: entries.length, verifyCode: newVerifyCode(), createdAt: now },
      });
      break;
    } catch (err) {
      if (attempt >= 4) throw err; // A code collision is astronomically unlikely; retry a few times anyway.
    }
  }

  const tz = tutor.timeZone ?? DEFAULT_TZ;
  const rows = entries.map((e) => ({
    date: ymd(e.session.startsAt, tz),
    subject: e.session.subject.name,
    minutes: e.minutes,
    where: e.session.format === "online" ? "Online" : "Library",
    learner: initials(e.session.learner.name),
  }));
  const pdf = await volunteerLogPdf({
    tutorName: tutor.name ?? "TierUp tutor",
    period: `${ymd(from, tz)} to ${ymd(new Date(to.getTime() - 1), tz)}`,
    rows,
    totalMinutes,
    verifyCode: exp.verifyCode,
    verifyUrl: `${appUrl()}/verify/${exp.verifyCode}`,
    issued: ymd(now, tz),
  });
  return { pdf, code: exp.verifyCode, fileName: `tierup-volunteer-log-${ymd(from, tz)}-to-${ymd(new Date(to.getTime() - 1), tz)}.pdf` };
}

export async function volunteerLogPdf(d: {
  tutorName: string;
  period: string;
  rows: { date: string; subject: string; minutes: number; where: string; learner: string }[];
  totalMinutes: number;
  verifyCode: string;
  verifyUrl: string;
  issued: string;
}): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Volunteer log - ${d.tutorName}`);
  pdf.setProducer("TierUp");
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.23, 0.14, 0.08);
  const muted = rgb(0.39, 0.33, 0.29);
  const pink = rgb(0.85, 0.33, 0.67);
  // Standard fonts are WinAnsi only; replace anything they can't draw.
  const safe = (s: string) => s.replace(/[–—]/g, "-").replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");

  const cols = [
    { title: "Date", x: 50 },
    { title: "Subject", x: 140 },
    { title: "Duration", x: 320 },
    { title: "Where", x: 400 },
    { title: "Learner", x: 480 },
  ];
  let page = pdf.addPage([612, 792]);
  let y = 742;
  const header = () => {
    page.drawText("TierUp", { x: 50, y, size: 18, font: bold, color: ink });
    page.drawText("Team Up, TierUp", { x: 118, y: y + 1, size: 9, font, color: pink });
    y -= 30;
    page.drawText(safe(`Volunteer tutoring log - ${d.tutorName}`), { x: 50, y, size: 14, font: bold, color: ink });
    y -= 18;
    page.drawText(safe(`Period: ${d.period} · Independent path · Volunteer tutor`), { x: 50, y, size: 10, font, color: muted });
    y -= 28;
    for (const c of cols) page.drawText(c.title.toUpperCase(), { x: c.x, y, size: 8, font: bold, color: muted });
    y -= 6;
    page.drawLine({ start: { x: 50, y }, end: { x: 562, y }, thickness: 0.5, color: muted });
    y -= 14;
  };
  header();
  if (d.rows.length === 0) {
    page.drawText("No confirmed volunteer sessions in this period.", { x: 50, y, size: 9, font, color: muted });
    y -= 16;
  }
  for (const r of d.rows) {
    if (y < 110) {
      page = pdf.addPage([612, 792]);
      y = 742;
      header();
    }
    const values = [r.date, r.subject, `${r.minutes} min`, r.where, r.learner];
    values.forEach((v, i) => page.drawText(safe(v).slice(0, i === 1 ? 32 : 18), { x: cols[i]!.x, y, size: 9, font, color: ink }));
    y -= 16;
  }
  y -= 10;
  page.drawLine({ start: { x: 50, y: y + 6 }, end: { x: 562, y: y + 6 }, thickness: 0.5, color: muted });
  page.drawText(safe(`Total: ${hoursText(d.totalMinutes)} hours (${d.rows.length} session${d.rows.length === 1 ? "" : "s"})`), {
    x: 50,
    y: y - 10,
    size: 11,
    font: bold,
    color: ink,
  });
  page.drawText(safe(`Verify this log: ${d.verifyUrl}  (code ${d.verifyCode})`), { x: 50, y: y - 30, size: 9, font, color: ink });
  page.drawText(safe(`Issued by TierUp on ${d.issued}. Confirmed by learners. Not signed by a school.`), { x: 50, y: y - 46, size: 8, font, color: muted });
  page.drawText("Learners are shown by their initials only.", { x: 50, y: y - 58, size: 8, font, color: muted });
  return pdf.save();
}

/** /verify/<code>: the tutor's name, the period and the snapshot totals. Never learner details (rule 5). */
export async function verifyVolunteerLog(code: string) {
  const normalized = code.trim().toUpperCase();
  if (!/^TU-[2-9A-Z]{4}-[2-9A-Z]{4}$/.test(normalized)) return null;
  const exp = await db.volunteerLogExport.findUnique({
    where: { verifyCode: normalized },
    include: { tutor: { select: { name: true, timeZone: true } } },
  });
  if (!exp) return null;
  const tz = exp.tutor.timeZone ?? DEFAULT_TZ;
  return {
    code: exp.verifyCode,
    tutorName: exp.tutor.name ?? "TierUp tutor",
    periodStart: ymd(exp.periodStart, tz),
    periodEnd: ymd(new Date(exp.periodEnd.getTime() - 1), tz),
    hoursText: hoursText(exp.totalMinutes),
    totalMinutes: exp.totalMinutes,
    sessionCount: exp.sessionCount,
    issued: ymd(exp.createdAt, tz),
  };
}
