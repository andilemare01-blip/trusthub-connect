import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin, noStore } from "@/lib/admin/connect-admin";

export const dynamic = "force-dynamic";

interface DebugTokenData {
  is_valid?: boolean;
  expires_at?: number;
  data_access_expires_at?: number;
  type?: string;
  granular_scopes?: { scope: string; target_ids?: string[] }[];
  error?: { message?: string };
}

/**
 * The WhatsApp key's health, asked of Meta itself: whether it is valid, when it expires,
 * and whether it can actually send from the live number. Never returns the key.
 */
export async function GET(request: NextRequest) {
  const admin = await requireAdmin(request);
  if (admin instanceof NextResponse) return admin;

  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const version = process.env.WHATSAPP_GRAPH_API_VERSION || "v26.0";
  if (!token) return NextResponse.json({ configured: false }, { headers: noStore });

  const graph = `https://graph.facebook.com/${version}`;
  const headers = { Authorization: `Bearer ${token}` };
  try {
    const [debugResponse, phoneResponse] = await Promise.all([
      fetch(`${graph}/debug_token?input_token=${encodeURIComponent(token)}`, { headers, cache: "no-store" }),
      phoneNumberId
        ? fetch(`${graph}/${encodeURIComponent(phoneNumberId)}?fields=display_phone_number,verified_name`, { headers, cache: "no-store" })
        : Promise.resolve(null),
    ]);
    const debug = ((await debugResponse.json().catch(() => ({}))) as { data?: DebugTokenData }).data ?? {};
    const phone = phoneResponse ? ((await phoneResponse.json().catch(() => ({}))) as { display_phone_number?: string; verified_name?: string; error?: { message?: string } }) : null;

    const expiresAt = debug.expires_at && debug.expires_at > 0 ? new Date(debug.expires_at * 1000).toISOString() : null;
    const daysLeft = expiresAt ? Math.floor((Date.parse(expiresAt) - Date.now()) / 86_400_000) : null;
    const accounts = Array.from(new Set((debug.granular_scopes ?? []).filter((s) => s.scope.startsWith("whatsapp")).flatMap((s) => s.target_ids ?? [])));

    return NextResponse.json({
      configured: true,
      valid: debug.is_valid === true,
      type: debug.type ?? null,
      expiresAt,
      neverExpires: debug.is_valid === true && !expiresAt,
      daysLeft,
      whatsappAccounts: accounts,
      canSend: Boolean(phone && !phone.error && phone.display_phone_number),
      number: phone?.display_phone_number ?? null,
      numberName: phone?.verified_name ?? null,
      checkedAt: new Date().toISOString(),
    }, { headers: noStore });
  } catch (error) {
    console.error(JSON.stringify({ event: "admin.whatsapp_token_check_failed", failure: error instanceof Error ? error.message.slice(0, 200) : "unknown" }));
    return NextResponse.json({ error: "Meta could not be reached to check the WhatsApp key." }, { status: 502, headers: noStore });
  }
}
