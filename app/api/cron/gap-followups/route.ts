import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { serverDb } from "@/lib/business/server";
import { runGapFollowups } from "@/lib/benita/followups";
import { SupabaseConnectStore, type ConnectDbClient } from "@/lib/connect/supabase-store";
import { SupabaseHelpersStore, type HelpersDbClient } from "@/lib/helpers/supabase-store";
import { WhatsAppHelpersNotifier } from "@/lib/helpers/whatsapp-notifier";
import { MetaCloudWhatsAppProvider } from "@/lib/whatsapp/meta-cloud-provider";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function same(given: string | null, expected: unknown): boolean {
  if (!given || typeof expected !== "string" || !expected) return false;
  const a = Buffer.from(given); const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Twice a day: searches that found nothing are checked again, and whoever asked is told what Benita has found since. */
export async function GET(request: NextRequest) {
  const db = serverDb();
  if (!db) return NextResponse.json({ error: "Not configured." }, { status: 503 });
  const found = await db.from("benita_settings").select("value").eq("key", "cron_secret").limit(1);
  const secret = Array.isArray(found.data) ? (found.data[0] as { value?: unknown } | undefined)?.value : undefined;
  if (!same(request.headers.get("x-benita-secret"), secret)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const connect = new SupabaseConnectStore(db as unknown as ConnectDbClient);
  const notifier = new WhatsAppHelpersNotifier(new MetaCloudWhatsAppProvider(), new SupabaseHelpersStore(db as unknown as HelpersDbClient));
  try {
    const result = await runGapFollowups({
      async unanswered(since, limit) {
        const rows = await db.from("connect_search_log").select("id,whatsapp_identity_id,category,city,area,created_at")
          .eq("result_count", 0).or("followed_up_at.is.null").eq("journey", "find").gte("created_at", since)
          .not("whatsapp_identity_id", "is", null).not("category", "is", null).not("city", "is", null)
          .order("created_at", { ascending: false }).limit(limit);
        if (rows.error) throw new Error(rows.error.message);
        return ((rows.data ?? []) as Record<string, unknown>[]).map((row) => ({
          id: Number(row.id), identityId: String(row.whatsapp_identity_id), category: String(row.category), city: String(row.city),
          area: typeof row.area === "string" && row.area.trim() ? row.area : null, createdAt: String(row.created_at),
        }));
      },
      search: (category, city) => connect.benitaSearch({ text: category, city, limit: 12, kinds: ["place"] }),
      send: (identityId, message) => notifier.send(identityId, message),
      async markFollowedUp(ids, count, at) {
        const result = await db.from("connect_search_log").update({ followed_up_at: at, followup_found: count }).in("id", ids);
        if (result.error) throw new Error(result.error.message);
      },
    });
    console.log(JSON.stringify({ event: "benita.gap_followups", ...result }));
    return NextResponse.json(result);
  } catch (error) {
    console.error(JSON.stringify({ event: "benita.gap_followups_failed", detail: error instanceof Error ? error.message.slice(0, 200) : "unknown" }));
    return NextResponse.json({ error: "Follow-ups failed." }, { status: 500 });
  }
}
