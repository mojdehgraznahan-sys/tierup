"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { startCheckoutAction } from "@/app/(app)/checkout/actions";

type Day = { label: string; times: { iso: string; label: string }[] };

/**
 * Independent booking: online only, 30 or 60 min, times both people are free (in the learner's
 * time zone). Picking a time holds it and opens checkout.
 */
export function IndependentTimes(props: {
  tutorId: string;
  subjects: { id: string; name: string; rateCents: number }[];
  subjectId: string;
  durationMin: 30 | 60;
  days: Day[];
  timeZoneLabel: string;
}) {
  const [pending, startTransition] = useTransition();
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const href = (subjectId: string, len: number) => `/tutors/${props.tutorId}/book?path=independent&subject=${subjectId}&len=${len}`;
  const rate = props.subjects.find((s) => s.id === props.subjectId)!.rateCents;

  function pick(iso: string) {
    setPicked(iso);
    setError(null);
    startTransition(async () => {
      const result = await startCheckoutAction({ tutorId: props.tutorId, subjectId: props.subjectId, startsAt: iso, durationMin: props.durationMin });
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
                {s.name} · ${s.rateCents / 100}/hr
              </Link>
            ))}
          </nav>
        </div>
        <div className="field">
          <span className="field-label">Length</span>
          <nav className="seg" aria-label="Length">
            {([30, 60] as const).map((len) => (
              <Link key={len} href={href(props.subjectId, len)} className="seg-opt" aria-current={len === props.durationMin ? "page" : undefined}>
                {len} min · ${((rate * len) / 60 / 100).toFixed(2).replace(".00", "")}
              </Link>
            ))}
          </nav>
        </div>
      </div>
      <p className="muted m-0 text-[13px]">Online only, on Google Meet. Times are in your time zone ({props.timeZoneLabel}).</p>

      {props.days.length === 0 ? (
        <p className="muted m-0 text-sm">No times you&apos;re both free in the next two weeks. Add more times in Settings, or message the tutor.</p>
      ) : (
        <div className="flex flex-col gap-4">
          {props.days.map((d) => (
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
                    {picked === t.iso && pending ? "Holding…" : t.label}
                  </button>
                ))}
              </div>
            </section>
          ))}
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
