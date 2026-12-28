import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertIndependentSignIn, gmailFor, markGoogleEmailVerified, recordGoogleEmail, signInDecision, withoutTokens } from "@/server/services/sign-in";
import { completeOnboarding } from "@/server/services/onboarding";
import { db, linkGmail, makeAccount, makeSubjects, resetDb } from "./helpers";

// Sign-in by path (PLAN.md §5b): the independent path signs in with Google, using a Gmail address; the school path
// keeps the email link and Google.

beforeEach(async () => {
  process.env.INDEPENDENT_PATH = "on";
  await resetDb();
});
afterEach(() => {
  delete process.env.INDEPENDENT_PATH;
});
afterAll(() => db.$disconnect());

/** An account on `path`, with an email-link (no Google) sign-up. */
async function onPath(email: string, path: "school" | "independent") {
  const u = await makeAccount(email);
  await db.pathProfile.create({ data: { userId: u.id, role: "learner", path } });
  return u;
}

describe("the email link", () => {
  it("works for school accounts and new people, and is turned away for independent accounts", async () => {
    await onPath("lea@lincoln-hs.org", "school");
    await onPath("tay@yahoo.com", "independent");
    expect(await signInDecision({ provider: "email", email: "lea@lincoln-hs.org" })).toBe(true);
    expect(await signInDecision({ provider: "email", email: "new.person@yahoo.com" })).toBe(true);
    expect(await signInDecision({ provider: "email", email: "Tay@Yahoo.com" })).toBe("/login?error=use_google");
  });
});

describe("Google", () => {
  it("needs an address Google has verified", async () => {
    expect(await signInDecision({ provider: "google", email: "x@gmail.com", providerAccountId: "g1", emailVerified: false })).toBe(
      "/login?error=google_unverified",
    );
  });

  it("an independent account signs in with its Gmail login, not with a school Google login", async () => {
    const u = await onPath("maya@lincoln-hs.org", "independent");
    await linkGmail(u.id, "maya.r@gmail.com");
    expect(await signInDecision({ provider: "google", email: "maya.r@gmail.com", providerAccountId: `g-${u.id}`, emailVerified: true })).toBe(true);
    // A Google Workspace login with the account's school address would sign into the same account: refused.
    expect(await signInDecision({ provider: "google", email: "maya@lincoln-hs.org", providerAccountId: "g-school", emailVerified: true })).toBe(
      "/login?error=use_gmail",
    );
  });

  it("school accounts and new people can use any Google account", async () => {
    await onPath("lea@lincoln-hs.org", "school");
    expect(await signInDecision({ provider: "google", email: "lea@lincoln-hs.org", providerAccountId: "g-lea", emailVerified: true })).toBe(true);
    expect(await signInDecision({ provider: "google", email: "new@fcps.edu", providerAccountId: "g-new", emailVerified: true })).toBe(true);
  });

  it("keeps which address the login uses, and never Google's tokens", async () => {
    const u = await makeAccount("tay@yahoo.com");
    await db.account.create({ data: { userId: u.id, type: "oidc", provider: "google", providerAccountId: "g-tay" } });
    expect(await gmailFor(u.id)).toBeNull();
    await recordGoogleEmail("g-tay", "Tay.W@Gmail.com");
    expect(await gmailFor(u.id)).toBe("tay.w@gmail.com");

    const stripped = withoutTokens({ provider: "google", providerAccountId: "g", type: "oidc", access_token: "a", refresh_token: "r", id_token: "i", scope: "openid email profile" });
    expect(stripped).toMatchObject({ provider: "google", providerAccountId: "g", access_token: undefined, refresh_token: undefined, id_token: undefined, scope: undefined });
  });
});

describe("Google sign-ups count as a verified email (needed for /admin)", () => {
  it("marks the account verified only when Google confirmed this same address, and never changes an earlier date", async () => {
    const u = await db.user.create({ data: { email: "mojo@gmail.com" } });
    const at = new Date("2026-12-27T15:00:00Z");
    await markGoogleEmailVerified(u.id, "Mojo@Gmail.com", false, at);
    await markGoogleEmailVerified(u.id, "other@gmail.com", true, at);
    expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).emailVerified).toBeNull();
    await markGoogleEmailVerified(u.id, "Mojo@Gmail.com", true, at);
    expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).emailVerified).toEqual(at);
    await markGoogleEmailVerified(u.id, "mojo@gmail.com", true, new Date("2027-01-01T00:00:00Z"));
    expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).emailVerified).toEqual(at);
  });
});

describe("choosing the independent path", () => {
  it("is refused at sign-up without a Gmail Google login, and allowed with one", async () => {
    const [algebra] = await makeSubjects("Algebra II");
    const u = await makeAccount("tay@yahoo.com");
    const input = {
      role: "learner" as const, path: "independent" as const, firstName: "Tay", lastName: "Wu", grade: 11, birthDate: "2000-01-01", city: "Vienna",
      region: "VA" as const, timeZone: "America/New_York", subjectKeys: [algebra!.id], blocks: ["evening" as const], format: "online" as const, meet: "online" as const,
    };
    await expect(assertIndependentSignIn(u.id)).rejects.toThrow("Google sign-in with a Gmail address");
    await expect(completeOnboarding(u.id, input)).rejects.toThrow("Google sign-in with a Gmail address");
    await linkGmail(u.id, "tay.w@gmail.com");
    await completeOnboarding(u.id, input);
    expect(await db.pathProfile.count({ where: { userId: u.id, path: "independent" } })).toBe(1);
  });
});
