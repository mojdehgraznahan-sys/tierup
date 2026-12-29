/** Onboarding wizard drafts live in the browser's localStorage, one per account email. */
export const DRAFT_PREFIX = "tierup-onboarding:";

export function draftKeyFor(email: string): string {
  return `${DRAFT_PREFIX}${email.toLowerCase()}`;
}

/**
 * Removes every saved onboarding draft from this browser. Runs on sign-out and Exit: drafts hold a student's
 * name, birth date, school and parent email, and school computers are shared.
 */
export function clearOnboardingDrafts(storage: Storage | undefined = globalThis.localStorage): void {
  if (!storage) return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key?.startsWith(DRAFT_PREFIX)) keys.push(key);
    }
    for (const key of keys) storage.removeItem(key);
  } catch {
    // Storage blocked: there's nothing saved to clear.
  }
}
