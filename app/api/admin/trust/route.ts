import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin, noStore } from "@/lib/admin/connect-admin";

export const dynamic = "force-dynamic";

type Rpc = { rpc?: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }> };

/** Emily's and Daniel's trust suggestions, waiting for the founder. */
export async function GET(request: NextRequest) {
  const admin = await requireAdmin(request);
  if (admin instanceof NextResponse) return admin;
  const rpc = (admin.db as unknown as Rpc).rpc;
  if (!rpc) return NextResponse.json({ error: "Not available." }, { status: 503, headers: noStore });
  const result = await rpc.call(admin.db, "trust_queue", {});
  if (result.error) return NextResponse.json({ error: "Trust queue unavailable." }, { status: 500, headers: noStore });
  return NextResponse.json({ queue: result.data }, { headers: noStore });
}

/** The founder's decision: verified, warning, or neither. */
export async function POST(request: NextRequest) {
  const admin = await requireAdmin(request);
  if (admin instanceof NextResponse) return admin;
  const body = await request.json().catch(() => null) as { businessId?: unknown; status?: unknown } | null;
  const businessId = typeof body?.businessId === "string" ? body.businessId : "";
  const status = typeof body?.status === "string" ? body.status : "";
  if (!/^[0-9a-f-]{36}$/i.test(businessId) || !["none", "verified", "warning"].includes(status)) return NextResponse.json({ error: "Unknown decision." }, { status: 400, headers: noStore });
  const rpc = (admin.db as unknown as Rpc).rpc;
  if (!rpc) return NextResponse.json({ error: "Not available." }, { status: 503, headers: noStore });
  const result = await rpc.call(admin.db, "trust_decide", { p_business: businessId, p_status: status });
  if (result.error) return NextResponse.json({ error: "Decision not saved." }, { status: 500, headers: noStore });
  return NextResponse.json({ ok: true }, { headers: noStore });
}
