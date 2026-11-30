import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/server/db";
import { getCurrentUser } from "@/server/policies/session";
import { earningsCsv } from "@/server/services/earnings";

const isDay = (v: string | null): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);

/**
 * GET /api/earnings/export?from=YYYY-MM-DD&to=YYYY-MM-DD: the signed-in independent tutor's
 * earnings as CSV (defaults to this calendar year), for their or their family's tax records.
 */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user?.onboardedAt || !user.roles.includes("tutor")) return NextResponse.json({ error: "Tutors only" }, { status: 403 });
  const independent = await db.pathProfile.findFirst({ where: { userId: user.id, role: "tutor", path: "independent" } });
  if (!independent) return NextResponse.json({ error: "Independent tutors only" }, { status: 403 });

  const year = new Date().getUTCFullYear();
  const fromRaw = req.nextUrl.searchParams.get("from");
  const toRaw = req.nextUrl.searchParams.get("to");
  const from = new Date(`${isDay(fromRaw) ? fromRaw : `${year}-01-01`}T00:00:00Z`);
  // "to" is inclusive.
  const to = new Date(new Date(`${isDay(toRaw) ? toRaw : `${year}-12-31`}T00:00:00Z`).getTime() + 86400000);
  if (to <= from) return NextResponse.json({ error: "Pick an end date after the start date" }, { status: 400 });

  const name = `tierup-earnings-${from.toISOString().slice(0, 10)}-to-${new Date(to.getTime() - 86400000).toISOString().slice(0, 10)}.csv`;
  return new NextResponse(await earningsCsv(user.id, from, to), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" },
  });
}
