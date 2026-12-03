import Link from "next/link";
import type { ReactNode } from "react";
import { Avatar, Card, Tag } from "@/components/ui/primitives";
import { dollars, feeConfig } from "@/server/policies/independent";
import type { ProfilePageData } from "@/server/services/profile-page";
import { ratingText } from "@/lib/format";

const perHour = (cents: number) => `$${cents / 100}/hr`;

/**
 * The tutor profile page (SPEC §3, wireframes 1j/1k and 2k): headline, About, How I teach, Subjects (with rates on
 * the independent path), Where we'll meet, reviews, and a booking box that changes by path. `box` is the booking
 * box's actions (learners), or a note (the tutor's own view, staff).
 */
export function ProfileView({ p, back, box, banner }: { p: ProfilePageData; back?: { href: string; label: string }; box: ReactNode; banner?: ReactNode }) {
  const school = p.path === "school";
  return (
    <div className="flex flex-col">
      {back && (
        <Link href={back.href} className="inline-block pt-6 pb-2 text-[13px]">
          {back.label}
        </Link>
      )}
      {banner}
      <div className="grid items-start gap-9 pt-2 md:grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex flex-col gap-6">
          <div className="flex items-center gap-[18px]">
            <Avatar name={p.name} size={84} />
            <div className="flex flex-col gap-1.5">
              <h1>{p.name}</h1>
              <span className="muted">
                {[p.meta, `${p.sessionCount} session${p.sessionCount === 1 ? "" : "s"}`].filter(Boolean).join(" · ")}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {school ? (
                  <Tag tone="accent">{p.endorsers.length ? `Approved by ${p.endorsers.join(", ")}` : "Teacher-approved"}</Tag>
                ) : (
                  <Tag tone="accent-2">
                    {(p.idVerified ? "TierUp-approved" : "Approval pending") + (p.volunteer ? (p.paid ? " · Volunteer + paid" : " · Volunteer") : "")}
                  </Tag>
                )}
                <Tag tone="neutral">{ratingText(p.rating)}</Tag>
              </div>
            </div>
          </div>

          {p.headline && <p className="h m-0 text-xl leading-snug">{p.headline}</p>}

          {/* Phones: the booking box comes right after the name, not after the reviews (wireframe 1k). */}
          <div className="md:hidden">{box}</div>

          {p.bio && (
            <section>
              <h2 className="kicker m-0">About</h2>
              <p className="mt-1.5 mb-0 text-pretty whitespace-pre-line">{p.bio}</p>
            </section>
          )}

          {p.styles.length > 0 && (
            <section>
              <h2 className="kicker m-0">How I teach</h2>
              <div className="mt-2 flex flex-wrap gap-2">
                {p.styles.map((s) => (
                  <Tag key={s} tone="outline" className="px-3 py-1 text-[13px]">
                    {s}
                  </Tag>
                ))}
              </div>
            </section>
          )}

          <section>
            <h2 className="kicker m-0">{school || !p.paid ? "Subjects" : "Subjects & rates"}</h2>
            <div className="mt-2 flex flex-wrap gap-2">
              {p.subjects.map((s) => (
                <Tag key={s.id} tone="outline" className="px-3 py-1 text-[13px]">
                  {s.name}
                  {s.rateCents !== null && p.paid && ` · ${p.volunteer ? "Free or " : ""}${perHour(s.rateCents)}`}
                </Tag>
              ))}
              {p.subjects.length === 0 && <span className="muted text-sm">{school ? "No approved subjects yet." : "No subjects yet."}</span>}
            </div>
          </section>

          {!school && p.paid && (p.payWays.direct || p.payWays.stripe) && (
            <section>
              <h2 className="kicker m-0">Paid sessions: how you can pay</h2>
              <ul className="m-0 mt-1.5 flex list-none flex-col gap-1 p-0 text-sm">
                {p.payWays.direct && (
                  <li>
                    💵 Directly, parent to parent
                    {feeConfig().bookingFeeCents ? `, plus a ${dollars(feeConfig().bookingFeeCents)} TierUp booking fee` : ""}
                  </li>
                )}
                {p.payWays.stripe && <li>💳 Through TierUp, with Stripe (card, Google Pay or Apple Pay)</li>}
              </ul>
            </section>
          )}

          <section>
            <h2 className="kicker m-0">Where we&apos;ll meet</h2>
            {p.where.kind === "school" ? (
              <p className="mt-1.5 mb-0 text-sm">
                In person at {p.where.schoolName ?? "school"}
                {p.where.spaces.length > 0 && `: ${p.where.spaces.join(", ")}`}.
              </p>
            ) : (
              <ul className="m-0 mt-1.5 flex list-none flex-col gap-1 p-0 text-sm">
                {p.where.online && <li>💻 Online on Google Meet (a private, single-use link for each session)</li>}
                {p.where.libraries.map((l) => (
                  <li key={l.id}>
                    📍 {l.name}, {l.city}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="flex flex-col gap-2.5">
            <h2 className="kicker m-0">Recent reviews</h2>
            {p.reviews.length === 0 && <span className="muted text-sm">No reviews yet.</span>}
            {p.reviews.map((r) => (
              <Card key={r.id} className="gap-1 p-3.5">
                <span className="text-sm">&ldquo;{r.text}&rdquo;</span>
                <span className="card-meta">{r.by}</span>
              </Card>
            ))}
          </section>
        </div>

        <div className="hidden md:sticky md:top-4 md:block">{box}</div>
      </div>
    </div>
  );
}

/**
 * The booking box's heading line: "Free · 45 min · in person at Lincoln HS" (school), or on the independent path
 * "Free · Volunteer · 30 or 60 min", "$X/hr · 30 or 60 min", or "Free or $X/hr · Volunteer or paid · 30 or 60 min".
 */
export function BookingSummary({ p, nextOpen }: { p: ProfilePageData; nextOpen?: string | null }) {
  const school = p.path === "school";
  return (
    <>
      <span className="card-title">Book a session</span>
      {school ? (
        <span className="card-meta">Free · 45 min · in person at {p.where.kind === "school" ? (p.where.schoolName ?? "school") : "school"}</span>
      ) : p.volunteer ? (
        <span className="flex flex-col gap-0.5">
          <b className="h text-2xl">{p.paid && p.fromCents !== null ? `Free or $${p.fromCents / 100}/hr` : "Free"}</b>
          <span className="muted">
            {p.paid ? "Volunteer or paid" : "Volunteer"} · 30 or 60 min
            {p.where.kind === "independent" && ` · ${p.where.online && p.where.libraries.length ? "Online or library" : p.where.online ? "Online" : "Library"}`}
          </span>
        </span>
      ) : (
        <span className="flex items-baseline gap-1">
          <b className="h text-2xl">{p.fromCents !== null ? `$${p.fromCents / 100}` : "—"}</b>
          <span className="muted">/hr · 30 or 60 min</span>
        </span>
      )}
      {nextOpen !== undefined && <span className="text-[13px]">Next open: {nextOpen ?? "no open times in the next two weeks"}</span>}
    </>
  );
}
