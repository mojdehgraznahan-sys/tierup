// Volunteer tutors: onboarding as a volunteer, the dashboard log, the PDF (learner initials only) and the
// public verify code (FEATURE_SPEC §1 "Volunteer-hours log", §3 rule 5).
import { inflateSync } from "node:zlib";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Email } from "@/server/email/send";

vi.mock("@/server/email/send", () => ({ sendEmail: async () => {}, sendEmailSafely: async (_e: Email) => {} }));

import { setMeetProvider } from "@/server/integrations/meet";
import { FakeMeetProvider } from "@/server/integrations/meet/fake";
import { setPayments } from "@/server/integrations/payments";
import { FakePaymentsProvider } from "@/server/integrations/payments/fake";
import { exportVolunteerLog, initials, newVerifyCode, verifyVolunteerLog, volunteerLogView } from "@/server/services/volunteer-log";
import { setupView } from "@/server/services/independent-setup";
import { db, makeAccount, makeSubjects, profileCreate, resetDb, signUp } from "./helpers";

const NOW = new Date("2026-12-01T12:00:00Z");
const DAY = 86400000;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  process.env.INDEPENDENT_PATH = "on";
  setPayments(new FakePaymentsProvider());
  setMeetProvider(new FakeMeetProvider());
  await resetDb();
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.INDEPENDENT_PATH;
  setPayments(null);
  setMeetProvider(null);
});
afterAll(() => db.$disconnect());

/** All text drawn in a pdf-lib PDF: inflate the content streams and decode the hex strings. */
function pdfText(bytes: Uint8Array): string {
  const raw = Buffer.from(bytes);
  const out: string[] = [];
  let at = 0;
  for (;;) {
    const start = raw.indexOf("stream", at);
    if (start < 0) break;
    const dataStart = raw[start + 6] === 0x0d ? start + 8 : start + 7;
    const end = raw.indexOf("endstream", dataStart);
    try {
      const text = inflateSync(raw.subarray(dataStart, end)).toString("latin1");
      for (const m of text.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)) out.push(Buffer.from(m[1]!, "hex").toString("latin1"));
    } catch {
      // Not a Flate stream (fonts etc.).
    }
    at = end + 9;
  }
  return out.join("\n");
}

async function volunteerWithSessions() {
  const [spanish] = await makeSubjects("Spanish");
  const tutor = await db.user.create({
    data: {
      email: "rosa@gmail.test", name: "Rosa Lopez", roles: ["tutor"], onboardedAt: NOW, timeZone: "America/New_York",
      paths: { create: { role: "tutor", path: "independent" } }, tutorStatus: { create: {} }, tutorProfiles: { create: profileCreate("independent") },
      independentTutor: { create: { volunteerOn: true, idVerificationStatus: "verified" } },
    },
  });
  const learner = await db.user.create({ data: { email: "taylor@gmail.test", name: "Taylor Whitfield", roles: ["learner"], onboardedAt: NOW } });
  const make = async (daysAgo: number, minutes: number, confirmed: boolean, format: "online" | "in_person" = "online") => {
    const thread = await db.thread.create({ data: { learnerId: learner.id, tutorId: tutor.id, subjectId: spanish!.id, path: "independent" } });
    const s = await db.tutoringSession.create({
      data: {
        threadId: thread.id, learnerId: learner.id, tutorId: tutor.id, subjectId: spanish!.id, path: "independent", sessionType: "volunteer",
        startsAt: new Date(NOW.getTime() - daysAgo * DAY), durationMin: minutes, format, status: confirmed ? "completed" : "confirmed",
        ...(format === "in_person" ? { location: "Oakton Library", locationKind: "public_place" as const } : {}),
      },
    });
    if (confirmed) {
      await db.volunteerHourEntry.create({ data: { tutorId: tutor.id, sessionId: s.id, minutes, source: "learner_confirmed", confirmedAt: s.startsAt } });
    }
    return s;
  };
  await make(10, 60, true);
  await make(6, 30, true, "in_person");
  await make(2, 60, false);
  // Last school year: not in this year's log.
  await make(200, 60, true);
  return { tutor, learner };
}

