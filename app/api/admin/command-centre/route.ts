import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin, noStore } from "@/lib/admin/connect-admin";
import { DEPARTMENTS, CHIEF_OF_STAFF } from "@/lib/team/departments";
import { commandCentre, runChiefOfStaff } from "@/lib/team/chief";
import { asChiefDb, briefingSender, chiefEnv } from "@/lib/team/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** The founder's command centre: every department's live status, what to do next, and Benita's latest briefing. */
export async function GET(request: NextRequest) {
  const admin = await requireAdmin(request);
  if (admin instanceof NextResponse) return admin;
  try {
    const env = chiefEnv();
    const data = await commandCentre(asChiefDb(admin.db), env);
    return NextResponse.json({ ...data, team: DEPARTMENTS, chief: CHIEF_OF_STAFF, env }, { headers: noStore });
  } catch (error) {
    console.error(JSON.stringify({ event: "admin.command_centre_failed", detail: error instanceof Error ? error.message.slice(0, 200) : "unknown" }));
    return NextResponse.json({ error: "The command centre could not load." }, { status: 500, headers: noStore });
  }
}

/** "Run it now": James tests every menu, Benita writes a fresh briefing and sends it to the founders' WhatsApp. */
export async function POST(request: NextRequest) {
  const admin = await requireAdmin(request);
  if (admin instanceof NextResponse) return admin;
  try {
    const run = await runChiefOfStaff(asChiefDb(admin.db), briefingSender(), chiefEnv());
    return NextResponse.json({ status: run.status, text: run.text, sent: run.sentTo.length, waiting: run.waiting.length, quality: run.quality }, { headers: noStore });
  } catch (error) {
    console.error(JSON.stringify({ event: "admin.command_centre_run_failed", detail: error instanceof Error ? error.message.slice(0, 200) : "unknown" }));
    return NextResponse.json({ error: "Benita couldn't write the briefing just now." }, { status: 500, headers: noStore });
  }
}
