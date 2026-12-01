import { describe, expect, it } from "vitest";
import { heldPaths, landingAfterSwitch, pathBanner, resolveActivePath } from "@/lib/active-path";
import { profileChecklist, profileCompleteness } from "@/lib/tutor-profile";

describe("heldPaths", () => {
  it("lists the paths held for one role, school first", () => {
    const profiles = [
      { role: "tutor", path: "independent" as const },
      { role: "tutor", path: "school" as const },
      { role: "learner", path: "independent" as const },
    ];
    expect(heldPaths(profiles, "tutor")).toEqual(["school", "independent"]);
    expect(heldPaths(profiles, "learner")).toEqual(["independent"]);
  });

  it("treats accounts from before the two paths as school", () => {
    expect(heldPaths([], "learner")).toEqual(["school"]);
  });
});

describe("resolveActivePath", () => {
  it("uses the cookie when the user holds that path", () => {
    expect(resolveActivePath(["school", "independent"], "independent", true)).toBe("independent");
  });

  it("never resolves to a path the user doesn't hold", () => {
    expect(resolveActivePath(["school"], "independent", true)).toBe("school");
    expect(resolveActivePath(["independent"], "school", true)).toBe("independent");
    expect(resolveActivePath(["independent"], undefined, true)).toBe("independent");
  });

  it("falls back to school while the independent path is switched off", () => {
    expect(resolveActivePath(["school", "independent"], "independent", false)).toBe("school");
    expect(resolveActivePath(["independent"], "independent", false)).toBe("school");
  });
});

describe("pathBanner", () => {
  it("names the school on the school path", () => {
    expect(pathBanner("school", "Lincoln HS").title).toBe("School path · Lincoln HS");
    expect(pathBanner("school").text).toContain("in person at school");
  });

  it("describes the independent path", () => {
    expect(pathBanner("independent").title).toBe("Independent path");
    expect(pathBanner("independent").text).toContain("public library");
  });
});

describe("landingAfterSwitch", () => {
  it("keeps list pages and leaves record pages of the old path", () => {
    expect(landingAfterSwitch("/find", "/home")).toBe("/find");
    expect(landingAfterSwitch("/sessions/abc", "/home")).toBe("/sessions");
    expect(landingAfterSwitch("/tutors/abc/book", "/home")).toBe("/home");
    expect(landingAfterSwitch("/checkout/abc", "/dashboard")).toBe("/dashboard");
    expect(landingAfterSwitch("/dashboard/setup/rate", "/dashboard")).toBe("/dashboard");
  });
});

describe("profileCompleteness", () => {
  const full = {
    displayName: "Maya R.",
    headline: "I'll make Algebra make sense.",
    bio: "I struggled with Algebra in 9th grade and figured out how to make it click.",
    teachingStyles: ["step_by_step" as const],
    locationText: "Vienna, VA",
  };

  it("is 100 when every required field is there", () => {
    expect(profileCompleteness(full, "school")).toBe(100);
    expect(profileCompleteness(full, "independent")).toBe(100);
  });

  it("needs a city or area on the independent path only", () => {
    const noArea = { ...full, locationText: null };
    expect(profileCompleteness(noArea, "school")).toBe(100);
    expect(profileCompleteness(noArea, "independent")).toBe(80);
  });

  it("enforces the headline and About limits", () => {
    expect(profileChecklist({ ...full, headline: "x".repeat(71) }, "school").find((c) => c.key === "headline")!.done).toBe(false);
    expect(profileChecklist({ ...full, bio: "Too short" }, "school").find((c) => c.key === "bio")!.done).toBe(false);
    expect(profileChecklist({ ...full, bio: "x".repeat(601) }, "school").find((c) => c.key === "bio")!.done).toBe(false);
  });

  it("needs at least one teaching style", () => {
    expect(profileCompleteness({ ...full, teachingStyles: [] }, "school")).toBe(75);
  });
});
