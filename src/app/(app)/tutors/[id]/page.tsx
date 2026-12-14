import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { MessageButton } from "@/components/discovery/message-button";
import { BookingSummary, ProfileView } from "@/components/discovery/profile-view";
import { ReportButton } from "@/components/discovery/report-button";
import { ButtonLink, Card } from "@/components/ui/primitives";
import { requireOnboarded } from "@/server/policies/session";
import { requirePathScope } from "@/server/scope";
import { tutorProfile } from "@/server/services/discovery";
import { independentProfile } from "@/server/services/independent-booking";
import { profilePageData } from "@/server/services/profile-page";

export const metadata: Metadata = { title: "Tutor" };

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ subject?: string; path?: string }> };

/**
 * A tutor's profile on the active path (SPEC §3). Three ways in:
 * - learners: only tutors they could book (the discovery rules), with the booking box
 * - the tutor themself ("View my profile"): their own profile on the active path, even before it's listed
 * - school staff: a tutor at their school, from the approval queue, without booking
 */
export default async function TutorProfilePage({ params, searchParams }: Props) {
  const user = await requireOnboarded(["learner", "tutor", "staff"]);
  const { id } = await params;
  const { subject, path: legacyPath } = await searchParams;
  const qs = subject ? `?subject=${subject}` : "";
  const isStaff = user.roles.includes("staff");
  const self = id === user.id;

  // Old links (?path=independent) switch the active path first.
  if (!isStaff && (legacyPath === "independent" || legacyPath === "school")) {
    redirect(`/path?to=${legacyPath}&next=${encodeURIComponent(`/tutors/${id}${qs}`)}`);
  }
  const scope = await requirePathScope(user);
  const path = isStaff ? "school" : scope.path;
  const p = await profilePageData(id, path, user.id);
  if (!p) notFound();

  if (isStaff) {
    if (!user.schoolId || p.schoolId !== user.schoolId) notFound();
    return (
      <ProfileView
        p={p}
        back={{ href: "/staff", label: "← Back to approvals" }}
        box={
          <Card blueprint className="gap-2.5">
            <BookingSummary p={p} />
            <span className="muted text-[13px]">This is the profile learners at your school see once a subject is approved.</span>
          </Card>
        }
      />
    );
  }

  if (self) {
    const listed = p.listedComplete;
    return (
      <ProfileView
        p={p}
        back={{ href: "/dashboard", label: "← Back to dashboard" }}
        banner={
          <p role="status" className="m-0 border border-divider bg-neutral-100 px-4 py-3 text-sm">
            This is how learners see your profile.{" "}
            {p.hidden
              ? "It's hidden while a report is reviewed."
              : listed
                ? ""
                : "It isn't listed yet: finish it in Edit profile."}{" "}
            <a href="/dashboard/profile">Edit profile</a>
          </p>
        }
        box={
          <Card blueprint className="gap-2.5">
            <BookingSummary p={p} />
            <span className="muted text-[13px]">Learners book and message you from here.</span>
          </Card>
        }
      />
    );
  }

  // Learners: only tutors they could actually book.
  const subjectId = p.subjects.some((s) => s.id === subject) ? subject : undefined;
  const subjectQs = subjectId ? `subject=${subjectId}` : "";
  const gate =
    path === "school"
      ? await tutorProfile({ id: user.id, schoolId: user.schoolId }, id).then((t) => (t ? { nextOpen: t.nextOpen, problem: null } : null))
      : await independentProfile(user.id, id).then((t) => (t ? { nextOpen: t.nextOpen, problem: t.canBook } : null));
  if (!gate) notFound();

  const bookHref = `/tutors/${id}/book${path === "independent" ? `?path=independent${subjectQs ? `&${subjectQs}` : ""}` : subjectQs ? `?${subjectQs}` : ""}`;
  const messagePath = path === "independent" ? "independent" : undefined;
  return (
    <ProfileView
      p={p}
      back={{ href: subjectId ? `/find?subject=${subjectId}` : "/find", label: "← Back to results" }}
      box={
        <Card blueprint className="gap-2.5">
          <BookingSummary p={p} nextOpen={gate.nextOpen} />
          {gate.problem ? (
            <span className="muted text-[13px]">{gate.problem}</span>
          ) : (
            <ButtonLink href={bookHref} variant="primary" className="mt-1.5 w-full py-[9px]">
              See times
            </ButtonLink>
          )}
          <MessageButton tutorId={id} subjectId={subjectId} path={messagePath} />
          <ReportButton againstUserId={id} path={messagePath} />
        </Card>
      }
    />
  );
}
