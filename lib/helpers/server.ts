import "server-only";
import { MetaCloudWhatsAppProvider } from "../whatsapp/meta-cloud-provider";
import { connectWhatsappNumber } from "../connect/agents.ts";
import type { ConnectStore } from "../connect/store.ts";
import { HelpersNetwork } from "./network.ts";
import { SupabaseHelpersStore, type HelpersDbClient } from "./supabase-store.ts";
import { WhatsAppHelpersNotifier } from "./whatsapp-notifier.ts";

/** The live helpers network: Supabase storage, WhatsApp delivery, credits for ratings. Server-only. */
export function createServerHelpersNetwork(client: unknown, connectStore?: ConnectStore): HelpersNetwork {
  const store = new SupabaseHelpersStore(client as HelpersDbClient);
  const notifier = new WhatsAppHelpersNotifier(new MetaCloudWhatsAppProvider(), store);
  return new HelpersNetwork(store, notifier, {
    shareNumber: connectWhatsappNumber(),
    rewardRating: connectStore ? async (identityId, reference) => (await connectStore.addCredits(identityId, 5, "review", reference)).added : undefined,
  });
}
