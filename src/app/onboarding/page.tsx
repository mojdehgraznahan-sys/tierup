import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ExitLink, PublicHeader } from "@/components/app/public-header";
import { OnboardingWizard } from "@/components/onboarding/wizard";
import { homePathFor, requireUser } from "@/server/policies/session";
import { schoolGroups, subjectGroups } from "@/server/services/catalog";
import { db } from "@/server/db";
import { firstName } from "@/lib/names";
import { independentPathEnabled, parentConsentEnabled, schoolOnlineEnabled, stripeConnectEnabled } from "@/server/policies/rules";
import { dollars, feeConfig } from "@/server/policies/independent";
import { gmailFor } from "@/server/services/sign-in";

export const metadata: Metadata = { title: "Sign up" };

type Props = { searchParams: Promise<{ role?: string; path?: string }> };

export default async function OnboardingPage({ searchParams }: Props) {
  const { role, path } = await searchParams;
  const qs = new URLSearchParams({ ...(role ? { role } : {}), ...(path ? { path } : {}) }).toString();
  const user = await requireUser(`/onboarding${qs ? `?${qs}` : ""}`);
  if (user.onboardedAt) redirect(homePathFor(user));

  const [schools, subjects, libraries, gmail] = await Promise.all([
    schoolGroups(),
    subjectGroups(),
    db.publicPlace.findMany({ where: { active: true }, select: { id: true, name: true, city: true }, orderBy: { name: "asc" } }),
    gmailFor(user.id),
  ]);
  const nameParts = user.name?.trim().split(/\s+/) ?? [];

  return (
    <main className="mx-auto w-full max-w-[1120px] px-4 pb-16 sm:px-6">
      <PublicHeader right={<ExitLink />} />
      <OnboardingWizard
        initialRole={role === "tutor" ? "tutor" : "learner"}
        pickedByLink={!!role || !!path}
        independentEnabled={independentPathEnabled()}
        initialPath={path === "independent" ? "independent" : "school"}
        minRateLabel={dollars(feeConfig().minRateCents)}
        consentEnabled={parentConsentEnabled()}
        schoolOnline={schoolOnlineEnabled()}
        initialFirstName={firstName(user.name)}
        initialLastName={nameParts.length > 1 ? nameParts.slice(1).join(" ") : ""}
        accountEmail={user.email}
        schoolGroups={schools}
        subjectGroups={subjects}
        libraries={libraries}
        fees={feeConfig()}
        stripeConnect={stripeConnectEnabled()}
        googleGmail={gmail}
      />
    </main>
  );
}
