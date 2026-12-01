import Link from "next/link";

/** "View my profile" and "Edit profile" on both tutor dashboards (SPEC §3). */
export function ProfileLinks({ tutorId }: { tutorId: string }) {
  return (
    <div className="mt-2 flex flex-wrap gap-4 text-sm">
      <Link href={`/tutors/${tutorId}`}>View my profile</Link>
      <Link href="/dashboard/profile">Edit profile</Link>
    </div>
  );
}
