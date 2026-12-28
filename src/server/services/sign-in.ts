import "server-only";
import { db } from "@/server/db";
import { UserError } from "@/server/errors";
import { INDEPENDENT_NEEDS_GMAIL, independentSignInOk, isGmailAddress, linkedGmail } from "@/lib/sign-in";

// Sign-in by path (PLAN.md §5b). The rule itself is in src/lib/sign-in.ts.

async function accountsOf(userId: string) {
  return db.account.findMany({ where: { userId }, select: { provider: true, email: true } });
}

/** The Gmail address of the user's linked Google login, or null. */
export async function gmailFor(userId: string): Promise<string | null> {
  return linkedGmail(await accountsOf(userId));
}

/** Refuses the independent path (onboarding, Settings › Add a path) without a linked Gmail Google login. */
export async function assertIndependentSignIn(userId: string) {
  if (!independentSignInOk(await accountsOf(userId))) throw new UserError(INDEPENDENT_NEEDS_GMAIL);
}

const holdsIndependent = (userId: string) => db.pathProfile.count({ where: { userId, path: "independent" } }).then((n) => n > 0);

/**
 * The `signIn` callback's decision. True lets the sign-in through; a string is the login page to send them to.
 * - Email link: refused for an account that holds the independent path (it signs in with Google).
 * - Google: the address must be verified by Google; and for an account that holds the independent path, it must be Gmail.
 *   The account is the one this Google login is already linked to, or else the one with the same email address.
 */
export async function signInDecision(opts: {
  provider: string;
  email: string | null | undefined;
  providerAccountId?: string;
  emailVerified?: boolean;
}): Promise<true | string> {
  const email = opts.email?.trim().toLowerCase();
  if (opts.provider === "email") {
    const user = email ? await db.user.findUnique({ where: { email }, select: { id: true } }) : null;
    return user && (await holdsIndependent(user.id)) ? "/login?error=use_google" : true;
  }
  if (opts.provider === "google") {
    if (opts.emailVerified === false) return "/login?error=google_unverified";
    const linked = opts.providerAccountId
      ? await db.account.findUnique({ where: { provider_providerAccountId: { provider: "google", providerAccountId: opts.providerAccountId } } })
      : null;
    const userId = linked?.userId ?? (email ? (await db.user.findUnique({ where: { email }, select: { id: true } }))?.id : undefined);
    if (userId && !isGmailAddress(email) && (await holdsIndependent(userId))) return "/login?error=use_gmail";
  }
  return true;
}

/**
 * Google is for authentication only (PLAN.md §5b): what's stored for a linked login is which provider and account it
 * is, never the provider's tokens.
 */
export function withoutTokens<T extends object>(account: T): T {
  return {
    ...account,
    access_token: undefined,
    refresh_token: undefined,
    id_token: undefined,
    expires_at: undefined,
    token_type: undefined,
    scope: undefined,
    session_state: undefined,
  };
}

/** Records which address a Google login uses (Auth.js doesn't), at link and at every sign-in. */
export async function recordGoogleEmail(providerAccountId: string, email: string | null | undefined) {
  if (!email) return;
  await db.account.updateMany({ where: { provider: "google", providerAccountId }, data: { email: email.trim().toLowerCase() } });
}

/**
 * Google confirmed this address (`email_verified`), and it's the account's own email: mark the account verified, as
 * an email-link sign-in does. Auth.js leaves `emailVerified` empty for Google sign-ups, and /admin needs it.
 */
export async function markGoogleEmailVerified(userId: string | undefined, email: string | null | undefined, verified: boolean | undefined, now = new Date()) {
  if (!userId || !email || verified !== true) return;
  await db.user.updateMany({ where: { id: userId, email: email.trim().toLowerCase(), emailVerified: null }, data: { emailVerified: now } });
}
