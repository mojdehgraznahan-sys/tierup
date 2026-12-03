"use client";

import clsx from "clsx";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { z } from "zod";
import { finishOnboarding } from "@/app/onboarding/actions";
import { PROFILE_PAGE_CHECKS, ProfileBuilder, type ProfileDraft } from "@/components/onboarding/profile-builder";
import { GoogleRequired } from "@/components/app/google-required";
import { INDEPENDENT_NEEDS_GMAIL } from "@/lib/sign-in";
import { usePhone } from "@/lib/use-phone";
import { profileChecklist } from "@/lib/tutor-profile";
import { Button, Field } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import type { SchoolGroup, SubjectGroup } from "@/server/services/catalog";
import { US_STATES, dollars, independentAgeProblem, isMinor, offeringsPriceText, priceFor, rateProblem, type FeeConfig } from "@/server/policies/independent";
import { STEP_LABELS, nextLabel, onboardingSteps, type StepKey } from "@/lib/onboarding-steps";
import { tutorProfileSchema } from "@/lib/validation/tutor-profile";
import { firstIssue } from "@/lib/validation/onboarding";
import {
  COURSE_GRADES,
  STUDENT_GRADES,
  customKey,
  customName,
  emailDomain,
  isCustomKey,
  type ClassInfo,
  type OnboardingInput,
} from "@/lib/validation/onboarding";

// Sign-up (SPEC §2). The steps come from onboardingSteps(role, path); copy follows the v2 prototype.

type Role = "learner" | "tutor";
type PathChoice = "school" | "independent";
type Block = "before_school" | "lunch" | "after_school" | "evening" | "weekend";
type FormatChoice = "in_person" | "online" | "both";
type Meet = "online" | "in_person" | "both";
type CourseGrade = (typeof COURSE_GRADES)[number];
type Endorsement = { teacherEmail: string; courseGrade?: CourseGrade };

const SCHOOL_BLOCKS: { value: Block; label: string }[] = [
  { value: "before_school", label: "Before school" },
  { value: "lunch", label: "Lunch" },
  { value: "after_school", label: "After school" },
];
const INDEPENDENT_BLOCKS: { value: Block; label: string }[] = [
  { value: "after_school", label: "After school" },
  { value: "evening", label: "Evenings" },
  { value: "weekend", label: "Weekends" },
];
const MEET_OPTIONS: [Meet, string][] = [
  ["online", "Online"],
  ["in_person", "In person"],
  ["both", "Both"],
];
const NOT_LISTED = "__none";
const isEmail = (v: string) => z.string().email().safeParse(v.trim()).success;
const EMPTY_PROFILE: ProfileDraft = { displayName: "", headline: "", bio: "", teachingStyles: [], locationText: "" };

export type LibraryOption = { id: string; name: string; city: string };

type Props = {
  initialRole: Role;
  /** The sign-up link picked the role or path (?role=…&path=…): that choice wins over a saved draft. */
  pickedByLink: boolean;
  /** Adds the path step (INDEPENDENT_PATH=on). */
  independentEnabled: boolean;
  initialPath: PathChoice;
  /** "From $X/hr" on the independent path card. */
  minRateLabel: string;
  /** Adds the parent consent step on the school path (PARENT_CONSENT=true). */
  consentEnabled: boolean;
  /** SCHOOL_ONLINE=true: school students pick In person / Online / Both. Off: in person only, no picker. */
  schoolOnline: boolean;
  initialFirstName: string;
  initialLastName: string;
  accountEmail: string;
  schoolGroups: SchoolGroup[];
  subjectGroups: SubjectGroup[];
  /** Active public libraries, for "Where & when" (independent). */
  libraries: LibraryOption[];
  /** Fee settings, for the rate and the booking fee on "How you'll tutor". */
  fees: FeeConfig;
  /** STRIPE_CONNECT=on: "Through TierUp, with Stripe" can be offered. */
  stripeConnect: boolean;
  /** The account's linked Gmail Google login: the independent path needs one (PLAN.md §5b). */
  googleGmail: string | null;
};

/** What a reload keeps: everything typed so far (drafts persist until sign-up finishes). */
type Draft = {
  step: number;
  role: Role;
  path: PathChoice;
  birthDate: string;
  city: string;
  region: string;
  adultGrade: number | null;
  firstName: string;
  lastName: string;
  schoolId: string;
  waitlistName: string;
  grade: number;
  schoolEmail: string;
  selected: string[];
  customs: string[];
  endorsements: Record<string, Endorsement>;
  classes: Record<string, ClassInfo>;
  blocks: Block[];
  format: FormatChoice;
  parentEmail: string;
  sendSummaries: boolean;
  profile: ProfileDraft;
  schoolSpaces: string[];
  meet: Meet;
  libraryIds: string[];
  /** Independent tutors: tutor for pay, or volunteer (free, no Stripe). */
  /** "How you'll tutor": volunteering is on by default; paid tutoring is optional (paid directly and/or with Stripe). */
  volunteerOn: boolean;
  paidOn: boolean;
  payDirectOn: boolean;
  payStripeOn: boolean;
  rate: string;
  payoutProvider: "stripe_bank" | "debit_instant";
  payoutSchedule: "weekly" | "biweekly" | "monthly";
};

