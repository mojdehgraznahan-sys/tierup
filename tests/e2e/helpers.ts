import { randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { E2E_DB } from "./db-url";

/** The e2e database (demo-seeded by global-setup.ts). */
export const db = new PrismaClient({ datasources: { db: { url: E2E_DB } } });

/** Demo users from prisma/seed (NEXT-STEPS.md › Working notes). */
export const USERS = {
  alex: "alex.p@lincoln-hs.test", // learner, both paths (under 18)
  maya: "maya.r@lincoln-hs.test", // tutor, both paths
  ortiz: "ms.ortiz@lincoln-hs.test", // school staff
  arun: "arun.k@independent.test", // independent tutor (Oakton Library + online)
  taylor: "taylor.w@independent.test", // independent learner (under 18)
  safety: "safety@tierup.test", // Trust & Safety
} as const;

/**
 * Signs `page` in as the user with this email, the way Auth.js would after a magic link: a database session
 * plus its cookie. Creates the account (not onboarded) when it doesn't exist yet. `gmail` also links a Gmail Google login.
 */
export async function signIn(page: Page, baseURL: string | undefined, email: string, opts: { gmail?: string } = {}) {
  const user = (await db.user.findUnique({ where: { email } })) ?? (await db.user.create({ data: { email, emailVerified: new Date() } }));
  // A linked Gmail Google login, as "Continue with Google" leaves it (tests can't drive Google's real sign-in page).
  // The independent path needs one (PLAN.md §5b).
  if (opts.gmail) {
    await db.account.upsert({
      where: { provider_providerAccountId: { provider: "google", providerAccountId: `g-${user.id}` } },
      create: { userId: user.id, type: "oidc", provider: "google", providerAccountId: `g-${user.id}`, email: opts.gmail },
      update: { email: opts.gmail },
    });
  }
  const sessionToken = randomBytes(24).toString("hex");
  await db.session.create({ data: { sessionToken, userId: user.id, expires: new Date(Date.now() + 86400000) } });
  await page.context().addCookies([{ name: "authjs.session-token", value: sessionToken, url: baseURL ?? "http://localhost:3210" }]);
  return user;
}

/** WCAG 2.1 A/AA through axe: no violations. */
export async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")}`)).toEqual([]);
}

/** Moves a session in the e2e database so it starts `minutes` from now (negative: in the past). */
export async function startIn(sessionId: string, minutes: number) {
  return db.tutoringSession.update({ where: { id: sessionId }, data: { startsAt: new Date(Date.now() + minutes * 60000) } });
}
