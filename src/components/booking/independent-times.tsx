"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { startCheckoutAction } from "@/app/(app)/checkout/actions";

/** Days of open times shown before "Show more days". */
const FIRST_DAYS = 3;

type Day = { label: string; times: { iso: string; label: string }[] };
const money = (cents: number) => `$${(cents / 100).toFixed(2).replace(".00", "")}`;

/**
 * Independent booking (FEATURE_SPEC 2026-12-02 §3, wireframe 2o): subject, 30 or 60 min, online (Google Meet) or at
 * one of the tutor's libraries, then:
 * - "Session type" (only when the tutor offers both; default Free) and "How you'll pay" (only when both ways are
 *   available; default Through TierUp);
 * - Free: pick a time, then "Confirm booking"; the Meet is created when you book.
 * - Paid directly: pick a time, the two rows and the note, the required acknowledgement, then "Pay $1.00 booking fee
 *   & book" (checkout charges the fee). Under 18, the parent acknowledges and pays from their own link.
 * - Through TierUp: picking a time holds it and opens checkout (Stripe), as before.
 */
export function IndependentTimes(props: {
  tutorId: string;
  tutorName: string;
  /** What can be booked right now. */
  options: { volunteer: boolean; direct: boolean; stripe: boolean };
  /** At the one-free-session cap: the message, and the booked session's thread. */
  freeLimit: { message: string; threadId: string } | null;
  /** Per-subject paid rates (null when paid sessions can't be booked). */
  subjects: { id: string; name: string; rateCents: number | null }[];
  subjectId: string;
  durationMin: 30 | 60;
  days: Day[];
  timeZoneLabel: string;
  formats: ("online" | "in_person")[];
  libraries: { id: string; name: string }[];
  serviceFeeCents: number;
  bookingFeeCents: number;
  /** Under 18: a parent approves and pays paid bookings (and acknowledges direct ones). */
  parentPays: boolean;
}) {
  const o = props.options;
  const paidOffered = o.direct || o.stripe;
  const onlineOk = props.formats.includes("online");
  const libraryOk = props.formats.includes("in_person") && props.libraries.length > 0;
  const [format, setFormat] = useState<"online" | "in_person">(onlineOk ? "online" : "in_person");
  const [placeId, setPlaceId] = useState(props.libraries[0]?.id ?? "");
  const [type, setType] = useState<"volunteer" | "paid">(o.volunteer ? "volunteer" : "paid");
  const [method, setMethod] = useState<"stripe" | "direct">(o.stripe ? "stripe" : "direct");
  const [ack, setAck] = useState(false);
  const [pending, startTransition] = useTransition();
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Two weeks of open times is a very long list on a phone: start with the first few days.
  const [allDays, setAllDays] = useState(false);
  const days = allDays ? props.days : props.days.slice(0, FIRST_DAYS);
  const href = (subjectId: string, len: number) => `/tutors/${props.tutorId}/book?path=independent&subject=${subjectId}&len=${len}`;
  const rate = props.subjects.find((s) => s.id === props.subjectId)?.rateCents ?? null;
  const price = rate ? Math.round((rate * props.durationMin) / 60) : 0;
  const free = type === "volunteer";
  const direct = !free && method === "direct";
  const stripe = !free && method === "stripe";

  function pick(iso: string) {
    setPicked(iso);
    setError(null);
    // Through TierUp: holding the time opens checkout. Free and direct: confirm in the panel first.
    if (stripe) book(iso);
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
        sessionType: type,
        ...(free ? {} : { payMethod: method }),
        directAck: direct && !props.parentPays ? ack : false,
      });
      if (result && !result.ok) {
        setError(result.error);
        setPicked(null);
      }
    });
  }

  const subjectLabel = (s: { name: string; rateCents: number | null }) =>
    s.rateCents && paidOffered ? `${s.name} · ${o.volunteer ? "Free or " : ""}${money(s.rateCents)}/hr` : s.name;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end gap-4">
        <div className="field">
          <span className="field-label">Subject</span>
          <nav className="seg flex-wrap" aria-label="Subject">
            {props.subjects.map((s) => (
              <Link key={s.id} href={href(s.id, props.durationMin)} className="seg-opt" aria-current={s.id === props.subjectId ? "page" : undefined}>
                {subjectLabel(s)}
              </Link>
            ))}
          </nav>
        </div>
        <div className="field">
          <span className="field-label">Length</span>
          <nav className="seg" aria-label="Length">
            {([30, 60] as const).map((len) => (
              <Link key={len} href={href(props.subjectId, len)} className="seg-opt" aria-current={len === props.durationMin ? "page" : undefined}>
                {free || !rate ? `${len} min` : `${len} min · ${money(Math.round((rate * len) / 60))}`}
              </Link>
            ))}
          </nav>
        </div>
      </div>

      {(o.volunteer && paidOffered) || (!free && o.direct && o.stripe) ? (
        <div className="flex flex-wrap items-end gap-4">
          {o.volunteer && paidOffered && (
            <div className="field">
              <span className="field-label" id="type-label">
                Session type
              </span>
              <div className="seg" role="radiogroup" aria-labelledby="type-label">
                <label className="seg-opt">
                  <input type="radio" name="type" checked={free} onChange={() => setType("volunteer")} />
                  Free (volunteer)
                </label>
                <label className="seg-opt">
                  <input type="radio" name="type" checked={!free} onChange={() => setType("paid")} />
                  Paid · {rate ? `${money(rate)}/hr` : "rate"}
                </label>
              </div>
            </div>
          )}
          {!free && o.direct && o.stripe && (
            <div className="field">
              <span className="field-label" id="pay-label">
                How you&apos;ll pay
              </span>
              <div className="seg" role="radiogroup" aria-labelledby="pay-label">
                <label className="seg-opt">
                  <input type="radio" name="pay" checked={stripe} onChange={() => setMethod("stripe")} />
                  Through TierUp
                </label>
                <label className="seg-opt">
                  <input type="radio" name="pay" checked={direct} onChange={() => setMethod("direct")} />
                  Directly
                </label>
              </div>
            </div>
          )}
        </div>
      ) : null}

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
            We&apos;ll create a <b>one-time Google Meet</b> {stripe ? "after you pay" : "when you book"}. It only works for this slot and expires when
            the session ends.
          </>
        ) : (
          "Public libraries only. Meet in the open study area or a booked study room, and check in on the app when you arrive."
        )}{" "}
        Times are in your time zone ({props.timeZoneLabel}).
      </p>

      {free && props.freeLimit ? (
        <p className="m-0 border border-accent-300 bg-accent-100 px-3 py-2 text-sm text-accent-800">
          {props.freeLimit.message}{" "}
          <Link href={`/sessions/${props.freeLimit.threadId}`} className="font-semibold text-accent-800 underline">
            See your booked session
          </Link>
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
                    {picked === t.iso && pending ? (stripe ? "Holding…" : "Booking…") : t.label}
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

      {free && picked && !props.freeLimit && (
        <div className="card gap-3 p-4" aria-live="polite">
          <p className="m-0 border border-accent-300 bg-accent-100 px-3 py-2 text-sm text-accent-800">
            <b>Free.</b> {props.tutorName} volunteers their time, so there&apos;s nothing to pay.
          </p>
          <span className="muted text-[13px]">Free cancellation up to 24h before. Late cancellations count against your reliability.</span>
          <button type="button" className="btn btn-primary self-start" disabled={pending} onClick={() => book(picked)}>
            {pending ? "Booking…" : "Confirm booking"}
          </button>
        </div>
      )}

      {direct && picked && (
        <div className="card gap-3 p-4" aria-live="polite">
          <dl className="m-0 flex flex-col gap-1.5 text-sm">
            <div className="flex justify-between gap-3">
              <dt>
                {props.durationMin} min × {rate ? money(rate) : "—"}/hr, paid to {props.tutorName}&apos;s family
              </dt>
              <dd className="m-0">{money(price)}</dd>
            </div>
            {props.bookingFeeCents > 0 && (
              <div className="flex justify-between gap-3">
                <dt>TierUp booking fee (card, now)</dt>
                <dd className="m-0">{money(props.bookingFeeCents)}</dd>
              </div>
            )}
          </dl>
          <p className="m-0 border border-accent-300 bg-accent-100 px-3 py-2 text-sm text-accent-800">
            You&apos;ll pay {props.tutorName}&apos;s family directly (Venmo, Zelle or cash).{" "}
            {props.parentPays
              ? "Their payment instructions go to your parent after you book."
              : props.bookingFeeCents > 0
                ? "Their payment instructions show on your booking, and arrive by email, once you've paid the booking fee."
                : "Their payment instructions show on your booking, and arrive by email, once you book."}{" "}
            TierUp doesn&apos;t handle or refund direct payments.
          </p>
          {props.parentPays ? (
            <span className="text-[13px]">
              Your parent approves this booking and ticks the acknowledgement{props.bookingFeeCents > 0 ? ", and pays the booking fee," : ""} from their own
              link.
            </span>
          ) : (
            <label className="radio items-start text-sm">
              <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
              <span className="dot mt-[3px] rounded-sm" />
              My parent and I understand this payment is between our families.
            </label>
          )}
          <span className="muted text-[13px]">
            Free cancellation up to 24h before{props.bookingFeeCents > 0 ? `, and the ${money(props.bookingFeeCents)} booking fee is refunded` : ""}.
            TierUp doesn&apos;t handle the direct payment.
          </span>
          <button
            type="button"
            className="btn btn-primary self-start"
            disabled={pending || (!props.parentPays && !ack)}
            onClick={() => book(picked)}
          >
            {pending
              ? "Booking…"
              : props.parentPays
                ? "Send to my parent to approve"
                : props.bookingFeeCents > 0
                  ? `Pay $${(props.bookingFeeCents / 100).toFixed(2)} booking fee & book`
                  : "Confirm booking"}
          </button>
        </div>
      )}

      {stripe && (
        <p className="muted m-0 text-[13px]">
          Through TierUp: {rate ? `${money(price)} + ${money(props.serviceFeeCents)} service fee` : "the price + service fee"}, by card, Google Pay or
          Apple Pay. Free cancellation up to 24h before. Stripe holds your payment until you confirm the session happened.
        </p>
      )}

      {error && (
        <p role="alert" className="m-0 border border-accent-2-300 bg-accent-2-100 px-3 py-2 text-sm text-accent-2-800">
          {error}
        </p>
      )}
    </div>
  );
}