export function OnboardingWizard(props: Props) {
  const router = useRouter();
  const flash = useToast();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // Phones: which of the profile step's three short screens is showing (wireframe 1af).
  const [profilePage, setProfilePage] = useState(0);
  const phone = usePhone();
  const draftKey = `tierup-onboarding:${props.accountEmail.toLowerCase()}`;

  const [d, setD] = useState<Draft>(() => ({
    step: 0,
    role: props.initialRole,
    path: props.independentEnabled ? props.initialPath : "school",
    birthDate: "",
    city: "",
    region: "",
    adultGrade: null,
    firstName: props.initialFirstName,
    lastName: props.initialLastName,
    schoolId: "",
    waitlistName: "",
    grade: 10,
    schoolEmail: "",
    selected: [],
    customs: [],
    endorsements: {},
    classes: {},
    blocks: props.initialPath === "independent" ? ["evening"] : ["after_school"],
    format: "both",
    parentEmail: "",
    sendSummaries: true,
    profile: EMPTY_PROFILE,
    schoolSpaces: [],
    meet: "both",
    libraryIds: [],
    volunteerOn: true,
    paidOn: false,
    payDirectOn: true,
    payStripeOn: false,
    rate: "20",
    payoutProvider: "stripe_bank",
    payoutSchedule: "weekly",
  }));
  const set = (patch: Partial<Draft>) => {
    setError(null);
    setD((cur) => ({ ...cur, ...patch }));
  };

  // Drafts: restore once (a reload or a closed tab keeps your progress), then save on every change.
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    try {
      const saved = window.localStorage.getItem(draftKey);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<Draft>;
        // A link that picked a role or path wins over the saved draft's; then the draft restarts at step 1.
        setD((cur) => {
          if (!props.pickedByLink) return { ...cur, ...parsed };
          const same = parsed.role === cur.role && parsed.path === cur.path;
          return { ...cur, ...parsed, role: cur.role, path: cur.path, step: same ? (parsed.step ?? 0) : 0 };
        });
      }
    } catch {
      // A broken draft is ignored.
    }
  }, [draftKey, props.pickedByLink]);
  useEffect(() => {
    if (!restored.current) return;
    try {
      window.localStorage.setItem(draftKey, JSON.stringify(d));
    } catch {
      // Storage full or blocked: drafts just don't persist.
    }
  }, [d, draftKey]);

  const { role, path } = d;
  const independent = path === "independent";
  const tutor = role === "tutor";
  const birth = /^\d{4}-\d{2}-\d{2}$/.test(d.birthDate) ? new Date(`${d.birthDate}T00:00:00Z`) : null;
  // Independent under-18s always need consent; the school path only while PARENT_CONSENT is on.
  const needsConsent = independent ? !birth || isMinor(birth) : props.consentEnabled;
  // Under 18, a parent adds the direct-payment instructions and owns the Stripe account (decided 2026-12-02).
  const minorTutor = role === "tutor" && independent && (!birth || isMinor(birth));
  const STEPS = onboardingSteps({ role, path, independentEnabled: props.independentEnabled, needsConsent });
  const step = Math.min(d.step, STEPS.length - 1);
  const current: StepKey = STEPS[step]!;

  function choosePath(p: PathChoice) {
    set({ path: p, blocks: p === "independent" ? ["evening"] : ["after_school"] });
  }

  const allSchools = props.schoolGroups.flatMap((g) => g.schools);
  const school = allSchools.find((s) => s.id === d.schoolId);
  const subjectName = (key: string) =>
    isCustomKey(key) ? customName(key) : props.subjectGroups.flatMap((g) => g.subjects).find((s) => s.id === key)?.name ?? key;
  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  const rateCents = Math.round(Number(d.rate) * 100);
  const breakdown = Number.isFinite(rateCents) && rateCents > 0 ? priceFor(rateCents, 60, props.fees) : null;
  const meetLabel = d.meet === "both" ? "Online + library" : d.meet === "online" ? "Online only" : "Library only";

  function addOther(other: string) {
    const name = other.trim().replace(/\s+/g, " ");
    if (name.length < 2) return;
    const key = customKey(name);
    set({ customs: d.customs.includes(name) ? d.customs : [...d.customs, name], selected: d.selected.includes(key) ? d.selected : [...d.selected, key] });
  }
  const setEndorsement = (key: string, patch: Partial<Endorsement>) =>
    set({ endorsements: { ...d.endorsements, [key]: { ...(d.endorsements[key] ?? { teacherEmail: "" }), ...patch } } });
  const setClass = (key: string, patch: Partial<ClassInfo>) => set({ classes: { ...d.classes, [key]: { ...d.classes[key], ...patch } } });

  /** Client-side check for the current step; the server re-validates everything. */
  function stepError(): string | null {
    // Sign-in by path (PLAN.md §5b): the independent path needs a Gmail Google login linked first.
    if (current === "path" && independent && !props.googleGmail) return INDEPENDENT_NEEDS_GMAIL;
    if (current === "about") {
      if (!d.firstName.trim() || !d.lastName.trim()) return "Enter your first and last name.";
      if (!birth) return "Enter your date of birth.";
      const problem = independentAgeProblem(role, birth);
      if (problem) return problem;
      if (d.city.trim().length < 2) return "Enter your city.";
      if (!d.region) return "Pick your state.";
    }
    if (current === "school") {
      if (!d.firstName.trim() || !d.lastName.trim()) return "Enter your first and last name.";
      if (!d.schoolId) return "Pick your school.";
      if (d.schoolId === NOT_LISTED && d.waitlistName.trim().length < 2) return "Tell us your school's name.";
      if (d.schoolEmail && !isEmail(d.schoolEmail)) return "Check your school email.";
    }
    if (current === "subjects") {
      if (d.selected.length === 0) return "Pick at least one subject.";
      if (role === "learner" && !independent) {
        for (const key of d.selected) {
          const email = d.classes[key]?.teacherEmail?.trim() ?? "";
          if (!email) continue;
          if (!isEmail(email)) return `Check the teacher's email for ${subjectName(key)}.`;
          if (school?.staffDomain && emailDomain(email) !== school.staffDomain) return `Use your teacher's school email (…@${school.staffDomain}).`;
        }
      }
      if (tutor && !independent) {
        for (const key of d.selected) {
          const email = d.endorsements[key]?.teacherEmail?.trim() ?? "";
          if (!isEmail(email)) return `Add a teacher's email for ${subjectName(key)}.`;
          if (email.toLowerCase() === props.accountEmail.toLowerCase()) return "Your endorsing teacher can't be you.";
          if (school?.staffDomain && emailDomain(email) !== school.staffDomain) return `Use your teacher's school email (…@${school.staffDomain}).`;
        }
      }
    }
    if (current === "profile") {
      const r = tutorProfileSchema.safeParse(d.profile);
      if (!r.success) return firstIssue(r.error);
      if (independent && d.profile.locationText.trim().length < 2) return "Enter your city or area.";
    }
    if (current === "availability") {
      if (d.blocks.length === 0) return "Pick at least one time you're usually free.";
      if (tutor && school && school.spaces.length > 0 && d.schoolSpaces.length === 0) return "Pick at least one place where you'd like to tutor.";
      if (!needsConsent && role === "learner" && d.parentEmail.trim()) {
        if (!isEmail(d.parentEmail)) return "Check your parent's email.";
        if (d.parentEmail.trim().toLowerCase() === props.accountEmail.toLowerCase()) return "Enter your parent's email, not your own.";
      }
    }
    if (current === "where") {
      if (d.blocks.length === 0) return "Pick at least one time you're usually free.";
      if (tutor && d.meet !== "online" && d.libraryIds.length === 0) return "Pick at least one library where you'll meet.";
    }
    if (current === "rate") {
      if (!d.volunteerOn && !d.paidOn) return "Turn on volunteer or paid tutoring.";
      if (d.paidOn && !d.payDirectOn && !(d.payStripeOn && props.stripeConnect)) return "Pick at least one way to get paid, or turn paid tutoring off.";
    }
    if (current === "rate" && d.paidOn) {
      const problem = rateProblem(rateCents, props.fees);
      if (problem) return problem;
    }
    if (current === "consent") {
      if (!isEmail(d.parentEmail)) return "Enter your parent's email.";
      if (d.parentEmail.trim().toLowerCase() === props.accountEmail.toLowerCase()) return "Enter your parent's email, not your own.";
    }
    return null;
  }

  function goTo(i: number) {
    // Entering the profile step: start from what's known (name and last initial, city).
    if (STEPS[i] === "profile") {
      // Phones (1af): forward starts at the first short screen, back returns to the last.
      setProfilePage(i > step ? 0 : 2);
      const p = d.profile;
      const lastInitial = d.lastName.trim() ? ` ${d.lastName.trim()[0]!.toUpperCase()}.` : "";
      set({
        step: i,
        profile: {
          ...p,
          displayName: p.displayName || `${d.firstName.trim()}${lastInitial}`,
          locationText: p.locationText || (d.city.trim() && d.region ? `${d.city.trim()}, ${d.region}` : ""),
        },
      });
    } else {
      set({ step: i });
    }
    window.scrollTo(0, 0);
  }

  function next() {
    // Phones: the profile step is three short screens; check this one and move to the next.
    if (current === "profile" && phone && profilePage < 2) {
      const open = profileChecklist(d.profile, independent ? "independent" : "school").find(
        (c) => PROFILE_PAGE_CHECKS[profilePage]!.includes(c.key) && !c.done,
      );
      setError(open ? `Still needed: ${open.label}` : null);
      if (open) return;
      setProfilePage(profilePage + 1);
      window.scrollTo(0, 0);
      return;
    }
    const problem = stepError();
    setError(problem);
    if (problem) return;
    if (step < STEPS.length - 1) return goTo(step + 1);

    const consent = needsConsent ? { parentEmail: d.parentEmail, sendSummaries: d.sendSummaries } : {};
    const profile = tutor ? { profile: { ...d.profile, locationText: independent ? d.profile.locationText : undefined } } : {};
    const input: OnboardingInput = independent
      ? {
          role,
          path,
          firstName: d.firstName,
          lastName: d.lastName,
          grade: d.adultGrade,
          birthDate: d.birthDate,
          city: d.city,
          region: d.region as (typeof US_STATES)[number],
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          subjectKeys: d.selected,
          blocks: d.blocks,
          format: "online",
          meet: d.meet,
          libraryIds: d.meet === "online" ? [] : d.libraryIds,
          ...(tutor
            ? {
                volunteerOn: d.volunteerOn,
                paidOn: d.paidOn,
                payDirectOn: d.payDirectOn,
                payStripeOn: d.payStripeOn && props.stripeConnect,
                ...(d.paidOn ? { rateCents, payoutProvider: d.payoutProvider, payoutSchedule: d.payoutSchedule } : {}),
              }
            : {}),
          ...profile,
          ...consent,
        }
      : {
          role,
          path,
          firstName: d.firstName,
          lastName: d.lastName,
          school: d.schoolId === NOT_LISTED ? { kind: "unlisted", schoolName: d.waitlistName } : { kind: "listed", schoolId: d.schoolId },
          grade: d.grade,
          schoolEmail: d.schoolEmail,
          subjectKeys: d.selected,
          endorsements: tutor ? Object.fromEntries(d.selected.map((k) => [k, d.endorsements[k]!])) : {},
          classes: role === "learner" ? Object.fromEntries(d.selected.filter((k) => d.classes[k]).map((k) => [k, d.classes[k]!])) : {},
          blocks: d.blocks,
          format: d.format,
          schoolSpaces: tutor ? d.schoolSpaces : [],
          ...profile,
          ...(needsConsent ? consent : role === "learner" && d.parentEmail.trim() ? { parentEmail: d.parentEmail } : {}),
        };
    startTransition(async () => {
      const result = await finishOnboarding(input);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      try {
        window.localStorage.removeItem(draftKey);
      } catch {}
      flash(result.toast);
      router.push(result.redirectTo);
    });
  }

  function back() {
    setError(null);
    if (current === "profile" && phone && profilePage > 0) return setProfilePage(profilePage - 1);
    if (step === 0) router.push("/");
    else goTo(step - 1);
  }

  const groups = [...props.subjectGroups, ...(d.customs.length ? [{ name: "Other", subjects: d.customs.map((c) => ({ id: customKey(c), name: c })) }] : [])];
  const firstTeacher = d.selected.map((k) => d.endorsements[k]?.teacherEmail?.trim()).find((e) => e && isEmail(e));
  const schoolLine = [`${d.grade}th grade`, school?.name ?? (d.waitlistName.trim() || null)].filter(Boolean).join(" · ");

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 border-b border-divider pt-3 pb-7">
        <ol className="m-0 flex list-none flex-wrap gap-2 p-0" aria-label="Sign-up steps">
          {STEPS.map((key, i) => (
            <li
              key={key}
              aria-current={i === step ? "step" : undefined}
              className={clsx("tag px-3 py-[5px] text-xs", i === step ? "tag-outline" : i < step ? "tag-accent" : "tag-neutral")}
            >
              {i + 1} {STEP_LABELS[key]}
            </li>
          ))}
        </ol>
        {props.independentEnabled && step > 0 && (
          <span className={clsx("tag ml-auto px-3 py-[5px] text-xs", independent ? "tag-accent-2" : "tag-accent")}>
            {independent ? "Independent path" : "School path"}
          </span>
        )}
      </div>

      <div className={clsx("flex flex-col gap-[18px] py-9", current === "profile" ? "max-w-[900px]" : "max-w-[600px]")}>
        {current === "role" && (
          <>
            <h2>How will you use TierUp?</h2>
            {(
              [
                ["learner", "I need help", "Find tutors for my classes"],
                ["tutor", "I want to tutor", props.independentEnabled ? "For service hours through my school, or for pay on my own" : "Help others and earn service hours"],
              ] as const
            ).map(([value, title, sub]) => (
              <label key={value} className="radio card flex-row p-4">
                <input type="radio" name="role" checked={role === value} onChange={() => set({ role: value })} />
                <span className="dot" />
                <span className="flex flex-col">
                  <b>{title}</b>
                  <span className="muted text-[13px]">{sub}</span>
                </span>
              </label>
            ))}
          </>
        )}

        {current === "path" && (
          <>
            <PathStep role={role} path={path} onChange={choosePath} minRateLabel={props.minRateLabel} consentEnabled={props.consentEnabled} />
            {independent && <GoogleRequired next={`/onboarding?role=${role}&path=independent`} gmail={props.googleGmail} />}
          </>
        )}

        {current === "about" && (
          <>
            <h2>About you</h2>
            <div className="grid grid-cols-2 gap-3">
              <Field label="First name" htmlFor="first">
                <input id="first" className="input" value={d.firstName} onChange={(e) => set({ firstName: e.target.value })} autoComplete="given-name" />
              </Field>
              <Field label="Last name" htmlFor="last">
                <input id="last" className="input" value={d.lastName} onChange={(e) => set({ lastName: e.target.value })} autoComplete="family-name" />
              </Field>
            </div>
            <p className="muted -mt-2 m-0 text-xs">Others see your first name and last initial.</p>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Date of birth" htmlFor="dob">
                <input id="dob" type="date" className="input" value={d.birthDate} onChange={(e) => set({ birthDate: e.target.value })} autoComplete="bday" />
              </Field>
              <Field label="Grade" htmlFor="igrade">
                <select id="igrade" className="input" value={d.adultGrade ?? ""} onChange={(e) => set({ adultGrade: e.target.value ? Number(e.target.value) : null })}>
                  <option value="">Not in high school</option>
                  {STUDENT_GRADES.map((g) => (
                    <option key={g} value={g}>
                      {g}th
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <p className="muted -mt-2 m-0 text-xs">
              {tutor ? "Independent tutors need to be 13 or older. " : "Independent learners need to be 13 or older. "}Under 18, a parent approves your account
              {tutor
                ? props.stripeConnect
                  ? " and holds the account your pay goes to."
                  : " and adds your payment instructions if you tutor for pay."
                : " and each paid booking."}
            </p>
            <div className="grid grid-cols-[1fr_120px] gap-3">
              <Field label="City" htmlFor="city">
                <input id="city" className="input" value={d.city} maxLength={60} onChange={(e) => set({ city: e.target.value })} autoComplete="address-level2" />
              </Field>
              <Field label="State" htmlFor="region">
                <select id="region" className="input" value={d.region} onChange={(e) => set({ region: e.target.value })} autoComplete="address-level1">
                  <option value="" disabled>
                    State
                  </option>
                  {US_STATES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          </>
        )}

        {current === "school" && (
          <>
            <h2>Which school do you go to?</h2>
            <div className="grid grid-cols-2 gap-3">
              <Field label="First name" htmlFor="first">
                <input id="first" className="input" value={d.firstName} onChange={(e) => set({ firstName: e.target.value })} autoComplete="given-name" />
              </Field>
              <Field label="Last name" htmlFor="last">
                <input id="last" className="input" value={d.lastName} onChange={(e) => set({ lastName: e.target.value })} autoComplete="family-name" />
              </Field>
            </div>
            <p className="muted -mt-2 m-0 text-xs">Other students see your first name and last initial.</p>
            <Field label="School" htmlFor="school">
              <select id="school" className="input" value={d.schoolId} onChange={(e) => set({ schoolId: e.target.value, schoolSpaces: [] })}>
                <option value="" disabled>
                  Select your school
                </option>
                {props.schoolGroups.map((g) => (
                  <optgroup key={g.label} label={g.label}>
                    {g.schools.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
                <option value={NOT_LISTED}>My school isn&apos;t listed</option>
              </select>
            </Field>
            {d.schoolId === NOT_LISTED && (
              <>
                <span className="muted text-[13px]">
                  We&apos;ll add your school to the waitlist. Tutoring opens there once a teacher signs up.
                  {props.independentEnabled && " Want to start now? Go back and choose the independent path."}
                </span>
                <Field label="School name" htmlFor="wl">
                  <input id="wl" className="input" value={d.waitlistName} onChange={(e) => set({ waitlistName: e.target.value })} />
                </Field>
              </>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Field label="Grade" htmlFor="grade">
                <select id="grade" className="input" value={d.grade} onChange={(e) => set({ grade: Number(e.target.value) })}>
                  {STUDENT_GRADES.map((g) => (
                    <option key={g} value={g}>
                      {g}th
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="School email (optional)" htmlFor="semail">
                <input id="semail" type="email" className="input" placeholder="you@school.org" value={d.schoolEmail} onChange={(e) => set({ schoolEmail: e.target.value })} />
              </Field>
            </div>
          </>
        )}

        {current === "subjects" && (
          <SubjectsStep
            role={role}
            independent={independent}
            groups={groups}
            selected={d.selected}
            onToggle={(id) => set({ selected: toggle(d.selected, id) })}
            onAddOther={addOther}
            subjectName={subjectName}
            staffDomain={school?.staffDomain}
            classes={d.classes}
            setClass={setClass}
            endorsements={d.endorsements}
            setEndorsement={setEndorsement}
            firstTeacher={firstTeacher}
          />
        )}

        {current === "profile" && (
          <>
            <div>
              <span className="kicker">New step</span>
              <h2 className="mt-1">Create your tutor profile</h2>
              <p className="muted m-0 mt-1 text-sm">This is what learners see before they book you. You can edit it any time from your dashboard.</p>
            </div>
            <ProfileBuilder
              path={path}
              value={d.profile}
              onChange={(profile) => set({ profile })}
              schoolLine={schoolLine}
              subjects={d.selected.map(subjectName)}
              priceLabel={
                independent
                  ? offeringsPriceText({ volunteer: d.volunteerOn, paid: d.paidOn && !!breakdown, rateCents: breakdown ? rateCents : null })
                  : breakdown
                    ? `${dollars(rateCents)}/hr`
                    : undefined
              }
              formatLabel={meetLabel}
              pendingTag={
                independent
                  ? d.volunteerOn && d.paidOn
                    ? "Approval pending · Volunteer + paid"
                    : d.volunteerOn
                      ? "Approval pending · Volunteer"
                      : "Approval pending"
                  : "Teacher approval pending"
              }
              phonePage={profilePage}
              previewNote={
                independent
                  ? "Your profile goes live once TierUp's safety team approves it."
                  : "Your profile goes live once a teacher approves your first subject."
              }
            />
          </>
        )}

        {current === "availability" && (
          <>
            <h2>When are you free at school?</h2>
            <div className="flex flex-wrap gap-2">
              {SCHOOL_BLOCKS.map((b) => {
                const on = d.blocks.includes(b.value);
                return (
                  <button key={b.value} type="button" className="chip" aria-pressed={on} onClick={() => set({ blocks: toggle(d.blocks, b.value) })}>
                    {on && "✓ "}
                    {b.label}
                  </button>
                );
              })}
            </div>
            {props.schoolOnline ? (
              <div className="field">
                <span className="field-label">Format</span>
                <div className="seg" role="radiogroup" aria-label="Format">
                  {(
                    [
                      ["in_person", "In person"],
                      ["online", "Online"],
                      ["both", "Both"],
                    ] as const
                  ).map(([value, label]) => (
                    <label key={value} className="seg-opt">
                      <input type="radio" name="format" checked={d.format === value} onChange={() => set({ format: value })} />
                      {label}
                    </label>
                  ))}
                </div>
              </div>
            ) : (
              <p className="m-0 border border-accent-300 bg-accent-100 px-3 py-2 text-sm text-accent-800">
                📍 School sessions happen in person at your school, in spaces your school approves: the library, the learning commons and some classrooms.
                No home visits and no online sessions on this path.
              </p>
            )}
            {tutor && school && school.spaces.length > 0 && (
              <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
                <legend className="field-label mb-2">Where you&apos;d like to tutor</legend>
                <div className="flex flex-wrap gap-2">
                  {school.spaces.map((s) => {
                    const on = d.schoolSpaces.includes(s);
                    return (
                      <button key={s} type="button" className="chip" aria-pressed={on} onClick={() => set({ schoolSpaces: toggle(d.schoolSpaces, s) })}>
                        {on && "✓ "}
                        {s}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            )}
            <p className="muted m-0 text-[13px]">You can fine-tune exact days and times later in Settings.</p>
            {!needsConsent && role === "learner" && (
              <Field label="Parent or guardian email (optional)" htmlFor="fyi-parent">
                <input id="fyi-parent" type="email" className="input" placeholder="parent@email.com" value={d.parentEmail} onChange={(e) => set({ parentEmail: e.target.value })} />
                <span className="muted mt-1 block text-xs">They&apos;ll get a short summary after each session, as an FYI. They can turn these off anytime.</span>
              </Field>
            )}
          </>
        )}

        {current === "where" && (
          <>
            <h2>Where and when do you want to meet?</h2>
            <div className="field">
              <span className="field-label" id="meet-label">
                How you meet
              </span>
              <div className="seg self-start" role="radiogroup" aria-labelledby="meet-label">
                {MEET_OPTIONS.map(([value, label]) => (
                  <label key={value} className="seg-opt">
                    <input type="radio" name="meet" checked={d.meet === value} onChange={() => set({ meet: value })} />
                    {label}
                  </label>
                ))}
              </div>
            </div>
            {d.meet !== "in_person" && (
              <div className="card gap-1.5 p-4">
                <b>Online · Google Meet</b>
                <span className="muted text-[13px]">
                  {tutor
                    ? "TierUp creates a private, single-use Meet link for every booking. You don't need to connect anything."
                    : "Each session gets a private, single-use Meet link after you pay. Only you and your tutor can join."}
                </span>
              </div>
            )}
            {d.meet !== "online" && (
              <fieldset className="card m-0 gap-2 p-4">
                <legend className="sr-only">Libraries</legend>
                <b>In person · public libraries</b>
                <span className="muted text-[13px]">
                  {tutor ? "Pick the public libraries where you're willing to meet." : "Pick libraries near you. We'll show tutors who meet there."}
                </span>
                <div className="flex flex-wrap gap-2">
                  {props.libraries.map((l) => {
                    const on = d.libraryIds.includes(l.id);
                    return (
                      <button
                        key={l.id}
                        type="button"
                        className="chip"
                        aria-pressed={on}
                        title={l.city}
                        onClick={() => set({ libraryIds: toggle(d.libraryIds, l.id) })}
                      >
                        {on && "✓ "}
                        {l.name}
                      </button>
                    );
                  })}
                </div>
                <span className="text-[13px]">Only public places with staff around. Never at someone&apos;s home.</span>
              </fieldset>
            )}
            <span className="kicker">Usual times</span>
            <div className="flex flex-wrap gap-2">
              {INDEPENDENT_BLOCKS.map((b) => {
                const on = d.blocks.includes(b.value);
                return (
                  <button key={b.value} type="button" className="chip" aria-pressed={on} onClick={() => set({ blocks: toggle(d.blocks, b.value) })}>
                    {on && "✓ "}
                    {b.label}
                  </button>
                );
              })}
            </div>
            <p className="muted m-0 text-[13px]">You can set exact days and times later in Settings.</p>
          </>
        )}

        {current === "rate" && (
          <>
            <div>
              <h2>How you&apos;ll tutor</h2>
              <p className="muted m-0 mt-1 text-[13px]">
                Every independent tutor starts as a volunteer. Paid tutoring is optional, like a summer tutoring job. You can turn either one on or off
                later from your dashboard.
              </p>
            </div>
            <label className="radio card flex-row items-start p-4">
              <input type="checkbox" checked={d.volunteerOn} onChange={(e) => set({ volunteerOn: e.target.checked })} />
              <span className="dot mt-[3px] rounded-sm" />
              <span className="flex flex-col gap-1.5">
                <span className="tag tag-neutral self-start">Volunteer · Free · on by default</span>
                <b className="font-heading text-xl font-semibold">Volunteer tutoring</b>
                <span className="muted text-[13px] leading-normal">
                  Free for learners. Every confirmed session goes into a volunteer-hours log you can download. It&apos;s kept by TierUp and confirmed by
                  learners, not signed by a teacher.
                </span>
              </span>
            </label>
            <label className="radio card flex-row items-start p-4">
              <input type="checkbox" checked={d.paidOn} onChange={(e) => set({ paidOn: e.target.checked })} />
              <span className="dot mt-[3px] rounded-sm" />
              <span className="flex flex-col gap-1.5">
                <span className="tag tag-accent-2 self-start">Paid · optional</span>
                <b className="font-heading text-xl font-semibold">Paid tutoring</b>
                <span className="muted text-[13px] leading-normal">
                  Put an hourly rate on your profile, from {dollars(props.fees.minRateCents)}. Learners can book you for free volunteer sessions, paid
                  ones, or both.
                </span>
              </span>
            </label>
            {d.paidOn && (
              <div className="flex flex-col gap-3.5 border-l-2 border-accent-2-300 pl-4">
                <div className="grid items-end gap-3 sm:grid-cols-[160px_1fr]">
                  <Field label="Hourly rate (USD)" htmlFor="rate">
                    <input
                      id="rate"
                      className="input"
                      type="number"
                      inputMode="numeric"
                      min={props.fees.minRateCents / 100}
                      max={props.fees.maxRateCents / 100}
                      step={1}
                      value={d.rate}
                      onChange={(e) => set({ rate: e.target.value })}
                    />
                  </Field>
                  <span className="muted pb-2 text-[13px]">Most independent tutors charge $15–30/hr. A 30-min session costs half.</span>
                </div>
                <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
                  <legend className="kicker mb-2">How you get paid (pick one or both)</legend>
                  <label className="radio card flex-row items-start p-3">
                    <input type="checkbox" checked={d.payDirectOn} onChange={(e) => set({ payDirectOn: e.target.checked })} />
                    <span className="dot mt-[3px] rounded-sm" />
                    <span className="flex flex-col gap-1">
                      <b>Directly, parent to parent</b>
                      <span className="muted text-[13px] leading-normal">
                        Venmo, Zelle or cash, arranged between families. No setup: {minorTutor ? "your parent adds payment instructions from their consent email" : "you add payment instructions from your dashboard"}, and
                        only a learner&apos;s parent sees them, after a booking. You keep the full rate
                        {props.fees.bookingFeeCents ? `; the learner pays TierUp a ${dollars(props.fees.bookingFeeCents)} booking fee` : ""}.
                      </span>
                    </span>
                  </label>
                  {props.stripeConnect && (
                    <label className="radio card flex-row items-start p-3">
                      <input type="checkbox" checked={d.payStripeOn} onChange={(e) => set({ payStripeOn: e.target.checked })} />
                      <span className="dot mt-[3px] rounded-sm" />
                      <span className="flex flex-col gap-1">
                        <b>Through TierUp, with Stripe (optional)</b>
                        <span className="muted text-[13px] leading-normal">
                          Card payments held until the session happens, refunds handled by TierUp, payouts to a bank account.
                          {breakdown ? ` You receive ${dollars(breakdown.tutorCents)} per hour after TierUp's ${props.fees.platformFeePct}% fee.` : ""} Under
                          18, a parent or guardian owns the Stripe account, so approval can take a few days. It never blocks volunteer or direct sessions.
                        </span>
                      </span>
                    </label>
                  )}
                </fieldset>
                {d.payStripeOn && props.stripeConnect && (
                  <div className="card flex-row flex-wrap items-center justify-between gap-2.5 p-3 text-sm">
                    <span>Stripe not set up yet</span>
                    <span className="muted text-[13px]">
                      {minorTutor ? "Your parent or guardian sets it up from their consent email, after you finish." : "You'll start Stripe setup right after you finish."}
                    </span>
                  </div>
                )}
                {!d.payDirectOn && !(d.payStripeOn && props.stripeConnect) && (
                  <p className="m-0 text-sm text-accent-2-800">Pick at least one way to get paid, or turn paid tutoring off.</p>
                )}
              </div>
            )}
          </>
        )}

        {current === "consent" && (
          <>
            <h2>Parent or guardian consent</h2>
            <p className="muted m-0">{consentCopy(role, independent, props.stripeConnect)}</p>
            <Field label="Parent email" htmlFor="pemail">
              <input id="pemail" type="email" className="input" placeholder="parent@email.com" value={d.parentEmail} onChange={(e) => set({ parentEmail: e.target.value })} />
            </Field>
            <label className="radio">
              <input type="checkbox" checked={d.sendSummaries} onChange={(e) => set({ sendSummaries: e.target.checked })} />
              <span className="dot" />
              Send them session summaries
            </label>
            {independent && role === "learner" && <p className="m-0 text-sm">✓ Your parent approves each paid booking before it&apos;s confirmed. Free volunteer sessions just send them a heads-up.</p>}
          </>
        )}

        {error && (
          <p role="alert" className="m-0 border border-accent-2-300 bg-accent-2-100 px-3 py-2 text-sm text-accent-2-800">
            {error}
          </p>
        )}

        <div className="flex justify-between pt-3">
          <Button variant="ghost" onClick={back} disabled={pending}>
            ← Back
          </Button>
          <Button variant="primary" className="px-[18px] py-[9px]" onClick={next} disabled={pending}>
            {pending ? "Finishing…" : current === "profile" && phone && profilePage < 2 ? "Next" : nextLabel(STEPS, step)}
          </Button>
        </div>
        {current === "role" && (
          <p className="muted m-0 text-[13px]">
            Are you a teacher? <Link href="/for-schools">Set up your school</Link>.
          </p>
        )}
      </div>
    </>
  );
}

/** The consent step's explanation, per role and path (prototype). */
function consentCopy(role: Role, independent: boolean, stripeConnect: boolean): string {
  if (independent) {
    return role === "tutor"
      ? stripeConnect
        ? "We'll send them a consent link. If you're paid directly, they add the payment instructions there; if you use Stripe, they own that account. You can finish your profile now, but you won't be listed until they approve."
        : "We'll send them a consent link. If you tutor for pay, they add the payment instructions there. You can finish your profile now, but you won't be listed until they approve."
      : "We'll send them a consent link. They approve each paid booking before it's confirmed. You can browse in the meantime.";
  }
  return role === "tutor"
    ? "We'll send them a consent link, and your teachers get approval requests for each subject. You can tutor once both approve."
    : "We'll send them a consent link. You can browse in the meantime, but you can't book until they approve.";
}

function SubjectsStep(p: {
  role: Role;
  independent: boolean;
  groups: SubjectGroup[];
  selected: string[];
  onToggle: (id: string) => void;
  onAddOther: (name: string) => void;
  subjectName: (key: string) => string;
  staffDomain?: string;
  classes: Record<string, ClassInfo>;
  setClass: (key: string, patch: Partial<ClassInfo>) => void;
  endorsements: Record<string, Endorsement>;
  setEndorsement: (key: string, patch: Partial<Endorsement>) => void;
  firstTeacher?: string;
}) {
  const [other, setOther] = useState("");
  const add = () => {
    p.onAddOther(other);
    setOther("");
  };
  return (
    <>
      <h2>{p.role === "tutor" ? "What can you teach?" : "What do you need help with?"}</h2>
      <span className="muted text-[13px]">{p.selected.length ? `${p.selected.length} selected` : "Pick as many as you like"}</span>
      {p.groups.map((g) => (
        <div key={g.name} className="flex flex-col gap-2">
          <span className="kicker">{g.name}</span>
          <div className="flex flex-wrap gap-2">
            {g.subjects.map((s) => {
              const on = p.selected.includes(s.id);
              return (
                <button key={s.id} type="button" className="chip" aria-pressed={on} onClick={() => p.onToggle(s.id)}>
                  {on && "✓ "}
                  {s.name}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      <Field label="Other" htmlFor="other">
        <div className="flex gap-2">
          <input
            id="other"
            className="input"
            placeholder="Type a course that isn't listed"
            value={other}
            maxLength={60}
            onChange={(e) => setOther(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add();
              }
            }}
          />
          <Button type="button" onClick={add}>
            Add
          </Button>
        </div>
      </Field>

      {p.role === "tutor" && p.independent && (
        <p className="muted m-0 border-t border-divider pt-4 text-[13px]">
          No teacher approval on the independent path. Your subjects go live once your profile is done and TierUp&apos;s safety team approves it.
        </p>
      )}

      {p.role === "learner" && !p.independent && p.selected.length > 0 && (
        <div className="flex flex-col gap-3 border-t border-divider pt-4">
          <span className="kicker">Your classes (optional)</span>
          <p className="muted m-0 text-[13px]">
            Add your class and teacher, and your teacher gets a weekly summary of what you worked on with tutors.
            {p.staffDomain && ` Use their school email (…@${p.staffDomain}).`}
          </p>
          {p.selected.map((key) => (
            <div key={key} className="grid gap-2 sm:grid-cols-[150px_1fr_1fr_1fr] sm:items-end">
              <span className="text-sm font-semibold sm:pb-2">{p.subjectName(key)}</span>
              <input aria-label={`Class for ${p.subjectName(key)}`} className="input" maxLength={60} placeholder="Class (e.g. Period 3)" value={p.classes[key]?.className ?? ""} onChange={(e) => p.setClass(key, { className: e.target.value })} />
              <input aria-label={`Teacher name for ${p.subjectName(key)}`} className="input" maxLength={80} placeholder="Teacher name" value={p.classes[key]?.teacherName ?? ""} onChange={(e) => p.setClass(key, { teacherName: e.target.value })} />
              <input aria-label={`Teacher email for ${p.subjectName(key)}`} type="email" className="input" placeholder="teacher@school.org" value={p.classes[key]?.teacherEmail ?? ""} onChange={(e) => p.setClass(key, { teacherEmail: e.target.value })} />
            </div>
          ))}
        </div>
      )}

      {p.role === "tutor" && !p.independent && (
        <div className="flex flex-col gap-3 border-t border-divider pt-4">
          <span className="kicker">Endorsing teachers</span>
          <p className="muted m-0 text-[13px]">
            Each subject needs approval from one of your teachers. We&apos;ll email them a one-click link after you finish.
            {p.staffDomain && ` Use their school email (…@${p.staffDomain}).`}
          </p>
          {p.selected.length === 0 && <span className="muted text-[13px]">Pick a subject above first.</span>}
          {p.selected.map((key) => (
            <div key={key} className="grid grid-cols-[1fr_auto] gap-2 sm:grid-cols-[150px_1fr_auto] sm:items-end">
              <span className="col-span-2 text-sm font-semibold sm:col-span-1 sm:pb-2">{p.subjectName(key)}</span>
              <input
                aria-label={`Teacher email for ${p.subjectName(key)}`}
                type="email"
                className="input"
                placeholder="teacher@school.org"
                value={p.endorsements[key]?.teacherEmail ?? ""}
                onChange={(e) => p.setEndorsement(key, { teacherEmail: e.target.value })}
              />
              <select
                aria-label={`Your grade in ${p.subjectName(key)}`}
                className="input w-auto"
                value={p.endorsements[key]?.courseGrade ?? ""}
                onChange={(e) => p.setEndorsement(key, { courseGrade: (e.target.value || undefined) as CourseGrade | undefined })}
              >
                <option value="">Your grade</option>
                {COURSE_GRADES.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </div>
          ))}
          {p.firstTeacher && p.selected.length > 1 && (
            <button type="button" className="btn btn-ghost self-start text-[13px]" onClick={() => p.selected.forEach((k) => p.setEndorsement(k, { teacherEmail: p.firstTeacher! }))}>
              Use {p.firstTeacher} for all subjects
            </button>
          )}
        </div>
      )}
    </>
  );
}

const PATH_COPY: Record<Role, Record<PathChoice, string>> = {
  tutor: {
    school:
      "Tutor students at your school, in person in the library or a classroom. Each subject is approved by one of your teachers, and they sign off your service hours. Unpaid.",
    independent:
      "No school or teacher approval needed. Start as a volunteer, and add paid tutoring at your own rate if you like, paid directly between families. Meet online on Google Meet or in person at a public library. TierUp's safety team approves every tutor, and you sign in with your Gmail account.",
  },
  learner: {
    school: "Free help from teacher-approved students at your school. Sessions happen in person at school: the library, the learning commons or a classroom.",
    independent: "Book tutors approved by TierUp from anywhere in the DMV. Volunteers are free; some tutors charge a rate, paid directly between families. Meet online on Google Meet or in person at a public library. You sign in with your Gmail account.",
  },
};

/** Screens 2a (desktop) and 2b (mobile): pick a path, and see how the next steps differ. */
function PathStep(props: { role: Role; path: PathChoice; onChange: (p: PathChoice) => void; minRateLabel: string; consentEnabled: boolean }) {
  const tutor = props.role === "tutor";
  const ahead = (p: PathChoice) =>
    onboardingSteps({ role: props.role, path: p, independentEnabled: true, needsConsent: p === "independent" || props.consentEnabled })
      .filter((k) => k !== "role" && k !== "path")
      .map((k) => (k === "consent" && p === "independent" ? "Parent consent (under 18)" : STEP_LABELS[k]))
      .join(" → ");
  return (
    <>
      <h2>{tutor ? "How do you want to tutor?" : "How do you want to get help?"}</h2>
      <p className="muted -mt-2 m-0 text-[13px]">You can add the other path later in Settings.</p>
      <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Path">
        {(["school", "independent"] as const).map((p) => {
          const on = props.path === p;
          const indep = p === "independent";
          return (
            <label key={p} className={clsx("radio card flex-row items-start gap-3 p-4", on && (indep ? "border-accent-2-500" : "border-accent-500"))}>
              <input type="radio" name="path" checked={on} onChange={() => props.onChange(p)} />
              <span className="dot mt-1" />
              <span className="flex flex-col gap-1.5">
                <span className={clsx("tag self-start text-xs", indep ? "tag-accent-2" : "tag-accent")}>{indep ? "Independent · Paid" : "School · Service hours"}</span>
                <b className="text-[17px]">{indep ? "On my own" : "Through my school"}</b>
                <span className="muted text-[13px]">{PATH_COPY[props.role][p]}</span>
                {indep && !tutor && <span className="text-[13px]">Tutors from {props.minRateLabel}/hr.</span>}
              </span>
            </label>
          );
        })}
      </div>
      <div className="flex flex-col gap-1 border-t border-divider pt-4 text-[13px]">
        <span className="kicker">Steps ahead</span>
        <span>{ahead(props.path)}</span>
        {props.path === "independent" && <span className="muted">No school or teacher step on the independent path.</span>}
      </div>
    </>
  );
}
