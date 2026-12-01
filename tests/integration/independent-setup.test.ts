import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Email } from "@/server/email/send";

const sent: Email[] = [];
vi.mock("@/server/email/send", () => ({
  sendEmail: async (e: Email) => void sent.push(e),
  sendEmailSafely: async (e: Email) => void sent.push(e),
}));

import { setPayments } from "@/server/integrations/payments";
import { FakePaymentsProvider } from "@/server/integrations/payments/fake";
import { discoverableIndependentTutor } from "@/server/policies/discoverability";
import { isIndependentDiscoverable } from "@/server/policies/independent";
import { decideConsent } from "@/server/services/consent";
import * as setup from "@/server/services/independent-setup";
import { handlePaymentsEvent } from "@/server/services/stripe-webhooks";
import { db, makeAccount, makeSubjects, resetDb, signUp } from "./helpers";

let fake: FakePaymentsProvider;
beforeEach(async () => {
  sent.length = 0;
  process.env.INDEPENDENT_PATH = "on";
  fake = new FakePaymentsProvider();
  setPayments(fake);
  await resetDb();
});
afterEach(() => {
  delete process.env.INDEPENDENT_PATH;
  setPayments(null);
});
afterAll(() => db.$disconnect());

async function tutor(email: string, birthDate = "2000-01-01", subjects = ["Algebra II", "SAT Math"]) {
  const existing = await db.subject.findMany({ where: { name: { in: subjects } } });
  const ids = existing.length === subjects.length ? existing : await makeSubjects(...subjects);
  const account = await makeAccount(email);
  await signUp(account.id, {
    role: "tutor", path: "independent", firstName: "Indy", lastName: "Tutor", grade: null, birthDate, city: "Austin", region: "TX",
    timeZone: "America/Chicago", subjectKeys: ids.map((s) => s.id), blocks: ["evening"], format: "online",
    ...(birthDate > "2008-12-31" ? { parentEmail: `parent.${email}` } : {}),
  });
  return { id: account.id, subjects: ids };
}

const discoverable = async (id: string) => {
  const [viaQuery, user] = await Promise.all([
    db.user.count({ where: { id, ...discoverableIndependentTutor() } }),
    db.user.findUniqueOrThrow({ where: { id }, include: { paths: true, independentTutor: true, consent: true, tutorStatus: true, tutorProfiles: true } }),
  ]);
  // The query and the pure rule must always agree.
  expect(viaQuery === 1).toBe(isIndependentDiscoverable(user));
  return viaQuery === 1;
};

async function finishEverything(id: string) {
  await setup.saveRates(id, { baseRateCents: 2500 });
  const r = await setup.startPayoutSetup(id, { provider: "stripe_bank", schedule: "weekly" });
  expect("url" in r).toBe(true);
  const acct = (await db.independentTutorProfile.findUniqueOrThrow({ where: { tutorId: id } })).payoutAccountRef!;
  fake.completeOnboarding(acct);
  await setup.syncPayoutAccount(id);
  const { url } = await setup.startIdCheck(id);
  expect(url).toContain("fake_id=");
  const ref = (await db.independentTutorProfile.findUniqueOrThrow({ where: { tutorId: id } })).idVerificationRef!;
  fake.idChecks.set(ref, "verified");
  await setup.syncIdCheck(id);
}

describe("rates (2d)", () => {
  it("saves a whole-dollar base rate and per-subject overrides within range", async () => {
    const t = await tutor("t@gmail.test");
    const [algebra, sat] = t.subjects;
    await expect(setup.saveRates(t.id, { baseRateCents: 2550 })).rejects.toThrow("whole-dollar");
    await expect(setup.saveRates(t.id, { baseRateCents: 900 })).rejects.toThrow("$10–$150");
    await expect(setup.saveRates(t.id, { baseRateCents: 2500, overrides: { other: 3000 } })).rejects.toThrow("isn't one of yours");
    await setup.saveRates(t.id, { baseRateCents: 2500, overrides: { [sat!.id]: 3500, [algebra!.id]: 2500 } });
    const subjects = await db.independentTutorSubject.findMany({ where: { tutorId: t.id } });
    expect(Object.fromEntries(subjects.map((s) => [s.subjectId, s.rateCents]))).toEqual({ [sat!.id]: 3500, [algebra!.id]: null });
  });

  it("shows a typical range only once 5 discoverable tutors teach the subject", async () => {
    const tutors = [];
    for (const [i, rate] of [1500, 1800, 2200, 2500, 3000].entries()) {
      const t = await tutor(`t${i}@gmail.test`);
      await finishEverything(t.id);
      await setup.saveRates(t.id, { baseRateCents: rate });
      tutors.push(t);
    }
    const algebra = tutors[0]!.subjects[0]!.id;
    expect(await setup.typicalRange(algebra)).toEqual([1800, 2500]);
    // Excluding one leaves 4: no hint.
    expect(await setup.typicalRange(algebra, tutors[0]!.id)).toBeNull();
  });
});

