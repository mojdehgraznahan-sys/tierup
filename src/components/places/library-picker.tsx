"use client";

import { useState, useTransition } from "react";
import { findLibrariesAction } from "@/app/(app)/places-actions";
import { milesText, RADIUS_MILES } from "@/lib/geo";

export type PickedLibrary = { id: string; name: string; city: string; state?: string; miles?: number };

type Props = {
  /** The chosen library ids. */
  value: string[];
  onChange: (ids: string[]) => void;
  /** Names for libraries chosen before (Settings), so they show before any search. */
  initial?: PickedLibrary[];
  tutor: boolean;
  /** Unique per page, for the field ids. */
  idPrefix?: string;
};

type Status = "idle" | "found" | "none" | "not_found" | "unavailable" | "error";

/**
 * "Where are you starting from?": type an address or ZIP code, or use the browser's location, and pick from the
 * libraries within 10 miles, nearest first (PLAN-nearby-libraries.md). The address goes to the server for the
 * search and is never saved.
 */
export function LibraryPicker({ value, onChange, initial = [], tutor, idPrefix = "lib" }: Props) {
  const [text, setText] = useState("");
  const [results, setResults] = useState<PickedLibrary[]>([]);
  const [status, setStatus] = useState<Status>("idle");
  const [message, setMessage] = useState<string | null>(null);
  const [known, setKnown] = useState<Record<string, PickedLibrary>>(() => Object.fromEntries(initial.map((l) => [l.id, l])));
  const [pending, startTransition] = useTransition();

  const search = (query: { text: string } | { lat: number; lng: number }) =>
    startTransition(async () => {
      setMessage(null);
      const r = await findLibrariesAction(query);
      if (!r.ok) {
        setStatus("error");
        setMessage(r.error);
        return;
      }
      const res = r.result;
      if (res.status === "found") {
        setResults(res.libraries);
        setKnown((k) => ({ ...k, ...Object.fromEntries(res.libraries.map((l) => [l.id, l])) }));
        setStatus(res.libraries.length ? "found" : "none");
      } else {
        setResults([]);
        setStatus(res.status);
      }
    });

  const useLocation = () => {
    if (!("geolocation" in navigator)) {
      setStatus("error");
      setMessage("This browser can't share your location. Type an address instead.");
      return;
    }
    setMessage(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => search({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => {
        setStatus("error");
        setMessage("Location is off for this site. Type an address or a ZIP code instead.");
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 },
    );
  };

  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  const shownIds = new Set(results.map((l) => l.id));
  const otherPicks = value.filter((id) => !shownIds.has(id)).map((id) => known[id] ?? { id, name: "A library you picked", city: "" });

  const note: Record<Exclude<Status, "idle" | "found" | "error">, string> = {
    none: `No TierUp libraries within ${RADIUS_MILES} miles of there yet. Try another address, or choose Online for now.`,
    not_found: "We couldn't find that address. Check it, or try a ZIP code.",
    unavailable: "We can't search for libraries right now. Try again in a little while, or choose Online for now.",
  };

  return (
    <div className="flex flex-col gap-2.5">
      <label htmlFor={`${idPrefix}-where`} className="text-sm font-semibold">
        Where are you starting from?
      </label>
      <div className="flex flex-wrap gap-2">
        <input
          id={`${idPrefix}-where`}
          className="input min-w-[220px] flex-1"
          placeholder="Street address or ZIP code"
          autoComplete="street-address"
          value={text}
          aria-describedby={`${idPrefix}-where-note`}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (text.trim().length >= 3) search({ text });
            }
          }}
        />
        <button type="button" className="btn btn-primary" disabled={pending || text.trim().length < 3} onClick={() => search({ text })}>
          {pending ? "Searching…" : "Find libraries"}
        </button>
        <button type="button" className="btn btn-ghost text-[13px]" disabled={pending} onClick={useLocation}>
          Use my location
        </button>
      </div>
      <span id={`${idPrefix}-where-note`} className="muted text-xs">
        We only use this to find libraries within {RADIUS_MILES} miles. It isn&apos;t saved or shown to anyone.
      </span>

      <div aria-live="polite" className="flex flex-col gap-2">
        {status === "found" && (
          <>
            <span className="text-[13px]">
              {tutor ? "Pick the libraries where you're willing to meet:" : "Pick libraries you'd like to meet at:"}
            </span>
            <div className="flex flex-wrap gap-2">
              {results.map((l) => {
                const on = value.includes(l.id);
                return (
                  <button key={l.id} type="button" className="chip" aria-pressed={on} title={`${l.city}${l.state ? `, ${l.state}` : ""}`} onClick={() => toggle(l.id)}>
                    {on && "✓ "}
                    {l.name} · {milesText(l.miles ?? 0)}
                  </button>
                );
              })}
            </div>
          </>
        )}
        {(status === "none" || status === "not_found" || status === "unavailable") && (
          <p role="status" className="m-0 border border-divider bg-accent-100 px-3 py-2 text-[13px]">
            {note[status]}
          </p>
        )}
        {status === "error" && message && (
          <p role="alert" className="m-0 border border-accent-2-300 bg-accent-2-100 px-3 py-2 text-[13px] text-accent-2-800">
            {message}
          </p>
        )}
      </div>

      {otherPicks.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-[13px]">Your picks</span>
          <div className="flex flex-wrap gap-2">
            {otherPicks.map((l) => (
              <button key={l.id} type="button" className="chip" onClick={() => toggle(l.id)} aria-label={`Remove ${l.name}`}>
                ✓ {l.name}
                {l.city ? ` · ${l.city}` : ""} ✕
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
