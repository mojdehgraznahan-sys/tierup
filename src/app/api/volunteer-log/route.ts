import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/policies/session";
import { UserError } from "@/server/errors";
import { exportVolunteerLog } from "@/server/services/volunteer-log";

/**
 * GET /api/volunteer-log: the signed-in independent tutor's volunteer-hours log for this school year, as a
 * PDF (learner initials only, with a verify code). Each download records a new verifiable export.
 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user?.onboardedAt || !user.roles.includes("tutor")) return NextResponse.json({ error: "Tutors only" }, { status: 403 });
  try {
    const { pdf, fileName } = await exportVolunteerLog(user.id);
    return new NextResponse(Buffer.from(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    if (err instanceof UserError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
}
