import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin, noStore } from "@/lib/admin/connect-admin";

export const dynamic = "force-dynamic";

type Rpc = { rpc?: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }> };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Listings that may be one business, and customers' "Wrong details?" reports. */
export async function GET(request: NextRequest) {
  const admin = await requireAdmin(request);
  if (admin instanceof NextResponse) return admin;
  const rpc = (admin.db as unknown as Rpc).rpc;
  if (!rpc) return NextResponse.json({ error: "Not available." }, { status: 503, headers: noStore });
  const result = await rpc.call(admin.db, "data_quality_queue", {});
  if (result.error) return NextResponse.json({ error: "Data quality queue unavailable." }, { status: 500, headers: noStore });
  return NextResponse.json({ queue: result.data }, { headers: noStore });
}

/** The founder's answer: { a, b, same } for a pair, or { correctionId, status } for a report. */
export async function POST(request: NextRequest) {
  const admin = await requireAdmin(request);
  if (admin instanceof NextResponse) return admin;
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const rpc = (admin.db as unknown as Rpc).rpc;
  if (!rpc || !body) return NextResponse.json({ error: "Not available." }, { status: 400, headers: noStore });
  if (typeof body.a === "string" && typeof body.b === "string" && typeof body.same === "boolean" && UUID.test(body.a) && UUID.test(body.b)) {
    const result = await rpc.call(admin.db, "duplicate_decide", { p_a: body.a, p_b: body.b, p_same: body.same });
    if (result.error) return NextResponse.json({ error: "Decision not saved." }, { status: 500, headers: noStore });
    return NextResponse.json({ ok: true, merged: result.data === true }, { headers: noStore });
  }
  if (typeof body.correctionId === "string" && UUID.test(body.correctionId) && (body.status === "done" || body.status === "dismissed")) {
    const result = await rpc.call(admin.db, "correction_decide", { p_id: body.correctionId, p_status: body.status });
    if (result.error) return NextResponse.json({ error: "Decision not saved." }, { status: 500, headers: noStore });
    return NextResponse.json({ ok: true }, { headers: noStore });
  }
  return NextResponse.json({ error: "Unknown decision." }, { status: 400, headers: noStore });
}
