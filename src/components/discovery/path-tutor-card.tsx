import type { Path } from "@prisma/client";
import clsx from "clsx";
import Link from "next/link";
import { ratingText } from "@/lib/format";

/**
 * The tutor card from the public-site handoff (landing "See who you'd meet"), shared with the app.
 * The landing page shows it with example data; in milestone 3 Browse, Home and Match switch to it.
 * The top border, avatar and trust tag follow the path: gold "Teacher-approved" or pink "ID-verified".
 * No photo by design (initials only).
 */
export type PathTutorCardData = {
  path: Path;
  name: string;
  /** "12th grade · Lincoln HS" or "College freshman · Oakton, VA". */
  meta: string;
  /** "Free" on the school path, "$18/hr" on the independent path. */
  price: string;
  headline: string;
  subjects: string[];
  /** "At school", "Online + library", "Online only" or "Library only". */
  format: string;
  /** Links the name to the tutor's profile (app only). */
  href?: string;
  /** Replaces the trust tag while it isn't earned yet: "Teacher approval pending", "ID check pending" (profile preview). */
  pendingTag?: string;
  /** Independent: a pink offerings tag next to "ID-verified": "Volunteer" or "Volunteer + paid". */
  offerTag?: string;
  /** In the app: "★ 4.9 (12)", "New · 2 ratings" or "New · no ratings yet". Left out on the landing page's examples. */
  rating?: { avg: number; count: number } | null;
  /** A short last line, e.g. "Next: Tue 7:00 PM". */
  note?: string;
};

const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((w) => w[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();

const tag = "inline-flex items-center rounded border px-2 py-[5px] text-[12.5px] leading-none font-semibold";

export function PathTutorCard({ tutor, label }: { tutor: PathTutorCardData; label?: string }) {
  const school = tutor.path === "school";
  return (
    <article
      aria-label={label ?? `${tutor.name}, tutor`}
      className={clsx(
        "relative flex flex-col gap-2.5 rounded border border-t-4 border-divider bg-bg p-4",
        school ? "border-t-accent-500" : "border-t-accent-2-500",
      )}
    >
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className={clsx(
            "grid h-[46px] w-[46px] flex-none place-items-center rounded-full font-heading text-[15px] font-extrabold [font-stretch:112%]",
            school ? "bg-accent-200 text-accent-800" : "bg-accent-2-200 text-accent-2-800",
          )}
        >
          {initials(tutor.name)}
        </span>
        <div className="flex min-w-0 flex-col">
          <h3 className="h text-lg leading-[1.15]">
            {tutor.href ? (
              <Link href={tutor.href} className="text-ink no-underline hover:underline">
                {tutor.name}
              </Link>
            ) : (
              tutor.name
            )}
          </h3>
          <span className="text-[13.5px] text-muted">{tutor.meta}</span>
        </div>
        <span className="ml-auto font-heading text-lg font-extrabold whitespace-nowrap [font-stretch:112%]">{tutor.price}</span>
      </div>
      <p className="m-0 text-[15.5px] leading-[1.35] font-semibold">{tutor.headline}</p>
      <p className="m-0 text-[13.5px] text-muted">{tutor.subjects.join(" · ")}</p>
      <div className="flex flex-wrap gap-1.5">
        <span className={clsx(tag, school ? "border-accent-300 bg-accent-100 text-accent-800" : "border-accent-2-300 bg-accent-2-100 text-accent-2-800")}>
          {tutor.pendingTag ?? (school ? "Teacher-approved" : "TierUp-approved")}
        </span>
        {tutor.offerTag && !tutor.pendingTag && (
          <span className={clsx(tag, "border-accent-2-300 bg-accent-2-100 text-accent-2-800")}>{tutor.offerTag}</span>
        )}
        <span className={clsx(tag, "border-divider bg-neutral-100 text-muted")}>{tutor.format}</span>
        {tutor.rating !== undefined && <span className={clsx(tag, "border-divider bg-neutral-100 text-muted")}>{ratingText(tutor.rating)}</span>}
      </div>
      {tutor.note && <p className="m-0 text-[13px] text-muted">{tutor.note}</p>}
    </article>
  );
}
