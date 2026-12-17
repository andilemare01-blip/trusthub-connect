import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { serverDb } from "@/lib/business/server";
import { runChiefOfStaff } from "@/lib/team/chief";
import { asChiefDb, briefingSender, chiefEnv } from "@/lib/team/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function same(given: string | null, expected: unknown): boolean {
  if (!given || typeof expected !== "string" || !expected) return false;
  const a = Buffer.from(given); const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Every morning before 7 (Harare): James runs the nightly test, Benita reads every department and briefs the founders. */
export async function GET(request: NextRequest) {
  const db = serverDb();
  if (!db) return NextResponse.json({ error: "Not configured." }, { status: 503 });
  const found = await db.from("benita_settings").select("value").eq("key", "cron_secret").limit(1);
  const secret = Array.isArray(found.data) ? (found.data[0] as { value?: unknown } | undefined)?.value : undefined;
  if (!same(request.headers.get("x-benita-secret"), secret)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  try {
    const run = await runChiefOfStaff(asChiefDb(db), briefingSender(), chiefEnv(), new Date(), { send: request.nextUrl.searchParams.get("dryRun") !== "1" });
    return NextResponse.json({ status: run.status, sent: run.sentTo.length, waiting: run.waiting.length, quality: { passed: run.quality.passed, failed: run.quality.failed }, overall: run.assessment.overall });
  } catch (error) {
    console.error(JSON.stringify({ event: "chief.cron_failed", detail: error instanceof Error ? error.message.slice(0, 200) : "unknown" }));
    return NextResponse.json({ error: "Briefing failed." }, { status: 500 });
  }
}
