import type { Path, TeachingStyle } from "@prisma/client";

// The tutor profile (SPEC §3): what learners see on browse cards and the public profile page.
// Pure rules shared by the builder, the server and the seed. No photo or video: there are no uploads.

export const TEACHING_STYLES: { value: TeachingStyle; label: string }[] = [
  { value: "step_by_step", label: "Step by step" },
  { value: "uses_homework", label: "Uses your homework" },
  { value: "practice_problems", label: "Practice problems" },
  { value: "practice_quizzes", label: "Practice quizzes" },
  { value: "visual", label: "Visual / diagrams" },
  { value: "test_prep", label: "Test prep" },
  { value: "patient_beginners", label: "Patient with beginners" },
];

export const teachingStyleLabel = (s: TeachingStyle) => TEACHING_STYLES.find((t) => t.value === s)?.label ?? s;

export const HEADLINE_MAX = 70;
export const BIO_MIN = 40;
export const BIO_MAX = 600;

export type ProfileFields = {
  displayName: string | null | undefined;
  headline: string | null | undefined;
  bio: string | null | undefined;
  teachingStyles: readonly TeachingStyle[];
  locationText?: string | null;
};

export type ProfileCheck = { key: "name" | "headline" | "bio" | "styles" | "location"; label: string; done: boolean };

/** The checklist behind the profile-strength meter (wireframe 1ag). The location only counts on the independent path. */
export function profileChecklist(p: ProfileFields, path: Path): ProfileCheck[] {
  const len = (s: string | null | undefined) => (s ?? "").trim().length;
  const checks: ProfileCheck[] = [
    { key: "name", label: "Display name", done: len(p.displayName) >= 2 },
    { key: "headline", label: "Headline", done: len(p.headline) >= 1 && len(p.headline) <= HEADLINE_MAX },
    { key: "bio", label: `About (${BIO_MIN}+ characters)`, done: len(p.bio) >= BIO_MIN && len(p.bio) <= BIO_MAX },
    { key: "styles", label: "How you teach", done: p.teachingStyles.length >= 1 },
  ];
  if (path === "independent") checks.push({ key: "location", label: "City or area", done: len(p.locationText) >= 2 });
  return checks;
}

/** 0–100. Only a complete (100) profile is listed (SPEC §8 rules 2 and 4). */
export function profileCompleteness(p: ProfileFields, path: Path): number {
  const checks = profileChecklist(p, path);
  return Math.round((checks.filter((c) => c.done).length / checks.length) * 100);
}

/** The format tag on an independent tutor's card. */
export function independentFormatLabel(formats: readonly ("online" | "in_person")[]): string {
  const online = formats.includes("online");
  const library = formats.includes("in_person");
  return online && library ? "Online + library" : library ? "Library only" : "Online only";
}
