import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { serverDb } from "@/lib/business/server";
import { importOpenData, OPEN_DATASETS, type OpenDataset } from "@/lib/benita/open-data-import";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function same(given: string | null, expected: unknown): boolean {
  if (!given || typeof expected !== "string" || !expected) return false;
  const a = Buffer.from(given); const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Loads an open business dataset into Benita's knowledge, a slice at a time. Called by the database with Benita's secret. */
export async function GET(request: NextRequest) {
  const db = serverDb();
  if (!db) return NextResponse.json({ error: "Not configured." }, { status: 503 });
  const found = await db.from("benita_settings").select("value").eq("key", "cron_secret").limit(1);
  const secret = Array.isArray(found.data) ? (found.data[0] as { value?: unknown } | undefined)?.value : undefined;
  if (!same(request.headers.get("x-benita-secret"), secret)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const name = request.nextUrl.searchParams.get("dataset") ?? "";
  if (!(name in OPEN_DATASETS)) return NextResponse.json({ error: "Unknown dataset." }, { status: 400 });
  const offset = Math.max(0, Number(request.nextUrl.searchParams.get("offset") ?? 0) || 0);
  try {
    return NextResponse.json(await importOpenData(db as never, name as OpenDataset, offset, 5000));
  } catch (error) {
    console.error(JSON.stringify({ event: "benita.import_failed", detail: error instanceof Error ? error.message.slice(0, 200) : "unknown" }));
    return NextResponse.json({ error: "Import failed." }, { status: 500 });
  }
}