describe("onboarding as a volunteer", () => {
  it("needs no rate and no payout choice, and lands on a checklist with only TierUp's approval", async () => {
    const [s] = await makeSubjects("Biology");
    const account = await makeAccount("vol@gmail.test");
    const r = await signUp(account.id, {
      role: "tutor", path: "independent", volunteerOn: true, firstName: "Vee", lastName: "Volunteer", grade: null, birthDate: "2000-01-01",
      city: "Fairfax", region: "VA", timeZone: "America/New_York", subjectKeys: [s!.id], blocks: ["evening"], format: "online",
    });
    expect(r.toast).toBe("Profile saved as a volunteer. Next: approval by TierUp");
    expect(await db.independentTutorProfile.findUniqueOrThrow({ where: { tutorId: account.id } })).toMatchObject({ volunteerOn: true, paidOn: false, baseRateCents: null });
    expect((await setupView(account.id)).steps.map((x) => x.key)).toEqual(["profile", "id"]);
  });

  it("still requires a valid rate to tutor for pay", async () => {
    const [s] = await makeSubjects("Biology");
    const account = await makeAccount("paid@gmail.test");
    const input = {
      role: "tutor" as const, path: "independent" as const, firstName: "Pat", lastName: "Paid", grade: null, birthDate: "2000-01-01",
      city: "Fairfax", region: "VA" as const, timeZone: "America/New_York", subjectKeys: [s!.id], blocks: ["evening" as const], format: "online" as const,
    };
    await expect(signUp(account.id, { ...input, paidOn: true, rateCents: 500 })).rejects.toThrow("Rates are $10");
  });
});

describe("the volunteer log", () => {
  it("dashboard: confirmed hours this school year and the completed sessions", async () => {
    const { tutor } = await volunteerWithSessions();
    const v = await volunteerLogView(tutor.id, NOW);
    expect(v).toMatchObject({ yearLabel: "2026–27", confirmedMinutes: 90, hoursText: "1.5" });
    expect(v.sessions.map((s) => s.statusText)).toEqual(["Waiting for learner", "Confirmed", "Confirmed"]);
  });

  it("PDF: one line per confirmed session with learner initials only, the total, footer and verify code", async () => {
    const { tutor } = await volunteerWithSessions();
    const { pdf, code } = await exportVolunteerLog(tutor.id, undefined, NOW);
    const text = pdfText(pdf);
    expect(text).toContain("Volunteer tutoring log - Rosa Lopez");
    expect(text).toContain("T. W.");
    expect(text).not.toMatch(/Taylor|Whitfield/);
    expect(text).toContain("Online");
    expect(text).toContain("Library");
    expect(text).toContain("Total: 1.5 hours (2 sessions)");
    expect(text).toContain("Issued by TierUp on 2026-12-01. Confirmed by learners. Not signed by a school.");
    expect(text).toContain(`/verify/${code}`);
    expect(text).not.toMatch(/service hours/i);
  });

  it("verify code: the tutor, the period and the snapshot totals, never learner details", async () => {
    const { tutor } = await volunteerWithSessions();
    const { code } = await exportVolunteerLog(tutor.id, undefined, NOW);
    const v = await verifyVolunteerLog(code.toLowerCase());
    expect(v).toEqual({
      code, tutorName: "Rosa Lopez", periodStart: "2026-08-01", periodEnd: "2026-12-01", hoursText: "1.5", totalMinutes: 90, sessionCount: 2, issued: "2026-12-01",
    });
    expect(JSON.stringify(v)).not.toMatch(/Taylor|T\. W\./);
    // A snapshot: hours confirmed later don't change an issued log.
    const late = await db.tutoringSession.findFirstOrThrow({ where: { tutorId: tutor.id, volunteerHour: { is: null } } });
    await db.volunteerHourEntry.create({ data: { tutorId: tutor.id, sessionId: late.id, minutes: 60, source: "learner_confirmed", confirmedAt: NOW } });
    expect((await verifyVolunteerLog(code))!.totalMinutes).toBe(90);
    expect(await verifyVolunteerLog("TU-AAAA-AAAA")).toBeNull();
    expect(await verifyVolunteerLog("not a code")).toBeNull();
  });

  it("codes use an unambiguous alphabet, and initials never show more than two letters", () => {
    for (let i = 0; i < 50; i++) expect(newVerifyCode()).toMatch(/^TU-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);
    expect(initials("taylor anne whitfield")).toBe("T. A.");
    expect(initials(null)).toBe("?");
  });
});