describe("discoverability (rule 3)", () => {
  it("needs a rate, payouts, a passed ID check, and isn't paused", async () => {
    const t = await tutor("t@gmail.test");
    expect(await discoverable(t.id)).toBe(false);
    await setup.saveRates(t.id, { baseRateCents: 2500 });
    expect(await discoverable(t.id)).toBe(false);
    await finishEverything(t.id);
    expect(await discoverable(t.id)).toBe(true);
    // Pauses are per path: a school staff pause doesn't hide them here, a Trust & Safety pause does.
    await db.tutorStatus.update({ where: { tutorId: t.id }, data: { paused: true } });
    expect(await discoverable(t.id)).toBe(true);
    await db.tutorStatus.update({ where: { tutorId: t.id }, data: { paused: false, pausedIndependent: true } });
    expect(await discoverable(t.id)).toBe(false);
  });

  it("a payout account Stripe can't pay out to yet doesn't count", async () => {
    const t = await tutor("t@gmail.test");
    await setup.saveRates(t.id, { baseRateCents: 2500 });
    await setup.startPayoutSetup(t.id, { provider: "debit_instant", schedule: "monthly" });
    await setup.syncPayoutAccount(t.id);
    const p = await db.independentTutorProfile.findUniqueOrThrow({ where: { tutorId: t.id } });
    expect(p).toMatchObject({ payoutsEnabled: false, payoutProvider: "debit_instant", payoutSchedule: "monthly", payoutHolder: "tutor" });
    expect(await discoverable(t.id)).toBe(false);
  });

  it("under 18 also needs the parent's approval, and the parent holds the payout account", async () => {
    const t = await tutor("kid@gmail.test", "2009-06-01");
    await setup.saveRates(t.id, { baseRateCents: 2000 });
    const r = await setup.startPayoutSetup(t.id, { provider: "stripe_bank", schedule: "weekly" });
    expect(r).toEqual({ parent: "parent.kid@gmail.test" });
    expect(sent.at(-1)!.subject).toContain("payout account");
    expect((await db.independentTutorProfile.findUniqueOrThrow({ where: { tutorId: t.id } })).payoutAccountRef).toBeNull();

    const consent = await db.parentConsent.findUniqueOrThrow({ where: { studentId: t.id } });
    await expect(setup.startParentPayoutSetup(consent.token)).rejects.toThrow("Approve");
    await decideConsent(consent.token, "approved");
    const url = await setup.startParentPayoutSetup(consent.token);
    expect(url).toContain(`/consent/${consent.token}`);
    const profile = await db.independentTutorProfile.findUniqueOrThrow({ where: { tutorId: t.id } });
    expect(profile.payoutHolder).toBe("parent");
    expect(fake.accounts.get(profile.payoutAccountRef!)!.email).toBe("parent.kid@gmail.test");

    fake.completeOnboarding(profile.payoutAccountRef!, "card", "9999");
    await setup.syncPayoutAccount(t.id);
    const { url: idUrl } = await setup.startIdCheck(t.id);
    fake.idChecks.set(new URL(idUrl).searchParams.get("fake_id")!, "verified");
    await setup.syncIdCheck(t.id);
    expect(await discoverable(t.id)).toBe(true);
    await decideConsent(consent.token, "declined");
    expect(await discoverable(t.id)).toBe(false);
  });
});

describe("Stripe webhooks", () => {
  it("syncs payouts and ID checks, once per event", async () => {
    const t = await tutor("t@gmail.test");
    await setup.startPayoutSetup(t.id, { provider: "stripe_bank", schedule: "weekly" });
    const acct = (await db.independentTutorProfile.findUniqueOrThrow({ where: { tutorId: t.id } })).payoutAccountRef!;
    fake.completeOnboarding(acct, "bank", "4821");

    expect(await handlePaymentsEvent({ id: "evt_1", type: "account.updated", accountId: acct })).toBe("handled");
    expect(await db.independentTutorProfile.findUniqueOrThrow({ where: { tutorId: t.id } })).toMatchObject({ payoutsEnabled: true, payoutLast4: "4821" });
    expect(await handlePaymentsEvent({ id: "evt_1", type: "account.updated", accountId: acct })).toBe("duplicate");

    const { url } = await setup.startIdCheck(t.id);
    const vs = new URL(url).searchParams.get("fake_id")!;
    fake.idChecks.set(vs, "failed");
    await handlePaymentsEvent({ id: "evt_2", type: "identity.updated", sessionId: vs });
    expect((await db.independentTutorProfile.findUniqueOrThrow({ where: { tutorId: t.id } })).idVerificationStatus).toBe("failed");
    expect(await handlePaymentsEvent({ id: "evt_3", type: "ignored", stripeType: "charge.succeeded" })).toBe("ignored");
  });

  it("rejects unsigned webhooks", () => {
    expect(() => fake.parseWebhook("{}", "nope")).toThrow("Bad signature");
  });
});

describe("Meet settings (2f)", () => {
  it("saves the Google email and toggles", async () => {
    const t = await tutor("t@gmail.test");
    await setup.saveMeetSettings(t.id, { googleEmail: "Indy@Gmail.com", addToCalendar: false, lobbyEnabled: true });
    expect(await db.independentTutorProfile.findUniqueOrThrow({ where: { tutorId: t.id } })).toMatchObject({
      googleAccountEmail: "indy@gmail.com", googleConnected: true, addToCalendar: false, lobbyEnabled: true,
    });
  });

  it("is only for independent tutors", async () => {
    const account = await makeAccount("x@gmail.test");
    await expect(setup.saveRates(account.id, { baseRateCents: 2500 })).rejects.toThrow("independent tutors");
  });
});
