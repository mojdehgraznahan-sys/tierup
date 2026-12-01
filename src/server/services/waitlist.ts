import "server-only";
import { z } from "zod";
import { db } from "@/server/db";
import { UserError } from "@/server/errors";
import { consume } from "@/server/rate-limit";

// The public "Join the waitlist" page: schools that don't use TierUp yet. Entries land in the same
// SchoolWaitlist table as onboarding's "My school isn't listed", which admins review in /admin.

export const waitlistSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address").max(200),
  schoolName: z.string().trim().min(3, "Enter your school's name").max(120),
  kind: z.enum(["student", "staff"]).default("student"),
});

export const WAITLIST_LIMIT = { perIp: 5, windowMs: 60 * 60 * 1000 } as const;

export async function joinWaitlist(raw: z.input<typeof waitlistSchema>, ip: string) {
  const input = waitlistSchema.parse(raw);
  const r = await consume(`waitlist:${ip}`, WAITLIST_LIMIT.perIp, WAITLIST_LIMIT.windowMs);
  if (!r.ok) throw new UserError("Too many sign-ups from here. Try again in an hour.");
  // Same person, same school, still open: don't add it twice.
  const existing = await db.schoolWaitlist.findFirst({
    where: { email: input.email, schoolName: { equals: input.schoolName, mode: "insensitive" }, resolvedAt: null },
  });
  if (!existing) await db.schoolWaitlist.create({ data: input });
  return { toast: "You're on the waitlist. We'll email you when your school joins." };
}
