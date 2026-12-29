"use client";

import { useFormStatus } from "react-dom";
import { signOutAction } from "@/app/(app)/actions";
import { clearOnboardingDrafts } from "@/lib/onboarding-draft";

type Props = {
  /** A path on this site to land on afterwards; the home page by default. */
  redirectTo?: string;
  /** Asks before signing out; cancelling keeps everything as it was. */
  confirm?: string;
  className?: string;
  children: React.ReactNode;
};

/**
 * Every sign-out in the app goes through this form: it clears saved onboarding drafts from this browser,
 * then the server action ends the session and clears the mode and path cookies.
 */
export function SignOutForm({ redirectTo, confirm, className, children }: Props) {
  return (
    <form
      action={signOutAction}
      className={className}
      onSubmit={(e) => {
        if (confirm && !window.confirm(confirm)) {
          e.preventDefault();
          return;
        }
        clearOnboardingDrafts();
      }}
    >
      {redirectTo && <input type="hidden" name="redirectTo" value={redirectTo} />}
      {children}
    </form>
  );
}

/** The submit button for a SignOutForm, disabled while signing out. */
export function SignOutButton({ className, children = "Sign out" }: { className?: string; children?: React.ReactNode }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={pending} aria-busy={pending || undefined}>
      {children}
    </button>
  );
}

/**
 * "✕ Exit" on sign-up pages: leaving sign-up signs you out and throws away the half-finished answers,
 * so someone else on this computer can't pick them up, and you can sign in with a different account.
 */
export function ExitButton({ redirectTo = "/" }: { redirectTo?: string }) {
  return (
    <SignOutForm redirectTo={redirectTo} confirm="Leave sign-up? You'll be signed out and your answers so far won't be saved.">
      <SignOutButton className="cursor-pointer border-0 bg-transparent p-0 text-accent-700 hover:text-accent-800">✕ Exit</SignOutButton>
    </SignOutForm>
  );
}
