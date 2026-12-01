import { ButtonLink } from "@/components/ui/primitives";

/** "View my profile" and "Edit profile" on both tutor dashboards (SPEC §3), as buttons beside the greeting. */
export function ProfileLinks({ tutorId }: { tutorId: string }) {
  return (
    <div className="flex flex-wrap gap-2">
      <ButtonLink href={`/tutors/${tutorId}`}>View my profile</ButtonLink>
      <ButtonLink href="/dashboard/profile">Edit profile</ButtonLink>
    </div>
  );
}
