import type { Metadata } from "next";
import { ProfileEditor } from "@/components/onboarding/profile-editor";
import { db } from "@/server/db";
import { dollars } from "@/server/policies/independent";
import { requireOnboarded } from "@/server/policies/session";
import { requirePathScope } from "@/server/scope";
import { profileForEditing } from "@/server/services/tutor-profile";
import { independentFormatLabel } from "@/lib/tutor-profile";

export const metadata: Metadata = { title: "Edit profile" };

/** Dashboard › Edit profile: the same builder as the sign-up step, for the active path's profile. */
export default async function EditProfilePage() {
  const user = await requireOnboarded(["tutor"]);
  const { path } = await requirePathScope(user);
  const school = path === "school";
  const [profile, extra] = await Promise.all([
    profileForEditing(user.id, path),
    db.user.findUniqueOrThrow({
      where: { id: user.id },
      include: {
        tutorSubjects: { where: { status: { not: "revoked" } }, include: { subject: true }, orderBy: { subject: { name: "asc" } } },
        independentSubjects: { include: { subject: true }, orderBy: { subject: { name: "asc" } } },
        independentTutor: true,
      },
    }),
  ]);
  const subjects = (school ? extra.tutorSubjects : extra.independentSubjects).map((s) => s.subject.name);
  const approved = extra.tutorSubjects.some((s) => s.status === "approved");
  const verified = extra.independentTutor?.idVerificationStatus === "verified";
  const rate = extra.independentTutor?.baseRateCents;

  return (
    <div className="flex flex-col gap-5 pt-8">
      <div>
        <span className="kicker">{school ? "School path" : "Independent path"}</span>
        <h1 className="mt-1">Edit your profile</h1>
        <p className="muted m-0 mt-1 text-sm">
          This is what learners see before they book you. Changes show right away.
        </p>
      </div>
      <ProfileEditor
        path={path}
        initial={{
          displayName: profile.displayName,
          headline: profile.headline,
          bio: profile.bio,
          teachingStyles: profile.teachingStyles,
          locationText: profile.locationText,
        }}
        schoolLine={profile.schoolLine}
        subjects={subjects}
        priceLabel={rate ? `${dollars(rate)}/hr` : undefined}
        formatLabel={independentFormatLabel(extra.independentTutor?.formats ?? ["online"])}
        pendingTag={school ? (approved ? undefined : "Teacher approval pending") : verified ? undefined : "Approval by TierUp pending"}
      />
    </div>
  );
}
