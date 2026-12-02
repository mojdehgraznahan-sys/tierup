import { describe, expect, it } from "vitest";
import { detectContactInfo, redactContactInfo } from "./moderation";

describe("contact-info detection", () => {
  it.each([
    ["call 202-555-0143 tonight", "phone number"],
    ["my cell is (571) 555 0199", "phone number"],
    ["email me at maya.r@gmail.com", "email address"],
    ["follow @maya_studies", "social handle"],
    ["add me on snapchat", "social app"],
    ["just text me instead, my number is …", "request to talk elsewhere"],
    ["venmo me @maya-r", "payment outside TierUp"],
    ["my cash app is $mayaR", "payment outside TierUp"],
    ["just pay me directly", "payment outside TierUp"],
    ["let's skip the booking fee", "payment outside TierUp"],
  ])("flags %j", (body, kind) => {
    expect(detectContactInfo(body)).toContain(kind);
  });

  it.each([
    "Can we do problems 4–9?",
    "Test is Friday 😬",
    "Meet in Room 204 at 3:30",
    "The answer is 3.14159 and x = 12",
    "Chapter 7, questions 10-15",
    "The book costs $20 at the store",
  ])("leaves normal tutoring talk alone: %j", (body) => {
    expect(detectContactInfo(body)).toEqual([]);
  });
});

describe("contact-detail removal", () => {
  it.each([
    ["call 202-555-0143 tonight", "call [removed] tonight"],
    ["my cell is (571) 555 0199", "my cell is [removed]"],
    ["email me at maya.r@gmail.com", "email me at [removed]"],
    ["follow @maya_studies", "follow [removed]"],
    ["@maya_studies is me", "[removed] is me"],
    ["cash app $mayaR thanks", "cash app [removed] thanks"],
  ])("removes the details in %j", (body, expected) => {
    expect(redactContactInfo(body)).toEqual({ text: expected, redacted: true });
  });

  it.each(["just text me instead", "add me on snapchat", "Meet in Room 204 at 3:30", "Chapter 7, questions 10-15"])(
    "keeps %j as is (nothing to remove)",
    (body) => {
      expect(redactContactInfo(body)).toEqual({ text: body, redacted: false });
    },
  );
});
