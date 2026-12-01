import { describe, expect, it } from "vitest";
import { checkInField, checkInProblem, checkInWindow, missingSide } from "@/server/policies/checkin";

const START = new Date("2026-12-01T20:30:00Z");
const MIN = 60000;
const at = (min: number) => new Date(START.getTime() + min * MIN);
const session = { learnerId: "L", tutorId: "T", format: "in_person" as const, status: "confirmed" as const, startsAt: START, durationMin: 45 };

describe("check-in window", () => {
  it("opens 15 minutes before the start and closes at the end", () => {
    expect(checkInWindow(START, 45, at(-16)).open).toBe(false);
    expect(checkInWindow(START, 45, at(-15)).open).toBe(true);
    expect(checkInWindow(START, 45, at(44)).open).toBe(true);
    expect(checkInWindow(START, 45, at(45))).toMatchObject({ open: false, ended: true });
  });
});

describe("who can check in", () => {
  it("only participants of a confirmed in-person session, inside the window", () => {
    expect(checkInProblem(session, "L", at(-5))).toBeNull();
    expect(checkInProblem(session, "T", at(10))).toBeNull();
    expect(checkInProblem(session, "X", at(0))).toMatch(/Only the two people/);
    expect(checkInProblem({ ...session, format: "online" }, "L", at(0))).toMatch(/in-person/);
    expect(checkInProblem({ ...session, status: "cancelled" }, "L", at(0))).toMatch(/isn't on/);
    expect(checkInProblem(session, "L", at(-20))).toMatch(/opens 15 minutes/);
    expect(checkInProblem(session, "L", at(50))).toMatch(/ended/);
  });

  it("stores each side in its own field", () => {
    expect(checkInField(session, "L")).toBe("learnerCheckInAt");
    expect(checkInField(session, "T")).toBe("tutorCheckInAt");
  });
});

describe("possible no-show", () => {
  it("needs exactly one side checked in, 15 minutes after the start", () => {
    const one = { startsAt: START, learnerCheckInAt: at(-3), tutorCheckInAt: null };
    expect(missingSide(one, at(14))).toBeNull();
    expect(missingSide(one, at(15))).toBe("tutor");
    expect(missingSide({ startsAt: START, learnerCheckInAt: null, tutorCheckInAt: at(1) }, at(20))).toBe("learner");
    expect(missingSide({ startsAt: START, learnerCheckInAt: at(0), tutorCheckInAt: at(1) }, at(20))).toBeNull();
    expect(missingSide({ startsAt: START, learnerCheckInAt: null, tutorCheckInAt: null }, at(20))).toBeNull();
  });
});
