import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin, noStore } from "@/lib/admin/connect-admin";
import { SupabaseConnectStore } from "@/lib/connect/supabase-store";
import { correctTown } from "@/lib/connect/parse";

export const dynamic = "force-dynamic";

/** What's in demand, everywhere or in one town: services asked for, gaps, help requests and skills employers want. */
export async function GET(request: NextRequest) {
  const admin = await requireAdmin(request);
  if (admin instanceof NextResponse) return admin;
  const days = [7, 30, 90].includes(Number(request.nextUrl.searchParams.get("days"))) ? Number(request.nextUrl.searchParams.get("days")) : 30;
  const city = correctTown(request.nextUrl.searchParams.get("city"));
  try {
    const report = await new SupabaseConnectStore(admin.db).demand(city, days);
    return NextResponse.json({ report }, { headers: noStore });
  } catch (error) {
    console.error(JSON.stringify({ event: "admin.demand_failed", failure: error instanceof Error ? error.message.slice(0, 200) : "unknown" }));
    return NextResponse.json({ error: "Demand could not be loaded." }, { status: 500, headers: noStore });
  }
}
