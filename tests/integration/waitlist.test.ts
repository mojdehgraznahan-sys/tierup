import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { joinWaitlist, WAITLIST_LIMIT } from "@/server/services/waitlist";
import { db, resetDb } from "./helpers";

beforeEach(resetDb);
afterAll(() => db.$disconnect());

describe("public waitlist", () => {
  it("saves an entry once per person and school", async () => {
    await joinWaitlist({ email: "Lea@Example.com", schoolName: "Hill Valley High", kind: "student" }, "1.1.1.1");
    await joinWaitlist({ email: "lea@example.com", schoolName: "hill valley high", kind: "student" }, "1.1.1.1");
    const rows = await db.schoolWaitlist.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ email: "lea@example.com", schoolName: "Hill Valley High", kind: "student", resolvedAt: null });
  });

  it("checks the input", async () => {
    await expect(joinWaitlist({ email: "nope", schoolName: "Hill Valley High" }, "1.1.1.1")).rejects.toThrow(/valid email/);
    await expect(joinWaitlist({ email: "a@b.co", schoolName: "x" }, "1.1.1.1")).rejects.toThrow(/school's name/);
  });

  it("rate-limits sign-ups from one address", async () => {
    for (let i = 0; i < WAITLIST_LIMIT.perIp; i++) await joinWaitlist({ email: `s${i}@example.com`, schoolName: "Hill Valley High" }, "2.2.2.2");
    await expect(joinWaitlist({ email: "late@example.com", schoolName: "Hill Valley High" }, "2.2.2.2")).rejects.toThrow(/Too many/);
  });
});
