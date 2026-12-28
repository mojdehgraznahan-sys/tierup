import type { Metadata } from "next";
import {
  AvailabilitySection,
  BasicsSection,
  BioSection,
  IndependentSubjectsSection,
  LearnerSubjectsSection,
  ParentFyiSection,
  ParentSection,
  PathsSection,
  WindowsSection,
  PrivacySection,
  StaffNameSection,
  TutorSubjectsSection,
} from "@/components/settings/sections";
import { requireOnboarded } from "@/server/policies/session";
import { schoolGroups, subjectGroups } from "@/server/services/catalog";
import { settingsView } from "@/server/services/profile";
import { independentPathEnabled, parentConsentEnabled, transcriptsEnabled, schoolOnlineEnabled } from "@/server/policies/rules";
import { currentConsents } from "@/server/services/privacy-consent";
import { gmailFor } from "@/server/services/sign-in";
import { whereWeMeetView } from "@/server/services/where-we-meet";
import { WhereWeMeetSection } from "@/components/settings/where-we-meet";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const user = await requireOnboarded();
  const showPaths = independentPathEnabled();
  const [v, groups, consents, schools, gmail] = await Promise.all([
    settingsView(user.id),
    subjectGroups(),
    currentConsents(user.id),
    showPaths ? schoolGroups() : Promise.resolve([]),
    gmailFor(user.id),
  ]);
  const isStaff = v.roles.includes("staff");
  const isLearner = v.roles.includes("learner");
  const isTutor = v.roles.includes("tutor");
  // Accounts from before the two paths have no rows and are on the school path.
  const onPath = (path: "school" | "independent") => v.paths.some((p) => p.path === path) || (path === "school" && !v.paths.length);
  const schoolTutor = isTutor && onPath("school");
  const independentOnly = !onPath("school");
  const where = (isLearner || isTutor) && onPath("independent") ? await whereWeMeetView(user.id) : null;

  return (
    <div className="flex max-w-[720px] flex-col gap-6">
      <div className="pt-8">
        <span className="kicker">{v.school?.name ?? "Your account"}</span>
        <h1 className="mt-1">Settings</h1>
      </div>

      {isStaff ? (
        <StaffNameSection name={v.staffName} />
      ) : (
        <BasicsSection
          firstName={v.firstName}
          lastName={v.lastName}
          grade={v.grade}
          schoolEmail={v.schoolEmail}
          formats={v.formats}
          independentOnly={independentOnly}
          schoolOnline={schoolOnlineEnabled()}
        />
      )}
      {showPaths && (isLearner || isTutor) && (
        <PathsSection
          paths={v.paths}
          isTutor={isTutor}
          hasSchool={!!v.school}
          grade={v.grade}
          hasBirthDate={v.hasBirthDate}
          minor={v.minor}
          hasLocation={v.hasLocation}
          consentApproved={v.consent?.status === "approved"}
          schoolGroups={schools}
          googleGmail={gmail}
        />
      )}
      {isTutor && <BioSection bio={v.bio} />}
      {(isLearner || isTutor) && !independentOnly && <AvailabilitySection slots={v.slots} selected={v.availability} hasSchool={!!v.school} />}
      {where && <WhereWeMeetSection tutor={isTutor} meet={where.meet} libraries={where.libraries} />}
      {(isLearner || isTutor) && onPath("independent") && <WindowsSection timeZone={v.timeZone} windows={v.windows} alsoSchool={!independentOnly} />}
      {isLearner && <LearnerSubjectsSection subjects={v.learnerSubjects} groups={groups} staffDomain={v.school?.staffDomain ?? null} />}
      {schoolTutor && <TutorSubjectsSection subjects={v.tutorSubjects} groups={groups} staffDomain={v.school?.staffDomain ?? null} />}
      {isTutor && onPath("independent") && <IndependentSubjectsSection subjects={v.independentSubjects} />}
      {(isLearner || isTutor) && v.school && <PrivacySection askTranscripts={transcriptsEnabled()} transcripts={consents.transcripts} analytics={consents.analytics} />}
      {!parentConsentEnabled() && isLearner && <ParentFyiSection parentEmail={v.parentFyi.email} on={v.parentFyi.on} />}
      {parentConsentEnabled() && v.consent && <ParentSection parentEmail={v.consent.parentEmail} status={v.consent.status} sendSummaries={v.consent.sendSummaries} />}
    </div>
  );
}
