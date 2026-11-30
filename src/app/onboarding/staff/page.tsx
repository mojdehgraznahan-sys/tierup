import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ExitLink, PublicHeader } from "@/components/app/public-header";
import { StaffOnboardingForm } from "@/components/onboarding/staff-form";
import { Button } from "@/components/ui/primitives";
import { signOutAction } from "@/app/(app)/actions";
import { homePathFor, requireUser, safeCallbackPath } from "@/server/policies/session";
import { schoolGroups } from "@/server/services/catalog";

export const metadata: Metadata = { title: "Staff sign-up" };

type Props = { searchParams: Promise<{ next?: string }> };

export default async function StaffOnboardingPage({ searchParams }: Props) {
  const { next: rawNext } = await searchParams;
  // Only staff pages are valid destinations after sign-up (e.g. the approvals view from an email).
  const next = safeCallbackPath(rawNext)?.startsWith("/staff") ? rawNext : undefined;
  const user = await requireUser(`/onboarding/staff${next ? `?next=${encodeURIComponent(next)}` : ""}`);
  if (user.onboardedAt && user.roles.includes("staff")) redirect(next ?? homePathFor(user));

  return (
    <main className="mx-auto w-full max-w-[1120px] px-4 pb-16 sm:px-6">
      <PublicHeader right={<ExitLink href="/for-schools" />} />
      <div className="flex max-w-[560px] flex-col gap-[18px] border-t border-divider py-9">
        <span className="kicker">Staff sign-up</span>
        <h2>Which school do you teach at?</h2>
        {user.onboardedAt ? (
          <>
            <p className="m-0">
              You&apos;re signed in as <b>{user.email}</b>, which is a student account. Sign out, then sign in with
              the email you use as staff.
            </p>
            <form action={signOutAction}>
              <Button type="submit">Sign out</Button>
            </form>
          </>
        ) : (
          <StaffOnboardingForm schoolGroups={await schoolGroups()} accountEmail={user.email} defaultName={user.name ?? ""} next={next} />
        )}
      </div>
    </main>
  );
}
