import { describe, expect, it } from "vitest";
import { independentSignInOk, isGmailAddress, linkedGmail } from "@/lib/sign-in";

describe("Gmail addresses (PLAN.md §5b)", () => {
  it("counts gmail.com and googlemail.com only, in any case", () => {
    expect(isGmailAddress("Maya.R@Gmail.com")).toBe(true);
    expect(isGmailAddress("maya@googlemail.com")).toBe(true);
    expect(isGmailAddress("maya@fcps.edu")).toBe(false); // a school's Google Workspace
    expect(isGmailAddress("maya@gmail.com.evil.test")).toBe(false);
    expect(isGmailAddress("gmail.com")).toBe(false);
    expect(isGmailAddress(null)).toBe(false);
  });

  it("the independent path needs a linked Google login with a Gmail address", () => {
    expect(independentSignInOk([])).toBe(false);
    expect(independentSignInOk([{ provider: "email", email: "maya@gmail.com" }])).toBe(false);
    expect(independentSignInOk([{ provider: "google", email: "maya@lincoln-hs.org" }])).toBe(false);
    expect(independentSignInOk([{ provider: "google", email: null }])).toBe(false);
    const linked = [
      { provider: "google", email: "maya@lincoln-hs.org" },
      { provider: "google", email: "maya.r@gmail.com" },
    ];
    expect(independentSignInOk(linked)).toBe(true);
    expect(linkedGmail(linked)).toBe("maya.r@gmail.com");
  });
});
