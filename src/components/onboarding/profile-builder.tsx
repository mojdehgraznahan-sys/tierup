"use client";

import type { Path, TeachingStyle } from "@prisma/client";
import { PathTutorCard } from "@/components/discovery/path-tutor-card";
import { Field } from "@/components/ui/primitives";
import { BIO_MAX, BIO_MIN, HEADLINE_MAX, TEACHING_STYLES, profileChecklist } from "@/lib/tutor-profile";

// The tutor profile builder (SPEC §3, wireframes 1ae and 2m): the form on the left, and on the right the exact
// browse card learners will see. Used by the onboarding "Your profile" step and by Dashboard › Edit profile.
// No photo or video (no uploads, by decision): the card shows initials.

export type ProfileDraft = {
  displayName: string;
  headline: string;
  bio: string;
  teachingStyles: TeachingStyle[];
  locationText: string;
};

type Props = {
  path: Path;
  value: ProfileDraft;
  onChange: (next: ProfileDraft) => void;
  /** School path: "12th grade · Lincoln HS" (read-only). */
  schoolLine: string;
  subjects: string[];
  /** Independent path: "$20/hr". */
  priceLabel?: string;
  /** Independent path: "Online + library", etc. */
  formatLabel?: string;
  /** Shown in place of the trust tag until it's earned. Leave out once it is (Edit profile). */
  pendingTag?: string;
  previewNote?: string;
};

export function ProfileBuilder(props: Props) {
  const v = props.value;
  const set = (patch: Partial<ProfileDraft>) => props.onChange({ ...v, ...patch });
  const school = props.path === "school";
  const checks = profileChecklist(v, props.path);
  const missing = checks.filter((c) => !c.done);

  return (
    <div className="grid gap-8 md:grid-cols-[minmax(0,1fr)_minmax(0,340px)]">
      <div className="flex flex-col gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name shown to learners" htmlFor="pf-name">
            <input id="pf-name" className="input" maxLength={40} value={v.displayName} onChange={(e) => set({ displayName: e.target.value })} autoComplete="off" />
          </Field>
          {school ? (
            <Field label="Grade and school" htmlFor="pf-loc">
              <input id="pf-loc" className="input" value={props.schoolLine} readOnly aria-readonly="true" />
            </Field>
          ) : (
            <Field label="City or area" htmlFor="pf-loc">
              <input id="pf-loc" className="input" maxLength={60} placeholder="e.g. Vienna, VA" value={v.locationText} onChange={(e) => set({ locationText: e.target.value })} />
            </Field>
          )}
        </div>
        <Field label="Headline" htmlFor="pf-head">
          <input
            id="pf-head"
            className="input"
            maxLength={HEADLINE_MAX}
            placeholder="e.g. I'll make Algebra make sense"
            value={v.headline}
            onChange={(e) => set({ headline: e.target.value })}
            aria-describedby="pf-head-count"
          />
          <span id="pf-head-count" className="muted mt-1 block text-xs">
            {v.headline.length}/{HEADLINE_MAX}
          </span>
        </Field>
        <Field label="About you" htmlFor="pf-bio">
          <textarea
            id="pf-bio"
            className="input min-h-[130px]"
            maxLength={BIO_MAX}
            placeholder="Your grades in these subjects, how you got good at them, what a session with you is like"
            value={v.bio}
            onChange={(e) => set({ bio: e.target.value })}
            aria-describedby="pf-bio-count"
          />
          <span id="pf-bio-count" className="muted mt-1 block text-xs">
            {v.bio.trim().length < BIO_MIN ? `At least ${BIO_MIN} characters · ` : ""}
            {v.bio.length}/{BIO_MAX}
          </span>
        </Field>
        <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
          <legend className="kicker mb-2">How you teach</legend>
          <div className="flex flex-wrap gap-2">
            {TEACHING_STYLES.map((s) => {
              const on = v.teachingStyles.includes(s.value);
              return (
                <button
                  key={s.value}
                  type="button"
                  className="chip"
                  aria-pressed={on}
                  onClick={() => set({ teachingStyles: on ? v.teachingStyles.filter((x) => x !== s.value) : [...v.teachingStyles, s.value] })}
                >
                  {on && "✓ "}
                  {s.label}
                </button>
              );
            })}
          </div>
        </fieldset>
        <p className="muted m-0 text-xs">
          Keep contact details out: no phone numbers, emails or social handles. Learners reach you through TierUp.
        </p>
      </div>

      <div className="flex flex-col gap-3 md:sticky md:top-6 md:self-start">
        <span className="kicker">Preview</span>
        <PathTutorCard
          label="Preview of your tutor card"
          tutor={{
            path: props.path,
            name: v.displayName.trim() || "Your name",
            meta: school ? props.schoolLine : v.locationText.trim() || "Your city or area",
            price: school ? "Free" : (props.priceLabel ?? "$—/hr"),
            headline: v.headline.trim() || "Your headline shows here",
            subjects: props.subjects.length ? props.subjects : ["Your subjects"],
            format: school ? "At school" : (props.formatLabel ?? "Online + library"),
            pendingTag: props.pendingTag,
          }}
        />
        {props.previewNote && <span className="muted text-xs">{props.previewNote}</span>}
        <span className="text-xs" aria-live="polite">
          {missing.length ? `Still needed: ${missing.map((c) => c.label).join(", ")}` : "✓ Your profile is complete"}
        </span>
      </div>
    </div>
  );
}
