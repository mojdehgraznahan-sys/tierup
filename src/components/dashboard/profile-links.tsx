import type { Path } from "@prisma/client";
import { ButtonLink } from "@/components/ui/primitives";
import { ratingStats } from "@/server/services/reviews";
import { MIN_RATINGS } from "@/lib/review";

/**
 * "★ 4.8 · 13 ratings" (SPEC_REVIEWS §3, opening the public profile at its reviews), "View my profile" and
 * "Edit profile" on both tutor dashboards (SPEC §3), as buttons beside the greeting.
 */
export async function ProfileLinks({ tutorId, path }: { tutorId: string; path: Path }) {
  const st = (await ratingStats([tutorId], path)).get(tutorId)!;
  const n = st.ratingCount;
  const label =
    n >= MIN_RATINGS ? `★ ${(st.ratingSum / n).toFixed(1)} · ${n} ratings` : n ? `New · ${n} rating${n === 1 ? "" : "s"}` : st.reviewCount ? "Reviews" : "No ratings yet";
  return (
    <div className="flex flex-wrap gap-2">
      <ButtonLink href={`/tutors/${tutorId}#reviews`} variant="ghost" aria-label={`${label}: see your reviews`}>
        {label}
      </ButtonLink>
      <ButtonLink href={`/tutors/${tutorId}`}>View my profile</ButtonLink>
      <ButtonLink href="/dashboard/profile">Edit profile</ButtonLink>
    </div>
  );
}
