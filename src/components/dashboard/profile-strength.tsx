import Link from "next/link";
import type { Path } from "@prisma/client";
import { Card } from "@/components/ui/primitives";
import { db } from "@/server/db";
import { profileChecklist, profileCompleteness } from "@/lib/tutor-profile";

/**
 * Wireframe 1ag: the profile-strength meter on both tutor dashboards. The percentage is the listing rule
 * (100% = complete, so learners can find you); "First review" is an extra nudge that doesn't count.
 */
export async function ProfileStrength({ tutorId, path }: { tutorId: string; path: Path }) {
  const [profile, reviews] = await Promise.all([
    db.tutorProfile.findUnique({ where: { userId_path: { userId: tutorId, path } } }),
    db.review.count({ where: { session: { tutorId, path }, happened: "yes" } }),
  ]);
  const fields = profile ?? { displayName: "", headline: "", bio: "", teachingStyles: [], locationText: "" };
  const checks = profileChecklist(fields, path);
  const pct = profileCompleteness(fields, path);
  const items = [...checks.map((c) => ({ label: c.label, done: c.done })), { label: "First review", done: reviews > 0 }];
  if (pct === 100 && reviews > 0) return null;

  return (
    <Card className="mb-6 gap-2 p-4">
      <div className="flex items-baseline justify-between gap-2">
        <span className="kicker">Your profile · {pct}%</span>
        <Link href="/dashboard/profile" className="text-sm">
          Edit profile
        </Link>
      </div>
      <div className="h-2 bg-neutral-200" role="progressbar" aria-label="Profile complete" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
        <div className="h-2 bg-accent" style={{ width: `${pct}%` }} />
      </div>
      <ul className="m-0 flex list-none flex-wrap gap-x-5 gap-y-1 p-0 text-[13px]">
        {items.map((i) => (
          <li key={i.label} className={i.done ? "" : "muted"}>
            <span aria-hidden>{i.done ? "✓ " : "○ "}</span>
            {i.label}
            <span className="sr-only">{i.done ? " (done)" : " (to do)"}</span>
          </li>
        ))}
      </ul>
      <span className="muted text-xs">
        {pct < 100
          ? "Learners can find you once your profile is complete."
          : path === "school"
            ? "Teachers see this profile when they approve a subject."
            : "Learners see this profile before they book."}
      </span>
    </Card>
  );
}
