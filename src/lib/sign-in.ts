// Sign-in by path (PLAN.md §5b): the independent path signs in with Google, using a Gmail address only. The school
// path keeps the emailed sign-in link and Google. Pure rules, shared by the server and the pages.

/** Personal Google addresses. Google Workspace (school or work) addresses don't count. */
export const GMAIL_DOMAINS = ["gmail.com", "googlemail.com"] as const;

export function isGmailAddress(email: string | null | undefined): boolean {
  const domain = (email ?? "").trim().toLowerCase().split("@")[1];
  return !!domain && (GMAIL_DOMAINS as readonly string[]).includes(domain);
}

/** The account has a Google login with a Gmail address linked to it, so it may hold the independent path. */
export function independentSignInOk(accounts: { provider: string; email: string | null }[]): boolean {
  return accounts.some((a) => a.provider === "google" && isGmailAddress(a.email));
}

/** The Gmail address of the account's Google login, if it has one. */
export function linkedGmail(accounts: { provider: string; email: string | null }[]): string | null {
  return accounts.find((a) => a.provider === "google" && isGmailAddress(a.email))?.email ?? null;
}

/** The login page's messages for refused sign-ins. */
export const SIGN_IN_ERRORS = {
  use_google: "This account is on the independent path, so it signs in with Google. Use Continue with Google, with your Gmail account.",
  use_gmail: "The independent path signs in with a Gmail account. Choose your Gmail address in Google's window.",
  google_unverified: "Google hasn't verified that email address yet. Verify it with Google, then try again.",
} as const;

export const INDEPENDENT_NEEDS_GMAIL = "The independent path uses Google sign-in with a Gmail address. Continue with Google first.";
