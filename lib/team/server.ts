import "server-only";
import { readAiConfig } from "@/lib/ai/config";
import { MetaCloudWhatsAppProvider } from "@/lib/whatsapp/meta-cloud-provider";
import type { BriefingSender, ChiefDb, ChiefEnv } from "./chief";

/** What the chief of staff needs to know about how TrustHub is set up. */
export function chiefEnv(): ChiefEnv {
  const ai = readAiConfig();
  const paidModel = ai.enabled && !/(^|\/)free$|:free$/i.test(ai.config.model);
  return { paidModel, briefingTemplate: !!process.env.WHATSAPP_BRIEFING_TEMPLATE };
}

/** Sends the briefing through TrustHub's own WhatsApp number. */
export function briefingSender(): BriefingSender | null {
  const provider = new MetaCloudWhatsAppProvider();
  if (!provider.isSendConfigured()) return null;
  const template = process.env.WHATSAPP_BRIEFING_TEMPLATE;
  return {
    async text(to, text) { await provider.sendMessage({ toPhoneNumber: to, text, correlationId: "chief-briefing" }); },
    template: template ? async (to, summary) => {
      await provider.sendMessage({ toPhoneNumber: to, text: summary, correlationId: "chief-briefing", template: { name: template, language: process.env.WHATSAPP_BRIEFING_TEMPLATE_LANGUAGE ?? "en", bodyParams: [summary] } });
    } : null,
  };
}

export const asChiefDb = (db: unknown) => db as ChiefDb;
