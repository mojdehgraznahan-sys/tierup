import { AppHeader } from "@/components/app/app-header";
import { PathBanner } from "@/components/app/path-banner";
import { PrivacyPrompt } from "@/components/app/privacy-prompt";
import { homePathFor, requireOnboarded } from "@/server/policies/session";
import { independentPathEnabled } from "@/server/policies/rules";
import { requirePathScope } from "@/server/scope";
import { unreadCounts } from "@/server/services/messaging";
import { currentConsents, needsConsentPrompt } from "@/server/services/privacy-consent";
import { transcriptsEnabled } from "@/server/policies/rules";
import { displayName } from "@/lib/names";

/** Logged-in shell. Every page under (app) requires a finished onboarding. */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireOnboarded();
  const scope = await requirePathScope(user);
  const { mode } = scope;
  // Staff and Trust & Safety read chats; they don't have their own.
  const isStaff = user.roles.includes("staff") || user.roles.includes("trust_safety");
  const unread = isStaff ? { school: 0, independent: 0 } : await unreadCounts(user.id);
  const askPrivacy = await needsConsentPrompt(user);
  const consents = askPrivacy ? await currentConsents(user.id) : null;

  return (
    <div className="flex min-h-screen flex-col">
      <a href="#main" className="sr-only z-50 bg-ink px-3 py-2 text-bg focus:not-sr-only focus:fixed focus:top-2 focus:left-2">
        Skip to content
      </a>
      <AppHeader
        mode={mode}
        canSwitch={user.roles.includes("learner") && user.roles.includes("tutor")}
        homeHref={mode === "tutor" ? "/dashboard" : homePathFor(user)}
        name={isStaff ? (user.name ?? "") : displayName(user.name)}
        email={user.email}
        image={user.image}
        unread={unread[scope.path]}
        pathSwitch={
          scope.switchable && !isStaff
            ? { path: scope.path, held: scope.held, unreadElsewhere: unread[scope.path === "school" ? "independent" : "school"] > 0 }
            : null
        }
      />
      {independentPathEnabled() && <PathBanner path={scope.path} schoolName={scope.path === "school" ? user.school?.name : null} />}
      <main id="main" tabIndex={-1} className={`mx-auto w-full max-w-[1120px] flex-1 px-4 outline-none sm:px-6 sm:pb-16 ${isStaff ? "pb-16" : "pb-24"}`}>
        {children}
      </main>
      {consents && <PrivacyPrompt askTranscripts={transcriptsEnabled()} initial={{ transcripts: consents.transcripts, analytics: consents.analytics }} />}
    </div>
  );
}
