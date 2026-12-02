import { describe, expect, it } from "vitest";
import { STEP_LABELS, nextLabel, onboardingSteps } from "@/lib/onboarding-steps";
import { independentFormatLabel } from "@/lib/tutor-profile";

const labels = (o: Parameters<typeof onboardingSteps>[0]) => onboardingSteps(o).map((k) => STEP_LABELS[k]);

// SPEC §2 (plus "About you" on the independent path: name, date of birth, city).
describe("onboarding steps per role × path", () => {
  it("learner · school", () => {
    expect(labels({ role: "learner", path: "school", independentEnabled: true, needsConsent: true })).toEqual([
      "Role", "Path", "School", "Subjects", "Availability", "Consent",
    ]);
  });

  it("tutor · school", () => {
    expect(labels({ role: "tutor", path: "school", independentEnabled: true, needsConsent: true })).toEqual([
      "Role", "Path", "School", "Subjects", "Your profile", "Availability", "Consent",
    ]);
  });

  it("learner · independent", () => {
    expect(labels({ role: "learner", path: "independent", independentEnabled: true, needsConsent: true })).toEqual([
      "Role", "Path", "About you", "Subjects", "Where & when", "Consent",
    ]);
  });

  it("tutor · independent", () => {
    expect(labels({ role: "tutor", path: "independent", independentEnabled: true, needsConsent: true })).toEqual([
      "Role", "Path", "About you", "Subjects", "Your profile", "Where & when", "Paid or volunteer", "Consent",
    ]);
  });

  it("drops Consent when it isn't needed, and Path while the independent path is off", () => {
    expect(labels({ role: "tutor", path: "independent", independentEnabled: true, needsConsent: false })).not.toContain("Consent");
    expect(labels({ role: "tutor", path: "independent", independentEnabled: false, needsConsent: false })).toEqual([
      "Role", "School", "Subjects", "Your profile", "Availability",
    ]);
  });

  it("labels the button on each step", () => {
    const steps = onboardingSteps({ role: "tutor", path: "school", independentEnabled: true, needsConsent: false });
    expect(nextLabel(steps, 0)).toBe("Next");
    expect(nextLabel(steps, steps.indexOf("profile"))).toBe("Save profile & continue");
    expect(nextLabel(steps, steps.length - 1)).toBe("Finish");
  });

  it("names the independent format tag", () => {
    expect(independentFormatLabel(["online", "in_person"])).toBe("Online + library");
    expect(independentFormatLabel(["online"])).toBe("Online only");
    expect(independentFormatLabel(["in_person"])).toBe("Library only");
  });
});
