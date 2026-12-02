// The onboarding steps for each role × path (SPEC §2), shared by the wizard and its tests.
//
//   Learner · School       Role → Path → School → Subjects → Availability → Consent
//   Tutor · School         Role → Path → School → Subjects → Your profile → Availability → Consent
//   Learner · Independent  Role → Path → About you → Subjects → Where & when → Consent
//   Tutor · Independent    Role → Path → About you → Subjects → Your profile → Where & when → Paid or volunteer → Consent
//
// "About you" isn't in the prototype: the independent path needs a name, date of birth (the age rules and
// whether consent is needed) and a city, and the prototype never asks for them. The Path step only shows while
// the independent path is on; Consent only when it's needed (independent under-18s, or PARENT_CONSENT=true).

export type OnboardingRole = "learner" | "tutor";
export type OnboardingPath = "school" | "independent";
export type StepKey = "role" | "path" | "school" | "about" | "subjects" | "profile" | "availability" | "where" | "rate" | "consent";

export const STEP_LABELS: Record<StepKey, string> = {
  role: "Role",
  path: "Path",
  school: "School",
  about: "About you",
  subjects: "Subjects",
  profile: "Your profile",
  availability: "Availability",
  where: "Where & when",
  rate: "Paid or volunteer",
  consent: "Consent",
};

export function onboardingSteps(o: { role: OnboardingRole; path: OnboardingPath; independentEnabled: boolean; needsConsent: boolean }): StepKey[] {
  const independent = o.independentEnabled && o.path === "independent";
  const tutor = o.role === "tutor";
  return [
    "role",
    ...(o.independentEnabled ? (["path"] as const) : []),
    independent ? "about" : "school",
    "subjects",
    ...(tutor ? (["profile"] as const) : []),
    independent ? "where" : "availability",
    ...(independent && tutor ? (["rate"] as const) : []),
    ...(o.needsConsent ? (["consent"] as const) : []),
  ];
}

/** "Next", "Save profile & continue" on the profile step, "Finish" on the last one. */
export function nextLabel(steps: StepKey[], index: number): string {
  if (index === steps.length - 1) return "Finish";
  return steps[index] === "profile" ? "Save profile & continue" : "Next";
}
