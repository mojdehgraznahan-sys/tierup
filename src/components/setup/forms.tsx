"use client";

import clsx from "clsx";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  saveMeetAction,
  savePayoutScheduleAction,
  saveRatesAction,
  startIdCheckAction,
  startPayoutAction,
} from "@/app/(app)/dashboard/setup/actions";
import { Button, Field, Tag } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

function ErrorLine({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="m-0 border border-accent-2-300 bg-accent-2-100 px-3 py-2 text-sm text-accent-2-800">
      {error}
    </p>
  );
}

// ─── 2d: hourly rate ──────────────────────────────────────────────────────────

type RateSubject = { id: string; name: string; rateCents: number | null; typical: [number, number] | null };

export function RateForm(props: { baseRateCents: number | null; subjects: RateSubject[]; fees: { platformFeePct: number; min: number; max: number } }) {
  const router = useRouter();
  const flash = useToast();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [base, setBase] = useState(props.baseRateCents ? String(props.baseRateCents / 100) : "");
  const [overrides, setOverrides] = useState<Record<string, string>>(
    Object.fromEntries(props.subjects.map((s) => [s.id, s.rateCents ? String(s.rateCents / 100) : ""])),
  );

  const baseCents = Math.round(Number(base) * 100);
  const validBase = base.trim() !== "" && Number.isFinite(baseCents) && baseCents > 0;
  const fee = validBase ? Math.round((baseCents * props.fees.platformFeePct) / 100) : 0;
  const typical = props.subjects.find((s) => s.typical);

  function submit() {
    setError(null);
    if (!validBase || !Number.isInteger(Number(base))) return setError("Enter a whole-dollar rate.");
    const parsed: Record<string, number | null> = {};
    for (const s of props.subjects) {
      const v = overrides[s.id]?.trim() ?? "";
      if (v && !Number.isInteger(Number(v))) return setError(`Use a whole-dollar rate for ${s.name}.`);
      parsed[s.id] = v ? Number(v) * 100 : null;
    }
    startTransition(async () => {
      const result = await saveRatesAction({ baseRateCents: baseCents, overrides: parsed });
      if (!result.ok) return setError(result.error);
      flash(result.toast);
      router.push("/dashboard/setup/payout");
    });
  }

  return (
    <div className="flex flex-col gap-[18px]">
      <Field label="Base rate (USD / hr)" htmlFor="rate">
        <div className="flex items-center gap-2">
          <span className="text-lg">$</span>
          <input
            id="rate"
            className="input max-w-[140px]"
            inputMode="numeric"
            value={base}
            onChange={(e) => setBase(e.target.value.replace(/[^\d]/g, ""))}
            placeholder="25"
            aria-describedby="rate-hint"
          />
          <span className="muted">/ hr</span>
        </div>
      </Field>
      <span id="rate-hint" className="muted -mt-3 text-[13px]">
        {typical?.typical
          ? `Typical for ${typical.name}: $${typical.typical[0] / 100}–${typical.typical[1] / 100}. `
          : ""}
        Whole dollars, ${props.fees.min / 100}–${props.fees.max / 100}.
      </span>

      {props.subjects.length > 1 && (
        <div className="flex flex-col gap-2">
          <span className="kicker">Per subject (optional)</span>
          {props.subjects.map((s) => (
            <div key={s.id} className="grid grid-cols-[1fr_140px] items-center gap-3">
              <label htmlFor={`rate-${s.id}`} className="text-sm font-semibold">
                {s.name}
              </label>
              <input
                id={`rate-${s.id}`}
                className="input"
                inputMode="numeric"
                value={overrides[s.id] ?? ""}
                placeholder={validBase ? `Base · $${base}/hr` : "Base rate"}
                onChange={(e) => setOverrides((o) => ({ ...o, [s.id]: e.target.value.replace(/[^\d]/g, "") }))}
              />
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-col gap-1.5 border border-divider p-4 text-sm" aria-live="polite">
        <div className="flex justify-between">
          <span>60 min at ${validBase ? base : "—"}</span>
          <span>{validBase ? money(baseCents) : "—"}</span>
        </div>
        <div className="muted flex justify-between">
          <span>TierUp fee ({props.fees.platformFeePct}%)</span>
          <span>{validBase ? `− ${money(fee)}` : "—"}</span>
        </div>
        <div className="flex justify-between border-t border-divider pt-1.5 font-semibold">
          <span>You receive</span>
          <span>{validBase ? money(baseCents - fee) : "—"}</span>
        </div>
      </div>
      <p className="muted m-0 text-[13px]">
        30-min sessions are billed at half the hourly rate. You can change your rate any time, and it applies to new bookings only.
      </p>

      <ErrorLine error={error} />
      <div className="flex justify-between">
        <Link href="/dashboard/setup" className="btn btn-ghost">
          ← Back
        </Link>
        <Button variant="primary" onClick={submit} disabled={pending}>
          {pending ? "Saving…" : "Next: payout method"}
        </Button>
      </div>
    </div>
  );
}

// ─── 2e: payout method ───────────────────────────────────────────────────────

type Schedule = "weekly" | "biweekly" | "monthly";
const SCHEDULES: [Schedule, string][] = [
  ["weekly", "Weekly, on Fridays"],
  ["biweekly", "Every 2 weeks"],
  ["monthly", "Monthly"],
];

export function PayoutForm(props: {
  minor: boolean;
  parentEmail: string | null;
  instantFeePct: number;
  current: { ref: string | null; enabled: boolean; provider: "stripe_bank" | "paypal" | "debit_instant" | null; last4: string | null; schedule: Schedule; holder: string | null };
}) {
  const flash = useToast();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [provider, setProvider] = useState<"stripe_bank" | "debit_instant">(props.current.provider === "debit_instant" ? "debit_instant" : "stripe_bank");
  const [schedule, setSchedule] = useState<Schedule>(props.current.schedule);
  const [sentTo, setSentTo] = useState<string | null>(null);

  const options = [
    { value: "stripe_bank" as const, title: "Bank account (direct deposit)", sub: "Free · arrives in 2–3 business days", tag: "Recommended" },
    { value: "debit_instant" as const, title: "Debit card (instant)", sub: `${props.instantFeePct}% fee · arrives in minutes`, tag: null },
  ];

  function go() {
    setError(null);
    startTransition(async () => {
      const result = await startPayoutAction({ provider, schedule });
      if (!result.ok) return setError(result.error);
      if ("url" in result) window.location.href = result.url;
      else setSentTo(result.parent);
    });
  }
  function saveSchedule() {
    setError(null);
    startTransition(async () => {
      const result = await savePayoutScheduleAction(schedule);
      if (!result.ok) return setError(result.error);
      flash(result.toast);
    });
  }

  const enabled = props.current.enabled;
  return (
    <div className="flex flex-col gap-[18px]">
      {enabled && (
        <p className="m-0 flex flex-wrap items-center gap-2 text-sm">
          <Tag tone="accent">✓ Payouts on</Tag>
          {props.current.provider === "debit_instant" ? "Debit card" : "Bank"} {props.current.last4 ? `••${props.current.last4}` : ""}
          {props.current.holder === "parent" && <span className="muted">· held by your parent or guardian</span>}
        </p>
      )}

      {!enabled && (
        <fieldset className="m-0 flex flex-col gap-3 border-0 p-0">
          <legend className="field-label mb-2">Where should your pay go?</legend>
          {options.map((o) => (
            <label key={o.value} className={clsx("radio card flex-row items-center gap-3 p-4", provider === o.value && "border-accent-2-500")}>
              <input type="radio" name="payout" checked={provider === o.value} onChange={() => setProvider(o.value)} />
              <span className="dot" />
              <span className="flex flex-1 flex-col">
                <b>{o.title}</b>
                <span className="muted text-[13px]">{o.sub}</span>
              </span>
              {o.tag && <Tag tone="accent-2">{o.tag}</Tag>}
            </label>
          ))}
        </fieldset>
      )}

      <Field label="Payout schedule" htmlFor="schedule">
        <select id="schedule" className="input max-w-[280px]" value={schedule} onChange={(e) => setSchedule(e.target.value as Schedule)}>
          {SCHEDULES.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </Field>

      <p className="muted m-0 text-[13px]">
        {props.minor && "Under 18: payouts go to an account a parent or guardian holds, and they set it up from their consent link. "}
        Bank and card details are held by Stripe, our payment provider, never stored by TierUp.
      </p>

      {sentTo && (
        <p role="status" className="m-0 border border-divider bg-accent-100 px-3 py-2 text-sm">
          We emailed {sentTo} a link to set up the account.
        </p>
      )}
      <ErrorLine error={error} />
      <div className="flex flex-wrap justify-between gap-2">
        <Link href="/dashboard/setup" className="btn btn-ghost">
          ← Back
        </Link>
        {enabled ? (
          <Button variant="primary" onClick={saveSchedule} disabled={pending}>
            Save schedule
          </Button>
        ) : (
          <Button variant="primary" onClick={go} disabled={pending}>
            {pending ? "One moment…" : props.minor ? `Email ${props.parentEmail ?? "my parent"} the setup link` : props.current.ref ? "Continue with Stripe" : "Set up with Stripe"}
          </Button>
        )}
      </div>
    </div>
  );
}

// ─── ID check ────────────────────────────────────────────────────────────────

export function IdCheckButton({ retry }: { retry: boolean }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="flex flex-col items-end gap-1">
      <Button
        variant="primary"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const result = await startIdCheckAction();
            if (!result.ok) return setError(result.error);
            window.location.href = result.url;
          })
        }
      >
        {pending ? "One moment…" : retry ? "Try the ID check again" : "Verify my ID"}
      </Button>
      <ErrorLine error={error} />
    </span>
  );
}

// ─── 2f: Google Meet ─────────────────────────────────────────────────────────

export function MeetForm(props: { email: string; addToCalendar: boolean; lobbyEnabled: boolean }) {
  const flash = useToast();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState(props.email);
  const [addToCalendar, setAddToCalendar] = useState(props.addToCalendar);
  const [lobbyEnabled, setLobbyEnabled] = useState(props.lobbyEnabled);
  return (
    <div className="flex flex-col gap-3.5">
      <p className="muted m-0 text-[13px]">
        Every paid booking gets its own private Google Meet link, created by TierUp and sent to you and your learner.
      </p>
      <Field label="Your Google account (for calendar invites)" htmlFor="g-email">
        <input id="g-email" type="email" className="input" placeholder="you@gmail.com" value={email} onChange={(e) => setEmail(e.target.value)} />
      </Field>
      <label className="radio">
        <input type="checkbox" checked={addToCalendar} onChange={(e) => setAddToCalendar(e.target.checked)} />
        <span className="dot" />
        Add sessions to my Google Calendar
      </label>
      <label className="radio">
        <input type="checkbox" checked={lobbyEnabled} onChange={(e) => setLobbyEnabled(e.target.checked)} />
        <span className="dot" />
        Learner waits in the lobby until I admit them
      </label>
      <span className="muted text-xs">Meet links are single-use and expire after the session.</span>
      <ErrorLine error={error} />
      <Button
        className="self-start"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            setError(null);
            const result = await saveMeetAction({ googleEmail: email, addToCalendar, lobbyEnabled });
            if (!result.ok) return setError(result.error);
            flash(result.toast);
          })
        }
      >
        Save
      </Button>
    </div>
  );
}
