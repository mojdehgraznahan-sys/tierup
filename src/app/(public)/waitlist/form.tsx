"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { joinWaitlistAction } from "./actions";

export function WaitlistForm({ independent }: { independent: boolean }) {
  const [email, setEmail] = useState("");
  const [schoolName, setSchoolName] = useState("");
  const [kind, setKind] = useState<"student" | "staff">("student");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (done) {
    return (
      <div role="status" className="wl-done">
        <p className="body">{done}</p>
        {independent && (
          <p className="small">
            Need help sooner? <Link href="/onboarding?role=learner&path=independent">Go independent</Link>: no school sign-up needed.
          </p>
        )}
      </div>
    );
  }

  return (
    <form
      className="wl-form"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const r = await joinWaitlistAction({ email, schoolName, kind });
          if (r.ok) setDone(r.toast);
          else setError(r.error);
        });
      }}
    >
      <div className="field">
        <label htmlFor="wl-school">Your school</label>
        <input id="wl-school" className="input" required value={schoolName} onChange={(e) => setSchoolName(e.target.value)} autoComplete="organization" />
      </div>
      <div className="field">
        <label htmlFor="wl-email">Your email</label>
        <input id="wl-email" className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
      </div>
      <fieldset className="wl-kind">
        <legend>I&apos;m a</legend>
        {(["student", "staff"] as const).map((k) => (
          <label key={k} className="radio">
            <input type="radio" name="kind" checked={kind === k} onChange={() => setKind(k)} />
            <span className="dot" />
            {k === "student" ? "Student" : "Teacher or staff"}
          </label>
        ))}
      </fieldset>
      {error && (
        <p role="alert" className="wl-error">
          {error}
        </p>
      )}
      <button type="submit" className="lpb b-gold" disabled={pending}>
        {pending ? "Joining…" : "Join the waitlist"}
      </button>
    </form>
  );
}
