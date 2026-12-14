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
    ["see https://linktr.ee/maya", "link"],
    ["add me: snapchat.com/add/maya_r", "link"],
    ["my site is www.mayatutors.net", "link"],
    ["come by 4210 Oak Hill Dr after school", "street address"],
    ["I live at 12 N Main Street", "street address"],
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
    "We did 3 chapters on the way to the test",
    "e.g. factor it first, i.e. find the roots",
    "Node.js and Python 3.12",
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
    ["see https://linktr.ee/maya for more", "see [removed] for more"],
    ["snapchat.com/add/maya_r", "[removed]"],
    ["email maya.r@gmail.com or www.maya.dev", "email [removed] or [removed]"],
    ["Great tutor! Come to 4210 Oak Hill Dr. on Fridays", "Great tutor! Come to [removed] on Fridays"],
  ])("removes the details in %j", (body, expected) => {
    expect(redactContactInfo(body)).toEqual({ text: expected, redacted: true });
  });

  it.each(["just text me instead", "add me on snapchat", "Meet in Room 204 at 3:30", "Chapter 7, questions 10-15", "We did 3 chapters on the way home", "Python 3.12 and Node.js"])(
    "keeps %j as is (nothing to remove)",
    (body) => {
      expect(redactContactInfo(body)).toEqual({ text: body, redacted: false });
    },
  );
});
