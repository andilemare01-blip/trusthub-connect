import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { serverDb } from "@/lib/business/server";
import { createServerHelpersNetwork } from "@/lib/helpers/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function same(given: string | null, expected: unknown): boolean {
  if (!given || typeof expected !== "string" || !expected) return false;
  const a = Buffer.from(given); const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Every few minutes: asks requesters how their helper did, and closes requests that ran out of time. */
export async function GET(request: NextRequest) {
  const db = serverDb();
  if (!db) return NextResponse.json({ error: "Not configured." }, { status: 503 });
  const found = await db.from("benita_settings").select("value").eq("key", "cron_secret").limit(1);
  const secret = Array.isArray(found.data) ? (found.data[0] as { value?: unknown } | undefined)?.value : undefined;
  if (!same(request.headers.get("x-benita-secret"), secret)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  try {
    return NextResponse.json(await createServerHelpersNetwork(db).runFollowups());
  } catch (error) {
    console.error(JSON.stringify({ event: "helpers.cron_failed", detail: error instanceof Error ? error.message.slice(0, 200) : "unknown" }));
    return NextResponse.json({ error: "Follow-ups failed." }, { status: 500 });
  }
}
