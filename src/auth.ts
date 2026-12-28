import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import type { EmailConfig } from "next-auth/providers/email";
import type { Adapter } from "next-auth/adapters";
import { PrismaAdapter } from "@auth/prisma-adapter";
import { db } from "@/server/db";
import { sendEmail } from "@/server/email/send";
import { magicLinkEmail } from "@/server/email/templates";
import { consume, SIGNIN_LIMITS } from "@/server/rate-limit";
import { markGoogleEmailVerified, recordGoogleEmail, signInDecision, withoutTokens } from "@/server/services/sign-in";

// Sign-in link by email, sent through our own mailer (Resend, or the console in dev).
const emailLink: EmailConfig = {
  id: "email",
  type: "email",
  name: "Email",
  maxAge: 24 * 60 * 60,
  async sendVerificationRequest({ identifier, url }) {
    await sendEmail(magicLinkEmail(identifier, url));
  },
};

// Google is for authentication only (PLAN.md §5b): keep which Google login it is, never Google's tokens.
const baseAdapter = PrismaAdapter(db);
const adapter: Adapter = {
  ...baseAdapter,
  linkAccount: (account) => baseAdapter.linkAccount!(withoutTokens(account)),
};

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter,
  session: { strategy: "database" },
  trustHost: true,
  pages: { signIn: "/login", verifyRequest: "/login/check-email", error: "/login" },
  providers: [
    // Google verifies the address (the signIn callback checks email_verified), so linking it to an existing
    // email-link account with the same address is safe. Default scopes only: openid email profile.
    Google({ allowDangerousEmailAccountLinking: true, authorization: { params: { prompt: "select_account" } } }),
    emailLink,
  ],
  callbacks: {
    // Runs before Auth.js creates or emails a sign-in link, so this limit also covers direct API calls.
    // Returning a URL makes Auth.js redirect there instead of sending.
    async signIn({ user, account, profile, email }) {
      if (email?.verificationRequest && user.email) {
        const { limit, windowMs } = SIGNIN_LIMITS.perEmail;
        const r = await consume(`signin-email:${user.email.toLowerCase()}`, limit, windowMs);
        if (!r.ok) return "/login?error=rate_limited";
      }
      // Sign-in by path (PLAN.md §5b): independent accounts sign in with Google, using a Gmail address.
      const google = account?.provider === "google";
      return signInDecision({
        provider: google ? "google" : email !== undefined || account?.provider === "email" ? "email" : (account?.provider ?? ""),
        email: google ? (profile?.email ?? user.email) : user.email,
        providerAccountId: account?.providerAccountId,
        emailVerified: google ? (profile as { email_verified?: boolean } | undefined)?.email_verified : undefined,
      });
    },
    session({ session, user }) {
      session.user.id = user.id;
      return session;
    },
  },
  events: {
    // Auth.js doesn't keep the address a Google login uses; the independent path needs to know it's Gmail.
    async linkAccount({ account, profile }) {
      if (account.provider === "google") await recordGoogleEmail(account.providerAccountId, profile.email);
    },
    async signIn({ user, account, profile }) {
      if (account?.provider !== "google") return;
      await recordGoogleEmail(account.providerAccountId, profile?.email);
      await markGoogleEmailVerified(user.id, profile?.email, (profile as { email_verified?: boolean } | undefined)?.email_verified);
    },
  },
});
