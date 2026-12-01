import { continueWithGoogleAction } from "@/app/google-actions";
import { Button } from "@/components/ui/primitives";

/**
 * The independent path signs in with Google, using a Gmail address (PLAN.md §5b). Shown where the path is chosen,
 * for an account that doesn't have a Gmail Google login linked yet; `next` is where to come back to.
 */
export function GoogleRequired({ next, gmail }: { next: string; gmail: string | null }) {
  if (gmail) {
    return <p className="m-0 text-[13px]">✓ Signed in with Google as {gmail}.</p>;
  }
  return (
    <div className="flex flex-col gap-2 border border-accent-2-300 bg-accent-2-100 p-3 text-sm">
      <b>The independent path uses Google sign-in with a Gmail address.</b>
      <span className="text-[13px]">
        Continue with Google and choose your Gmail account. TierUp only gets your name and email address from Google, nothing
        else.
      </span>
      <form action={continueWithGoogleAction.bind(null, next)}>
        <Button type="submit" variant="primary">
          Continue with Google
        </Button>
      </form>
    </div>
  );
}
