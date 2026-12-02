"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { startCheckoutAction } from "@/app/(app)/checkout/actions";

/** Days of open times shown before "Show more days". */
const FIRST_DAYS = 3;

type Day = { label: string; times: { iso: string; label: string }[] };

/**
 * Independent booking: 30 or 60 min, online (Google Meet) or at one of the tutor's libraries (whichever
 * the tutor doesn't offer is disabled), and times both people are free in the learner's time zone.
 * - Paid: picking a time holds it and opens checkout.
 * - Volunteer (wireframe 2o): picking a time shows "Free. {Tutor} volunteers their time…" and "Confirm booking";
 *   no price and no payment. A learner who already has an upcoming free session sees why they can't book another.
 */
export function IndependentTimes(props: {
  tutorId: string;
  tutorName: string;
  /** A volunteer tutor: free, no payment step. */
  volunteer: boolean;
  /** At the one-free-session cap: the message, and the booked session's thread. */
  freeLimit: { message: string; threadId: string } | null;
  subjects: { id: string; name: string; rateCents: number }[];
  subjectId: string;
  durationMin: 30 | 60;
  days: Day[];
  timeZoneLabel: string;
  formats: ("online" | "in_person")[];
  libraries: { id: string; name: string }[];
}) {
  const onlineOk = props.formats.includes("online");
  const libraryOk = props.formats.includes("in_person") && props.libraries.length > 0;
  const [format, setFormat] = useState<"online" | "in_person">(onlineOk ? "online" : "in_person");
  const [placeId, setPlaceId] = useState(props.libraries[0]?.id ?? "");
  const [pending, startTransition] = useTransition();
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Two weeks of open times is a very long list on a phone: start with the first few days.
  const [allDays, setAllDays] = useState(false);
  const days = allDays ? props.days : props.days.slice(0, FIRST_DAYS);
  const href = (subjectId: string, len: number) => `/tutors/${props.tutorId}/book?path=independent&subject=${subjectId}&len=${len}`;
  const rate = props.subjects.find((s) => s.id === props.subjectId)!.rateCents;

  function pick(iso: string) {
    setPicked(iso);
    setError(null);
    // Volunteers: confirm first (there's no checkout page to back out of).
    if (!props.volunteer) book(iso);
  }

  function book(iso: string) {
    startTransition(async () => {
      const result = await startCheckoutAction({
        tutorId: props.tutorId,
        subjectId: props.subjectId,
        startsAt: iso,
        durationMin: props.durationMin,
        format,
        placeId: format === "in_person" ? placeId : undefined,
      });
      if (result && !result.ok) {
        setError(result.error);
        setPicked(null);
      }
    });
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end gap-4">
        <div className="field">
          <span className="field-label">Subject</span>
          <nav className="seg flex-wrap" aria-label="Subject">
            {props.subjects.map((s) => (
              <Link key={s.id} href={href(s.id, props.durationMin)} className="seg-opt" aria-current={s.id === props.subjectId ? "page" : undefined}>
                {props.volunteer ? s.name : `${s.name} · $${s.rateCents / 100}/hr`}
              </Link>
            ))}
          </nav>
        </div>
        <div className="field">
          <span className="field-label">Length</span>
          <nav className="seg" aria-label="Length">
            {([30, 60] as const).map((len) => (
              <Link key={len} href={href(props.subjectId, len)} className="seg-opt" aria-current={len === props.durationMin ? "page" : undefined}>
                {props.volunteer ? `${len} min · Free` : `${len} min · $${((rate * len) / 60 / 100).toFixed(2).replace(".00", "")}`}
              </Link>
            ))}
          </nav>
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-4">
        <div className="field">
          <span className="field-label" id="meet-label">
            How you&apos;ll meet
          </span>
          <div className="seg" role="radiogroup" aria-labelledby="meet-label">
            <label className="seg-opt" title={onlineOk ? undefined : "This tutor only meets at a library"}>
              <input type="radio" name="meet" checked={format === "online"} disabled={!onlineOk} onChange={() => setFormat("online")} />
              Online
            </label>
            <label className="seg-opt" title={libraryOk ? undefined : "This tutor only meets online"}>
              <input type="radio" name="meet" checked={format === "in_person"} disabled={!libraryOk} onChange={() => setFormat("in_person")} />
              Library
            </label>
          </div>
        </div>
        {format === "in_person" && (
          <div className="field">
            <label className="field-label" htmlFor="book-library">
              Which library
            </label>
            <select id="book-library" className="input" value={placeId} onChange={(e) => setPlaceId(e.target.value)}>
              {props.libraries.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      <p className="muted m-0 text-[13px]">
        {format === "online" ? (
          <>
            We&apos;ll create a <b>one-time Google Meet</b> {props.volunteer ? "when you book" : "after you pay"}. It only works for this slot and
            expires when the session ends.
          </>
        ) : (
          "Public libraries only. Meet in the open study area or a booked study room, and check in on the app when you arrive."
        )}{" "}
        Times are in your time zone ({props.timeZoneLabel}).
      </p>

      {props.volunteer && props.freeLimit ? (
        <p className="m-0 border border-accent-300 bg-accent-100 px-3 py-2 text-sm text-accent-800">
          {props.freeLimit.message} <Link href={`/sessions/${props.freeLimit.threadId}`}>See your booked session</Link>
        </p>
      ) : props.days.length === 0 ? (
        <p className="muted m-0 text-sm">No times you&apos;re both free in the next two weeks. Add more times in Settings, or message the tutor.</p>
      ) : (
        <div className="flex flex-col gap-4">
          {days.map((d) => (
            <section key={d.label} className="flex flex-col gap-2">
              <h2 className="m-0 text-base">{d.label}</h2>
              <div className="flex flex-wrap gap-2">
                {d.times.map((t) => (
                  <button
                    key={t.iso}
                    type="button"
                    className={`chip ${picked === t.iso ? "border-accent-2-500" : ""}`}
                    disabled={pending}
                    aria-pressed={picked === t.iso}
                    onClick={() => pick(t.iso)}
                  >
                    {picked === t.iso && pending ? (props.volunteer ? "Booking…" : "Holding…") : t.label}
                  </button>
                ))}
              </div>
            </section>
          ))}
          {!allDays && props.days.length > FIRST_DAYS && (
            <button type="button" className="btn btn-secondary self-start" onClick={() => setAllDays(true)}>
              Show more days ({props.days.length - FIRST_DAYS} more)
            </button>
          )}
        </div>
      )}
      {props.volunteer && picked && !props.freeLimit && (
        <div className="card gap-3 p-4" aria-live="polite">
          <p className="m-0 border border-accent-300 bg-accent-100 px-3 py-2 text-sm text-accent-800">
            <b>Free.</b> {props.tutorName} volunteers their time, so there&apos;s nothing to pay.
          </p>
          <span className="muted text-[13px]">
            Please cancel at least 24 hours ahead if you can&apos;t make it. Late cancellations count against your reliability.
          </span>
          <button type="button" className="btn btn-primary self-start" disabled={pending} onClick={() => book(picked)}>
            {pending ? "Booking…" : "Confirm booking"}
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="m-0 border border-accent-2-300 bg-accent-2-100 px-3 py-2 text-sm text-accent-2-800">
          {error}
        </p>
      )}
    </div>
  );
}
