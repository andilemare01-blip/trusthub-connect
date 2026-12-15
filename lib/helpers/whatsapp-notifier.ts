/**
 * Sends helpers-network messages to people other than the one writing now.
 *
 * WhatsApp only allows a free-form message (with buttons) within 24 hours of
 * the person's last message to us. Outside that window it must be an approved
 * template. Template names are configured, not hard-coded, because they are
 * created and approved in Meta Business Manager (see docs/HELPERS_NETWORK.md):
 *   WHATSAPP_TEMPLATE_JOB_ALERT  body {{1}} service, {{2}} place, {{3}} details, {{4}} when;
 *                                quick replies "I can help", "Not now"
 *   WHATSAPP_TEMPLATE_UPDATE     body "TrustHub Connect update: {{1}} Tap below to see it."; quick reply "Show me"
 *   WHATSAPP_TEMPLATE_LANGUAGE   defaults to "en"
 * With no template configured, a person outside the window is simply not
 * messaged and the alert is recorded as failed. Nothing is sent that Meta
 * would reject, so the number's quality rating is protected.
 */
import type { OutboundWhatsAppMessage, WhatsAppDeliveryMetadata } from "../whatsapp/provider.ts";
import type { HelpersNotifier, OutgoingMessage } from "./network.ts";
import type { HelpersStore } from "./store.ts";

type Env = Record<string, string | undefined>;
interface Sender { sendMessage(message: OutboundWhatsAppMessage): Promise<WhatsAppDeliveryMetadata> }

/** Margin under Meta's 24 hours, so a message is never sent just after the window closed. */
const WINDOW_MS = 23 * 3_600_000;

export class WhatsAppHelpersNotifier implements HelpersNotifier {
  private readonly sender: Sender;
  private readonly store: HelpersStore;
  private readonly env: Env;
  private readonly now: () => Date;

  constructor(sender: Sender, store: HelpersStore, env: Env = process.env, now: () => Date = () => new Date()) {
    this.sender = sender;
    this.store = store;
    this.env = env;
    this.now = now;
  }

  async send(identityId: string, message: OutgoingMessage): Promise<"interactive" | "template" | null> {
    const person = await this.store.person(identityId);
    if (!person) return null;
    const last = await this.store.lastInboundAt(identityId);
    if (last && this.now().getTime() - Date.parse(last) < WINDOW_MS) {
      await this.sender.sendMessage({ toPhoneNumber: person.phone, text: message.text, interactive: message.interactive });
      return "interactive";
    }
    const template = message.template;
    const name = template?.kind === "job_alert" ? this.env.WHATSAPP_TEMPLATE_JOB_ALERT?.trim() : template?.kind === "update" ? this.env.WHATSAPP_TEMPLATE_UPDATE?.trim() : undefined;
    if (!template || !name) return null;
    await this.sender.sendMessage({
      toPhoneNumber: person.phone,
      text: message.text,
      template: { name, language: this.env.WHATSAPP_TEMPLATE_LANGUAGE?.trim() || "en", bodyParams: template.params, buttonPayloads: template.buttonPayloads },
    });
    return "template";
  }
}
