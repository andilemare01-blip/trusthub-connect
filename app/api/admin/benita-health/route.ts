import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin, noStore } from "@/lib/admin/connect-admin";

export const dynamic = "force-dynamic";

/** Benita's accuracy check, run live: how fresh each kind of information is, green, amber or red. */
export async function GET(request: NextRequest) {
  const admin = await requireAdmin(request);
  if (admin instanceof NextResponse) return admin;
  const rpc = (admin.db as unknown as { rpc?: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }> }).rpc;
  if (!rpc) return NextResponse.json({ error: "Not available." }, { status: 503, headers: noStore });
  const result = await rpc.call(admin.db, "benita_freshness", {});
  if (result.error) {
    console.error(JSON.stringify({ event: "admin.benita_health_failed", detail: result.error.message.slice(0, 200) }));
    return NextResponse.json({ error: "Benita's check could not run." }, { status: 500, headers: noStore });
  }
  return NextResponse.json({ report: result.data }, { headers: noStore });
}
