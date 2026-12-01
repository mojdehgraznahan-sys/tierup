"use server";

import { headers } from "next/headers";
import { toActionResult } from "@/server/errors";
import { clientIp } from "@/server/rate-limit";
import { joinWaitlist } from "@/server/services/waitlist";

export async function joinWaitlistAction(input: { email: string; schoolName: string; kind: "student" | "staff" }) {
  const ip = clientIp(await headers());
  return toActionResult(() => joinWaitlist(input, ip));
}
