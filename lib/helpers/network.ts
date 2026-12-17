/**
 * The TrustHub helpers network: needs reach the people who can help.
 *
 *   1. Someone needs a job done: "I need a plumber in Avondale today".
 *   2. The best-matched helpers nearby get a job alert with "I can help".
 *   3. Up to three offers reach the requester, each with ratings and jobs done.
 *   4. The requester chooses one; only then are the two numbers exchanged.
 *   5. Later the bot asks how it went; the rating feeds the helper's place in line.
 *
 * Privacy: a requester's number goes only to the helper they choose, a helper's
 * only to a requester who chose them. Alerts never show who asked.
 * Honesty: nothing is called verified unless it is; an empty town is said plainly.
 */
import type { WhatsAppInteractiveMessage } from "../whatsapp/provider.ts";
import { URGENCY_LABEL, detectNeed, detectOffer, needCode, placeOf, resolveService, sharedNeedCode, urgencyOf, areasOf, type Urgency } from "./parse.ts";
import type { Helper, HelpersStore, Need, NeedAlert } from "./store.ts";

type Scalar = string | number | boolean | null;
export interface HelpersState { flow: "need" | "helper"; step: string; data: Record<string, Scalar> }
export interface HelpersContext { identityId: string | null; profileName: string | null; providerMessageId: string | null }
export interface HelpersReply {
  reply: string;
  interactive?: WhatsAppInteractiveMessage;
  state: HelpersState | null;
  action: "start_journey" | "clarify" | "answer";
}

/** A message for someone other than the person writing now. */
export interface OutgoingMessage {
  text: string;
  interactive?: WhatsAppInteractiveMessage;
  /** Approved WhatsApp template used when the person has not written to us in the last 24 hours. */
  template?: { kind: "job_alert" | "update"; params: string[]; buttonPayloads: string[] };
}
export interface HelpersNotifier {
  /** Sends to a person by identity; returns how it went out, or null when it could not be sent. */
  send(identityId: string, message: OutgoingMessage): Promise<"interactive" | "template" | null>;
}

export interface HelpersOptions {
  now?: () => Date;
  random?: () => number;
  /** The Connect WhatsApp number, digits only, for share links. */
  shareNumber?: string | null;
  /** Gives the requester credits for rating; returns true when they were added. */
  rewardRating?: (identityId: string, reference: string) => Promise<boolean>;
}

const MAX_ALERTS_PER_NEED = 6;
const MAX_OFFERS = 3;
const DAILY_ALERT_CAP = 8;
const MAX_NEEDS_PER_DAY = 5;
const NEED_TTL_HOURS: Record<Urgency, number> = { now: 12, today: 24, week: 96, flexible: 120 };
const HOUR = 3_600_000;

const YES = /^(?:yes|y|yeah|yep|ok|okay|send|send it|go|sure|confirm|join|save)\b/i;
const EDIT = /^(?:edit|change|no|wrong|fix)\b/i;

function buttons(body: string, items: [id: string, title: string][]): WhatsAppInteractiveMessage {
  return { type: "button", body: body.length > 1024 ? `${body.slice(0, 1020)}…` : body, buttons: items.slice(0, 3).map(([id, title]) => ({ id, title: title.length > 20 ? `${title.slice(0, 19)}…` : title })) };
}
const cap = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1);
const plural = (label: string) => (/(?:s|sh|ch|x)$/.test(label) ? `${label}es` : /services$|and/.test(label) ? label : `${label}s`);
const digits = (phone: string) => phone.replace(/\D/g, "");
const quote = (text: string | null, max = 200) => (text ? `“${text.length > max ? `${text.slice(0, max - 1)}…` : text}”` : "");
const whereOf = (area: string | null | undefined, city: string) => (area && area.toLocaleLowerCase() !== city.toLocaleLowerCase() ? `${area}, ${city}` : city);
const firstName = (name: string | null) => name?.trim().split(/\s+/)[0] ?? null;
/** "a plumber", "an electrician", but "beauty services" with no article. */
const aOrAn = (label: string) => (/s$/i.test(label) && !/(?:ss|us)$/i.test(label) ? label : `${/^[aeiou]/i.test(label) ? "an" : "a"} ${label}`);

/** Words that describe a name rather than being one: "my business name" is not a business called My Business Name. */
const NOT_A_NAME = /^(?:(?:my|the|our|a)\s+)?(?:(?:business|shop|salon|company|first|full|real|own)\s+)?name(?:\s+(?:is|will be|should be))?$|^(?:is|it|it is|same|the same|business|my business|my shop|my salon|whatever|anything|idk|i don'?t know|not sure)$/i;

/** "My business name call it Mitchel hairdressing" or "it's called Rudo's Salon": the name inside a longer message. */
export function nameInside(text: string): string | null {
  const match = /\b(?:call(?:ed)? it|it'?s called|it is called|called|business name(?: is|:)?|shop name(?: is|:)?|salon name(?: is|:)?|name it|trading as|name(?: is|:))\s+([\p{L}][\p{L}'&. -]{1,40}?)(?=\s*(?:[,.!?;]|\band\b|\bbut\b|\bwhy\b|$))/iu.exec(text);
  return match ? cleanName(match[1]) : null;
}

function cleanName(text: string): string | null {
  const cleaned = text.trim()
    .replace(/^(?:(?:my|our|the)\s+)?(?:business|shop|salon|company)\s+name\s+(?:is\s+|will be\s+|:\s*)?(?:call(?:ed)?\s+it\s+)?/i, "")
    .replace(/^(?:my name is|my names are|i am|i'm|im|call me|call it|it's called|it is called|called|it's|its|name:?)\s+/i, "")
    .replace(/[.!?]+$/, "").trim();
  const words = cleaned.split(/\s+/);
  if (!cleaned || words.length > 4 || cleaned.length > 40) return null;
  if (NOT_A_NAME.test(cleaned)) return null;
  if (!words.every((word) => /^[\p{L}][\p{L}'&.-]{0,19}$/u.test(word))) return null;
  if (/^(?:hi|hello|yes|no|ok|okay|menu|skip|cancel|why|what|how|where|when)$/i.test(words[0])) return null;
  return words.map((word) => word.charAt(0).toLocaleUpperCase() + word.slice(1).toLocaleLowerCase()).join(" ");
}

/** "why didn't you ask for my number?": people want to know how customers will reach them. */
const ASKS_ABOUT_NUMBER = /\b(?:my (?:phone )?number|phone number|contact(?: details| number)?|cell ?number|whatsapp number)\b/i;
const NUMBER_ANSWER = "About your number: I already have it, because you're messaging me on WhatsApp 🙂 It stays private. A customer only gets it after they pick you for their job, so no random calls at midnight.";

/** "Chiredzi CBD" or "in Chiredzi in the CBD": the part that isn't the town is the area. */
function leftoverArea(text: string, city: string): string | null {
  const rest = text.replace(new RegExp(city.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "ig"), " ")
    .replace(/\b(?:in|at|the|near|around|of|i work|i'?m|we|work|based|area|areas|town|city|centre|center|mainly|only)\b/gi, " ")
    .replace(/[,.!]/g, " ").replace(/\s+/g, " ").trim();
  if (!rest || rest.split(" ").length > 3 || !/^[\p{L}][\p{L}' -]*$/u.test(rest)) return null;
  return /^cbd$/i.test(rest) ? "CBD" : rest.split(" ").map((word) => word.charAt(0).toLocaleUpperCase() + word.slice(1)).join(" ");
}

/** Higher is better: works in the area, answers alerts, rated well, has done jobs, not just alerted. */
export function rankHelper(helper: Helper, need: Pick<Need, "area">, now: Date, alertsToday = 0): number {
  const average = helper.ratingCount ? helper.ratingSum / helper.ratingCount : 3.8;
  const answerRate = helper.alertsReceived >= 3 ? helper.alertsAnswered / helper.alertsReceived : 0.6;
  const inArea = need.area && helper.areas.some((area) => area.toLocaleLowerCase() === need.area!.toLocaleLowerCase()) ? 3 : 0;
  const recentlyAlerted = helper.lastAlertedAt && now.getTime() - Date.parse(helper.lastAlertedAt) < 2 * HOUR ? 1 : 0;
  return inArea + average + answerRate * 2 + Math.min(helper.jobsDone, 20) * 0.08 + (helper.verified ? 1 : 0) - recentlyAlerted - alertsToday * 0.3;
}

export function helperStats(helper: Helper): string {
  const parts = [helper.ratingCount ? `⭐ ${(helper.ratingSum / helper.ratingCount).toFixed(1)} from ${helper.ratingCount} rating${helper.ratingCount === 1 ? "" : "s"}` : "New on TrustHub, no ratings yet"];
  if (helper.jobsDone) parts.push(`${helper.jobsDone} job${helper.jobsDone === 1 ? "" : "s"} done through TrustHub`);
  if (helper.verified) parts.push("✔️ Verified");
  return parts.join(" · ");
}

export class HelpersNetwork {
  private readonly store: HelpersStore;
  private readonly notifier: HelpersNotifier | null;
  private readonly now: () => Date;
  private readonly random: () => number;
  private readonly shareNumber: string | null;
  private readonly rewardRating?: HelpersOptions["rewardRating"];

  constructor(store: HelpersStore, notifier: HelpersNotifier | null, options: HelpersOptions = {}) {
    this.store = store;
    this.notifier = notifier;
    this.now = options.now ?? (() => new Date());
    this.random = options.random ?? Math.random;
    this.shareNumber = options.shareNumber ?? null;
    this.rewardRating = options.rewardRating;
  }

  /** Handles the turn when it belongs to the helpers network; null otherwise. */
  async handle(text: string, context: HelpersContext, state: { flow: string; step: string; data: Record<string, Scalar> } | null): Promise<HelpersReply | null> {
    const message = text.trim();
    let match: RegExpExecArray | null;
    if ((match = /^job:(yes|no):(\S+)$/.exec(message))) return await this.answerAlert(match[2], match[1] === "yes", context);
    if ((match = /^need:pick:(\S+)$/.exec(message))) return await this.pick(match[1], context);
    if ((match = /^need:done:(\S+):(yes|no|noshow)$/.exec(message))) return await this.outcome(match[1], match[2] as "yes" | "no" | "noshow", context);
    if ((match = /^rate:need:(\S+):([1-5])$/.exec(message))) return await this.rate(match[1], Number(match[2]), context);
    if ((match = /^need:resend:(\S+)$/.exec(message))) return await this.resend(match[1], context);
    if ((match = /^helper:offer:(\S+)$/.exec(message))) return await this.offerOnShared(match[1], context);
    if ((match = /^open:(offer|job|followup):(\S+)$/.exec(message))) return await this.reopen(match[1] as "offer" | "job" | "followup", match[2], context);
    if (/^(?:stop|pause)\s+(?:jobs?|alerts?)$/i.test(message)) return await this.setPaused(true, context);
    if (/^(?:start|resume)\s+(?:jobs?|alerts?)$/i.test(message)) return await this.setPaused(false, context);
    if (/^my\s+(?:jobs?|helper(?:\s+profile)?|requests?)$/i.test(message)) return await this.mine(context);
    if (/^(?:i can help|join as (?:a )?helper|become a helper|get job alerts)$/i.test(message)) return this.beginHelper();
    if (/^(?:i need someone|i need help|post a (?:job|request)|request help)$/i.test(message)) return this.beginNeed();
    const code = sharedNeedCode(message);
    if (code) return await this.shared(code, context);
    if (state?.flow === "need" || state?.flow === "helper") {
      if (/^menu\./.test(message)) return null;
      return state.flow === "need" ? await this.continueNeed(state as HelpersState, message, context) : await this.continueHelper(state as HelpersState, message, context);
    }
    if (state) return null;
    const offer = detectOffer(message);
    if (offer?.service) return await this.helperStep({ serviceId: offer.service.id, serviceLabel: offer.service.label, city: offer.place.city, areas: offer.areas.join("|") || null, intro: message.slice(0, 300) }, context);
    const need = detectNeed(message);
    if (need?.service && need.place.city) {
      // A plain search stays a search unless there are helpers ready to answer it.
      const ready = (await this.store.candidates(need.service.id, need.place.city)).filter((helper) => helper.identityId !== context.identityId).length;
      if (!ready) return null;
      return this.needConfirm({ serviceId: need.service.id, serviceLabel: need.service.label, city: need.place.city, area: need.place.area, urgency: need.urgency, detail: message.slice(0, 500), ready }, true);
    }
    return null;
  }

  // ---------- Requesting help ----------

  beginNeed(): HelpersReply {
    const body = "📣 What do you need done, and where?\n\nFor example: *plumber in Avondale, geyser is leaking* or *mechanic in Gweru today, car won't start*";
    return { reply: body, state: { flow: "need", step: "describe", data: {} }, action: "start_journey" };
  }

  private async continueNeed(state: HelpersState, text: string, context: HelpersContext): Promise<HelpersReply> {
    const data = { ...state.data };
    if (state.step === "describe") {
      const service = resolveService(text) ?? (typeof data.serviceId === "string" ? { id: data.serviceId, label: String(data.serviceLabel) } : null);
      const place = placeOf(text);
      const tries = Number(data.tries ?? 0) + 1;
      if (!service) {
        if (tries >= 3) return { reply: "I still can't tell which kind of person you need. Type MENU to start again, or try one word, like *plumber* or *electrician*.", state: null, action: "clarify" };
        return { reply: "Which kind of person do you need? For example: plumber, electrician, mechanic, builder, tutor, hairdresser, cleaner.", state: { flow: "need", step: "describe", data: { ...data, tries, detail: data.detail ?? text.slice(0, 500) } }, action: "clarify" };
      }
      const merged = { ...data, serviceId: service.id, serviceLabel: service.label, city: place.city ?? (data.city as string | null) ?? null, area: place.area ?? (data.area as string | null) ?? null, urgency: urgencyOf(text) !== "flexible" ? urgencyOf(text) : (data.urgency as Urgency | undefined) ?? "flexible", detail: (data.detail as string | undefined) ?? text.slice(0, 500) };
      if (!merged.city) return { reply: `Got it, a ${service.label}. Which town, and which area if you know it? For example: *Avondale, Harare*`, state: { flow: "need", step: "place", data: merged }, action: "clarify" };
      return await this.needConfirmFor(merged);
    }
    if (state.step === "place") {
      const place = placeOf(` in ${text} `);
      if (!place.city) return { reply: "Which town is that in? For example: *Harare*, *Bulawayo* or *Mutare*.", state, action: "clarify" };
      return await this.needConfirmFor({ ...data, city: place.city, area: place.area ?? data.area ?? null });
    }
    if (state.step === "rate") {
      const stars = /^\s*([1-5])\b/.exec(text)?.[1];
      if (stars && typeof data.needId === "string") return await this.rate(data.needId, Number(stars), context);
      return { reply: "Reply with a number from 1 to 5.", state, action: "clarify" };
    }
    if (state.step === "confirm") {
      if (text === "need:send" || YES.test(text)) return await this.sendNeed(data, context);
      if (text === "need:edit" || EDIT.test(text)) return { reply: "No problem. Tell me again what you need and where.", state: { flow: "need", step: "describe", data: {} }, action: "clarify" };
      // "today" or "it's urgent" at this step changes when, instead of being ignored.
      const when = urgencyOf(text);
      if (when !== "flexible" && text.trim().split(/\s+/).length <= 6) return await this.needConfirmFor({ ...data, urgency: when });
      return { reply: "Tap *Send it* to alert helpers, or *Change* to fix the details.", interactive: buttons("Tap *Send it* to alert helpers, or *Change* to fix the details.", [["need:send", "📣 Send it"], ["need:edit", "Change"], ["btn.menu", "Cancel"]]), state, action: "clarify" };
    }
    return this.beginNeed();
  }

  private async needConfirmFor(data: Record<string, Scalar>): Promise<HelpersReply> {
    const ready = (await this.store.candidates(String(data.serviceId), String(data.city))).length;
    return this.needConfirm({ serviceId: String(data.serviceId), serviceLabel: String(data.serviceLabel), city: String(data.city), area: (data.area as string | null) ?? null, urgency: (data.urgency as Urgency) ?? "flexible", detail: (data.detail as string | null) ?? null, ready }, false);
  }

  private needConfirm(need: { serviceId: string; serviceLabel: string; city: string; area: string | null; urgency: Urgency; detail: string | null; ready: number }, offerDirectory: boolean): HelpersReply {
    const where = whereOf(need.area, need.city);
    const people = plural(need.serviceLabel);
    const reach = need.ready
      ? `I'll send it to up to ${Math.min(need.ready, MAX_ALERTS_PER_NEED)} trusted ${need.ready === 1 ? need.serviceLabel : people} in ${need.city}.`
      : `No ${people} have joined TrustHub in ${need.city} yet. I'll keep it open and send it to the first ones who join, and you can share it to bring them in.`;
    const body = `📣 *${cap(need.serviceLabel)}* needed in *${where}*\n🕒 ${cap(URGENCY_LABEL[need.urgency])}${need.detail ? `\n📝 ${quote(need.detail, 160)}` : ""}\n\n${reach} Your number stays private until you choose someone.`;
    const items: [string, string][] = [["need:send", "📣 Send it"], ["need:edit", "Change"]];
    items.push(offerDirectory ? [`${need.serviceLabel} in ${where}`, "🔎 Directory instead"] : ["btn.menu", "Cancel"]);
    return { reply: body, interactive: buttons(body, items), state: { flow: "need", step: "confirm", data: { serviceId: need.serviceId, serviceLabel: need.serviceLabel, city: need.city, area: need.area, urgency: need.urgency, detail: need.detail } }, action: "start_journey" };
  }

  private async sendNeed(data: Record<string, Scalar>, context: HelpersContext): Promise<HelpersReply> {
    if (!context.identityId) return { reply: "I couldn't confirm your WhatsApp number, so I can't send this. Please message TrustHub Connect directly from WhatsApp.", state: null, action: "clarify" };
    const now = this.now();
    if (await this.store.needsSince(context.identityId, new Date(now.getTime() - 24 * HOUR).toISOString()) >= MAX_NEEDS_PER_DAY) {
      return { reply: "You've sent the most requests allowed for today. Please try again tomorrow, or type MY REQUESTS to see the ones you sent.", state: null, action: "answer" };
    }
    const urgency = (data.urgency as Urgency) ?? "flexible";
    const { need } = await this.store.createNeed({
      code: needCode(this.random), requesterIdentityId: context.identityId, serviceId: String(data.serviceId), serviceLabel: String(data.serviceLabel), city: String(data.city),
      area: (data.area as string | null) ?? null, detail: (data.detail as string | null) ?? null, urgency, sourceMessageId: context.providerMessageId,
      expiresAt: new Date(now.getTime() + NEED_TTL_HOURS[urgency] * HOUR).toISOString(),
    });
    const sent = await this.dispatch(need);
    const where = whereOf(need.area, need.city);
    const people = plural(need.serviceLabel);
    const share = this.shareText(need);
    const head = sent
      ? `Sent ✅ to ${sent} ${sent === 1 ? need.serviceLabel : people} near ${where}. I'll message you here as soon as someone says they can help.`
      : `Saved ✅ No ${people} in ${need.city} have joined yet, so I'll keep your request open and send it to the first ones who join.`;
    const body = `${head}\n\nYour request is *${need.code}*. Want more people to see it? Forward this to your WhatsApp groups:\n\n${share}`;
    const items: [string, string][] = sent ? [["btn.menu", "Main menu"]] : [[`${need.serviceLabel} in ${where}`, "🔎 Search directory"], ["btn.menu", "Main menu"]];
    return { reply: body, interactive: buttons(body, items), state: null, action: "answer" };
  }

  private shareText(need: Need): string {
    const line = `Anyone in ${whereOf(need.area, need.city)} who does ${need.serviceLabel} work? Someone needs help ${need.urgency === "flexible" ? "soon" : URGENCY_LABEL[need.urgency]}.`;
    return this.shareNumber ? `${line} Tap to help: https://wa.me/${this.shareNumber}?text=HELP%20${need.code}` : `${line} Send *HELP ${need.code}* to TrustHub Connect on WhatsApp.`;
  }

  /** Alerts the best helpers not yet alerted about this need; returns how many alerts went out. */
  async dispatch(need: Need, onlyHelper?: Helper): Promise<number> {
    const now = this.now();
    const already = new Set((await this.store.alertsFor(need.id)).map((alert) => alert.helperId));
    const pool = onlyHelper ? [onlyHelper] : (await this.store.candidates(need.serviceId, need.city)).filter((helper) => helper.identityId !== need.requesterIdentityId && !already.has(helper.id));
    if (!pool.length) return 0;
    const counts = await this.store.alertCounts(pool.map((helper) => helper.id), new Date(now.getTime() - 24 * HOUR).toISOString());
    const chosen = pool.filter((helper) => onlyHelper || (counts.get(helper.id) ?? 0) < DAILY_ALERT_CAP)
      .sort((a, b) => rankHelper(b, need, now, counts.get(b.id)) - rankHelper(a, need, now, counts.get(a.id)))
      .slice(0, Math.max(0, MAX_ALERTS_PER_NEED - already.size));
    let sent = 0;
    for (const helper of chosen) {
      const alert = await this.store.recordAlert(need.id, helper.id, "sent", null);
      if (!alert) continue;
      const channel = await this.notifier?.send(helper.identityId, this.jobAlert(need, alert)).catch(() => null) ?? null;
      await this.store.updateAlert(alert.id, channel ? { channel } : { status: "failed" });
      if (!channel) continue;
      sent += 1;
      await this.store.updateHelper(helper.id, { alertsReceived: helper.alertsReceived + 1, lastAlertedAt: now.toISOString() });
    }
    if (sent) await this.store.updateNeed(need.id, { alertedCount: need.alertedCount + sent });
    return sent;
  }

  jobAlert(need: Need, alert: NeedAlert): OutgoingMessage {
    const where = whereOf(need.area, need.city);
    const text = `🔔 *New job near you*\n*${cap(need.serviceLabel)}* · ${where}\n🕒 ${cap(URGENCY_LABEL[need.urgency])}${need.detail ? `\n📝 ${quote(need.detail)}` : ""}\n\nCan you help? If they choose you, I'll send you their number.`;
    return {
      text, interactive: buttons(text, [[`job:yes:${alert.id}`, "✋ I can help"], [`job:no:${alert.id}`, "Not now"]]),
      template: { kind: "job_alert", params: [need.serviceLabel, where, need.detail ? need.detail.slice(0, 200) : "No details given", URGENCY_LABEL[need.urgency]], buttonPayloads: [`job:yes:${alert.id}`, `job:no:${alert.id}`] },
    };
  }

  // ---------- Helpers answering ----------

  private async answerAlert(alertId: string, yes: boolean, context: HelpersContext): Promise<HelpersReply> {
    const alert = await this.store.getAlert(alertId);
    const helper = alert ? await this.store.getHelper(alert.helperId) : null;
    if (!alert || !helper || helper.identityId !== context.identityId) return { reply: "I couldn't find that job alert for this number. Type MENU to carry on.", state: null, action: "answer" };
    const need = await this.store.getNeed(alert.needId);
    if (!need) return { reply: "That request is no longer available.", state: null, action: "answer" };
    if (alert.status === "accepted" || alert.status === "chosen") return { reply: alert.status === "chosen" ? "They already chose you for this one. Check the message with their number." : "You've already offered to help with this one. I'll let you know if they choose you.", state: null, action: "answer" };
    const firstAnswer = alert.status === "sent" || alert.status === "failed";
    const answered = { alertsAnswered: helper.alertsAnswered + (firstAnswer ? 1 : 0) };
    if (!yes) {
      await this.store.updateAlert(alert.id, { status: "declined", respondedAt: this.now().toISOString() });
      if (firstAnswer) await this.store.updateHelper(helper.id, answered);
      return { reply: "No problem. I'll keep sending you jobs nearby. Reply *STOP JOBS* any time to pause them.", state: null, action: "answer" };
    }
    if (need.status !== "open") {
      await this.store.updateAlert(alert.id, { status: "expired", respondedAt: this.now().toISOString() });
      return { reply: "Thanks for answering! They've already found someone for this one. Quick answers get chosen more, so I'll send you the next job nearby.", state: null, action: "answer" };
    }
    const offers = (await this.store.alertsFor(need.id)).filter((item) => item.status === "accepted" || item.status === "chosen").length;
    if (offers >= MAX_OFFERS) {
      await this.store.updateAlert(alert.id, { status: "expired", respondedAt: this.now().toISOString() });
      return { reply: `Thanks! They already have ${MAX_OFFERS} offers for this job. Answer the next one a bit faster and you'll be in front.`, state: null, action: "answer" };
    }
    await this.store.updateAlert(alert.id, { status: "accepted", respondedAt: this.now().toISOString() });
    if (firstAnswer) await this.store.updateHelper(helper.id, answered);
    const offer = await this.offerMessage(need, { ...alert, status: "accepted" }, helper);
    await this.notifier?.send(need.requesterIdentityId, offer).catch(() => null);
    return { reply: "✅ Done. I've told them you can help. If they choose you, I'll send you their number straight away.", state: null, action: "answer" };
  }

  private async helperName(helper: Helper): Promise<string> {
    return helper.displayName ?? (await this.store.person(helper.identityId).catch(() => null))?.name ?? `A ${helper.serviceLabel}`;
  }

  private async offerMessage(need: Need, alert: NeedAlert, helper: Helper): Promise<OutgoingMessage> {
    const name = await this.helperName(helper);
    const text = `✋ *${name}* can help with your ${need.serviceLabel} request (${need.code}).\n${helperStats(helper)}\n📍 Works in ${helper.areas.length ? `${helper.areas.join(", ")}, ${helper.city}` : helper.city}${helper.intro ? `\n💬 ${quote(helper.intro, 160)}` : ""}\n\nChoose them and I'll share your numbers with each other.`;
    return {
      text, interactive: buttons(text, [[`need:pick:${alert.id}`, `✅ Choose ${firstName(name) ?? "them"}`], ["btn.menu", "Wait for more"]]),
      template: { kind: "update", params: [`${name} can help with your ${need.serviceLabel} request ${need.code}.`], buttonPayloads: [`open:offer:${alert.id}`] },
    };
  }

  private async pick(alertId: string, context: HelpersContext): Promise<HelpersReply> {
    const alert = await this.store.getAlert(alertId);
    const need = alert ? await this.store.getNeed(alert.needId) : null;
    const helper = alert ? await this.store.getHelper(alert.helperId) : null;
    if (!alert || !need || !helper || need.requesterIdentityId !== context.identityId) return { reply: "I couldn't find that offer for this number. Type MENU to carry on.", state: null, action: "answer" };
    const helperPerson = await this.store.person(helper.identityId);
    const name = await this.helperName(helper);
    if (need.status === "matched" && need.chosenHelperId === helper.id) return { reply: `You already chose *${name}*. Their WhatsApp: https://wa.me/${digits(helperPerson?.phone ?? "")}`, state: null, action: "answer" };
    if (need.status !== "open") return { reply: need.status === "matched" ? "You've already chosen someone for this request. Type MY REQUESTS to see it." : "This request is closed. Type MENU to send a new one.", state: null, action: "answer" };
    if (!helperPerson) return { reply: "Sorry, I couldn't reach that helper's number. Please choose another offer.", state: null, action: "answer" };
    const now = this.now();
    const soon = need.urgency === "now" || need.urgency === "today";
    await this.store.updateNeed(need.id, { status: "matched", chosenHelperId: helper.id, chosenAt: now.toISOString(), followupDueAt: new Date(now.getTime() + (soon ? 6 : 48) * HOUR).toISOString() });
    await this.store.updateAlert(alert.id, { status: "chosen" });
    const requester = await this.store.person(need.requesterIdentityId);
    await this.notifier?.send(helper.identityId, this.wonMessage(need, requester?.phone ?? null, requester?.name ?? null)).catch(() => null);
    for (const other of await this.store.alertsFor(need.id)) {
      if (other.id === alert.id || other.status !== "accepted") continue;
      await this.store.updateAlert(other.id, { status: "expired" });
      const otherHelper = await this.store.getHelper(other.helperId);
      if (otherHelper) await this.notifier?.send(otherHelper.identityId, { text: `Thanks for offering on the ${need.serviceLabel} job in ${whereOf(need.area, need.city)}. They went with someone else this time. I'll send you the next one nearby.` }).catch(() => null);
    }
    return { reply: `Great choice 👍\n\n*${name}*'s WhatsApp: https://wa.me/${digits(helperPerson.phone)}\n\nI've sent them your number too, so expect a message. Mention request *${need.code}*. I'll check in ${soon ? "later today" : "in two days"} to see how it went.`, state: null, action: "answer" };
  }

  private wonMessage(need: Need, requesterPhone: string | null, requesterName: string | null): OutgoingMessage {
    const text = `🎉 *You got the job!*\n${cap(need.serviceLabel)} · ${whereOf(need.area, need.city)}${need.detail ? `\n📝 ${quote(need.detail)}` : ""}\n\nContact ${requesterName ? `*${requesterName}*` : "them"} now: ${requesterPhone ? `https://wa.me/${digits(requesterPhone)}` : "(number unavailable)"}\nSay you're from TrustHub (request ${need.code}). After the job they'll rate you, and good ratings bring more jobs.`;
    return { text, template: { kind: "update", params: [`you were chosen for the ${need.serviceLabel} job ${need.code}.`], buttonPayloads: [`open:job:${need.id}`] } };
  }

  // ---------- Follow-up and ratings ----------

  /** Sends due follow-ups and closes expired requests; run by the scheduler. */
  async runFollowups(limit = 25): Promise<{ followups: number; expired: number }> {
    const now = this.now().toISOString();
    const expired = await this.store.expireNeeds(now);
    let followups = 0;
    for (const need of await this.store.dueFollowups(now, limit)) {
      const message = await this.followupMessage(need);
      const sent = await this.notifier?.send(need.requesterIdentityId, message).catch(() => null);
      await this.store.updateNeed(need.id, { followupSentAt: now });
      if (sent) followups += 1;
    }
    return { followups, expired };
  }

  private async followupMessage(need: Need): Promise<OutgoingMessage> {
    const helper = need.chosenHelperId ? await this.store.getHelper(need.chosenHelperId) : null;
    const name = helper ? await this.helperName(helper) : `the ${need.serviceLabel}`;
    const text = `👋 How did *${name}* do with your ${need.serviceLabel} job (${need.code})?`;
    return {
      text, interactive: buttons(text, [[`need:done:${need.id}:yes`, "✅ Job done"], [`need:done:${need.id}:no`, "⏳ Not yet"], [`need:done:${need.id}:noshow`, "🚫 Didn't come"]]),
      template: { kind: "update", params: [`how did ${name} do with your ${need.serviceLabel} job?`], buttonPayloads: [`open:followup:${need.id}`] },
    };
  }

  private async ownNeed(needId: string, context: HelpersContext): Promise<Need | null> {
    const need = await this.store.getNeed(needId);
    return need && need.requesterIdentityId === context.identityId ? need : null;
  }

  private async outcome(needId: string, answer: "yes" | "no" | "noshow", context: HelpersContext): Promise<HelpersReply> {
    const need = await this.ownNeed(needId, context);
    if (!need) return { reply: "I couldn't find that request for this number.", state: null, action: "answer" };
    if (need.rating) return { reply: "You've already rated this one. Thank you!", state: null, action: "answer" };
    if (answer === "yes") {
      const body = "Glad it's done! How many stars would you give them?";
      return { reply: `${body}\n\nReply with a number from 1 to 5.`, interactive: { type: "list", body, buttonText: "Rate", sections: [{ title: "Your rating", rows: [5, 4, 3, 2, 1].map((stars) => ({ id: `rate:need:${need.id}:${stars}`, title: `${"⭐".repeat(stars)}`, description: ["", "Poor", "Not great", "OK", "Good", "Excellent"][stars] })) }] }, state: { flow: "need", step: "rate", data: { needId: need.id } }, action: "clarify" };
    }
    if (answer === "no") {
      await this.store.updateNeed(need.id, { followupDueAt: new Date(this.now().getTime() + 48 * HOUR).toISOString(), followupSentAt: null });
      return { reply: "OK, I'll check again in two days. Message me any time if you need someone else.", state: null, action: "answer" };
    }
    await this.store.updateNeed(need.id, { outcome: "no_show", status: "closed", closedAt: this.now().toISOString() });
    const body = `Sorry about that. That's useful to know, and it counts against them. Want me to ask other ${plural(need.serviceLabel)}?`;
    return { reply: body, interactive: buttons(body, [[`need:resend:${need.id}`, "📣 Ask others"], ["btn.menu", "Main menu"]]), state: null, action: "answer" };
  }

  private async rate(needId: string, stars: number, context: HelpersContext): Promise<HelpersReply> {
    const need = await this.ownNeed(needId, context);
    if (!need || !need.chosenHelperId) return { reply: "I couldn't find that request for this number.", state: null, action: "answer" };
    if (need.rating) return { reply: "You've already rated this one. Thank you!", state: null, action: "answer" };
    const helper = await this.store.getHelper(need.chosenHelperId);
    await this.store.updateNeed(need.id, { rating: stars, outcome: "done", status: "closed", closedAt: this.now().toISOString() });
    if (helper) {
      await this.store.updateHelper(helper.id, { ratingSum: helper.ratingSum + stars, ratingCount: helper.ratingCount + 1, jobsDone: helper.jobsDone + 1 });
      await this.notifier?.send(helper.identityId, { text: `${"⭐".repeat(stars)} You got a ${stars}-star rating for the ${need.serviceLabel} job in ${whereOf(need.area, need.city)}. ${stars >= 4 ? "Great work, it moves you up the list!" : "Thanks for doing the job."}` }).catch(() => null);
    }
    const rewarded = context.identityId && this.rewardRating ? await this.rewardRating(context.identityId, `need:${need.id}`).catch(() => false) : false;
    return { reply: `Thanks! ${stars} star${stars === 1 ? "" : "s"} saved. Your rating helps the next person choose well.${rewarded ? " +5 credits 🎉" : ""}`, state: null, action: "answer" };
  }

  private async resend(needId: string, context: HelpersContext): Promise<HelpersReply> {
    const need = await this.ownNeed(needId, context);
    if (!need) return { reply: "I couldn't find that request for this number.", state: null, action: "answer" };
    const now = this.now();
    await this.store.updateNeed(need.id, { status: "open", chosenHelperId: null, chosenAt: null, followupDueAt: null, followupSentAt: null });
    const reopened = { ...need, status: "open" as const, expiresAt: need.expiresAt > now.toISOString() ? need.expiresAt : new Date(now.getTime() + 48 * HOUR).toISOString() };
    const sent = await this.dispatch(reopened);
    return { reply: sent ? `Sent to ${sent} more ${plural(need.serviceLabel)}. I'll let you know when someone answers.` : `There are no other ${plural(need.serviceLabel)} in ${need.city} on TrustHub yet. I'll keep the request open for the next ones who join.`, state: null, action: "answer" };
  }

  private async reopen(kind: "offer" | "job" | "followup", id: string, context: HelpersContext): Promise<HelpersReply> {
    if (kind === "offer") {
      const alert = await this.store.getAlert(id);
      const need = alert ? await this.ownNeed(alert.needId, context) : null;
      const helper = alert ? await this.store.getHelper(alert.helperId) : null;
      if (!alert || !need || !helper) return { reply: "That offer is no longer available. Type MENU to carry on.", state: null, action: "answer" };
      const offer = await this.offerMessage(need, alert, helper);
      return { reply: offer.text, interactive: offer.interactive, state: null, action: "answer" };
    }
    if (kind === "followup") {
      const need = await this.ownNeed(id, context);
      if (!need) return { reply: "I couldn't find that request for this number.", state: null, action: "answer" };
      const message = await this.followupMessage(need);
      return { reply: message.text, interactive: message.interactive, state: null, action: "answer" };
    }
    const need = await this.store.getNeed(id);
    const helper = need?.chosenHelperId ? await this.store.getHelper(need.chosenHelperId) : null;
    if (!need || !helper || helper.identityId !== context.identityId) return { reply: "I couldn't find that job for this number.", state: null, action: "answer" };
    const requester = await this.store.person(need.requesterIdentityId);
    return { reply: this.wonMessage(need, requester?.phone ?? null, requester?.name ?? null).text, state: null, action: "answer" };
  }

  // ---------- Joining as a helper ----------

  beginHelper(): HelpersReply {
    const body = "🙋 Get job alerts for what you do. It's free.\n\nWhat do you do, and where do you work? For example: *I'm a plumber in Avondale and Borrowdale, Harare*";
    return { reply: body, state: { flow: "helper", step: "describe", data: {} }, action: "start_journey" };
  }

  private async continueHelper(state: HelpersState, text: string, context: HelpersContext): Promise<HelpersReply> {
    const data = { ...state.data };
    if (state.step === "describe") {
      const service = resolveService(text);
      const place = placeOf(text);
      const areas = areasOf(text);
      const named = nameInside(text);
      if (named) data.name = named;
      const aside = ASKS_ABOUT_NUMBER.test(text) ? `${NUMBER_ANSWER}\n\n` : "";
      if (!service && !data.serviceId) {
        const tries = Number(data.tries ?? 0) + 1;
        if (tries >= 3) return { reply: `${aside}I couldn't match that to a service yet. Try a single word like *plumber*, *electrician* or *hairdresser*, or type MENU to start again.`, state: null, action: "clarify" };
        const lead = named ? `Lovely, *${named}* it is. ` : "";
        return { reply: `${aside}${lead}What service do you offer? For example: plumbing, electrical, mechanic, building, cleaning, tutoring, hair or nails.`, state: { flow: "helper", step: "describe", data: { ...data, tries } }, action: "clarify" };
      }
      if (aside) {
        const next = await this.helperStep({ ...data, serviceId: service?.id ?? data.serviceId ?? null, serviceLabel: service?.label ?? data.serviceLabel ?? null, city: place.city ?? data.city ?? null, areas: areas.join("|") || (place.area ?? null) || (data.areas as string | null) || null, intro: (data.intro as string | null) ?? text.slice(0, 300) }, context);
        return { ...next, reply: `${aside}${next.reply}`, interactive: next.interactive ? { ...next.interactive, body: `${aside}${next.interactive.body}`.slice(0, 1024) } : undefined };
      }
      return await this.helperStep({ ...data, serviceId: service?.id ?? data.serviceId ?? null, serviceLabel: service?.label ?? data.serviceLabel ?? null, city: place.city ?? data.city ?? null, areas: areas.join("|") || (place.area ?? null) || (data.areas as string | null) || null, intro: (data.intro as string | null) ?? text.slice(0, 300) }, context);
    }
    if (state.step === "place") {
      const place = placeOf(` in ${text} `);
      if (!place.city) return { reply: "Which town do you work in? For example: *Harare*, or *Avondale and Borrowdale, Harare*.", state, action: "clarify" };
      const areas = areasOf(text);
      const area = areas.join("|") || place.area || leftoverArea(text, place.city) || (data.areas as string | null) || null;
      return await this.helperStep({ ...data, city: place.city, areas: area }, context);
    }
    if (state.step === "name") {
      const name = nameInside(text) ?? cleanName(text);
      if (!name) {
        const aside = ASKS_ABOUT_NUMBER.test(text) ? `${NUMBER_ANSWER}\n\n` : "";
        return { reply: `${aside}Sure! Just type the name itself. For example: *Mitchell Hairdressing*, or simply *Mitchell*.`, state, action: "clarify" };
      }
      return await this.helperStep({ ...data, name }, context);
    }
    if (state.step === "edit") {
      // They typed the new name straight away ("call it Mitchel Hairdressing").
      const typedName = nameInside(text);
      if (typedName) {
        const next = await this.helperStep({ ...data, name: typedName }, context);
        const aside = ASKS_ABOUT_NUMBER.test(text) ? `${NUMBER_ANSWER}\n\n` : "";
        return aside ? { ...next, reply: `${aside}${next.reply}`, interactive: next.interactive ? { ...next.interactive, body: `${aside}${next.interactive.body}`.slice(0, 1024) } : undefined } : next;
      }
      if (text === "helper:edit:what" || /\b(?:what|service|job|work|trade)\b/i.test(text)) return { reply: "What service do you offer? For example: *hairdresser*, *plumber* or *mechanic*.", state: { flow: "helper", step: "describe", data: { ...data, serviceId: null, serviceLabel: null } }, action: "clarify" };
      if (text === "helper:edit:where" || /\b(?:where|town|area|place|location)\b/i.test(text)) return { reply: "Where do you work? The town, and the areas if you like. For example: *CBD, Chiredzi*", state: { flow: "helper", step: "place", data }, action: "clarify" };
      if (text === "helper:edit:name" || /\bname\b/i.test(text)) return { reply: "What name should customers see? For example: *Mitchell Hairdressing*.", state: { flow: "helper", step: "name", data }, action: "clarify" };
      // They typed the fix straight away ("Harare", "barber").
      const service = resolveService(text);
      const place = placeOf(` in ${text} `);
      if (service || place.city) return await this.helperStep({ ...data, ...(service ? { serviceId: service.id, serviceLabel: service.label } : {}), ...(place.city ? { city: place.city, areas: areasOf(text).join("|") || place.area || leftoverArea(text, place.city) || null } : {}) }, context);
      const name = cleanName(text);
      if (name) return await this.helperStep({ ...data, name }, context);
      const body = "What would you like to change?";
      return { reply: body, interactive: buttons(body, [["helper:edit:what", "What I do"], ["helper:edit:where", "Where I work"], ["helper:edit:name", "My name"]]), state, action: "clarify" };
    }
    if (state.step === "confirm") {
      if (text === "helper:save" || YES.test(text)) return await this.saveHelper(data, context);
      if (text === "helper:edit" || EDIT.test(text)) {
        const body = "No problem. What would you like to change?";
        return { reply: body, interactive: buttons(body, [["helper:edit:what", "What I do"], ["helper:edit:where", "Where I work"], ["helper:edit:name", "My name"]]), state: { ...state, step: "edit" }, action: "clarify" };
      }
      // Some people type the change instead of tapping ("call it Mitchel Hairdressing").
      const named = nameInside(text);
      if (named) return await this.helperStep({ ...data, name: named }, context);
      if (ASKS_ABOUT_NUMBER.test(text)) {
        const body = `${NUMBER_ANSWER}\n\nTap *Join* to start getting job alerts, or *Change* to fix the details.`;
        return { reply: body, interactive: buttons(body, [["helper:save", "✅ Join"], ["helper:edit", "Change"], ["btn.menu", "Cancel"]]), state, action: "clarify" };
      }
      const body = "Tap *Join* to start getting job alerts, or *Change* to fix the details.";
      return { reply: body, interactive: buttons(body, [["helper:save", "✅ Join"], ["helper:edit", "Change"], ["btn.menu", "Cancel"]]), state, action: "clarify" };
    }
    return this.beginHelper();
  }

  /** Asks for whatever is still missing, then shows the summary to confirm. */
  private async helperStep(data: Record<string, Scalar>, context: HelpersContext): Promise<HelpersReply> {
    // A person is a hairdresser; a hair salon is a place. The id that matches jobs stays the same.
    if (data.serviceLabel === "hair salon") data = { ...data, serviceLabel: "hairdresser" };
    if (!data.serviceId) return { reply: "What service do you offer? For example: plumbing, electrical, mechanic, building, cleaning, tutoring, hair or nails.", state: { flow: "helper", step: "describe", data }, action: "start_journey" };
    if (!data.city) return { reply: `Nice, ${aOrAn(String(data.serviceLabel))}! Which town do you work in, and which areas? For example: *Avondale and Borrowdale, Harare*`, state: { flow: "helper", step: "place", data }, action: "start_journey" };
    const known = (data.name as string | null) ?? context.profileName ?? (context.identityId ? (await this.store.person(context.identityId).catch(() => null))?.name : null) ?? null;
    if (!known) return { reply: "What name should customers see when you offer to help? Your first name or business name.", state: { flow: "helper", step: "name", data }, action: "start_journey" };
    const areas = typeof data.areas === "string" && data.areas ? data.areas.split("|") : [];
    const where = areas.length ? `${areas.join(", ")}, ${data.city}` : String(data.city);
    const body = `🙋 *${cap(String(data.serviceLabel))}* in *${where}*\nName customers see: *${known}*\n\nWhen someone nearby needs ${aOrAn(String(data.serviceLabel))}, I'll send you the job here. You choose which jobs to take, and it's free.`;
    return { reply: body, interactive: buttons(body, [["helper:save", "✅ Join"], ["helper:edit", "Change"], ["btn.menu", "Cancel"]]), state: { flow: "helper", step: "confirm", data: { ...data, name: known } }, action: "start_journey" };
  }

  private async saveHelper(data: Record<string, Scalar>, context: HelpersContext): Promise<HelpersReply> {
    if (!context.identityId) return { reply: "I couldn't confirm your WhatsApp number, so I can't save this. Please message TrustHub Connect directly from WhatsApp.", state: null, action: "clarify" };
    const areas = typeof data.areas === "string" && data.areas ? data.areas.split("|") : [];
    const { helper, created } = await this.store.saveHelper({ identityId: context.identityId, displayName: (data.name as string | null) ?? null, serviceId: String(data.serviceId), serviceLabel: String(data.serviceLabel), city: String(data.city), areas, intro: (data.intro as string | null) ?? null, sourceMessageId: context.providerMessageId });
    const where = areas.length ? `${areas.join(", ")}, ${helper.city}` : helper.city;
    const lines = [`${created ? "You're in" : "Updated"}, ${firstName(helper.displayName) ?? "friend"}! 🎉 I'll send you *${helper.serviceLabel}* jobs in ${where}. Now we wait for the phone to buzz.`, "", "• Answer job alerts fast: quick helpers get chosen more", "• Good ratings move you up the list", "• Reply *STOP JOBS* to pause, *MY JOBS* to see your profile"];
    let extra = "";
    const acceptNeed = typeof data.acceptNeed === "string" ? data.acceptNeed : null;
    if (acceptNeed) {
      const need = await this.store.getNeed(acceptNeed);
      if (need && need.status === "open" && need.requesterIdentityId !== context.identityId) {
        const alert = await this.store.recordAlert(need.id, helper.id, "sent", "interactive");
        if (alert) {
          const answer = await this.answerAlert(alert.id, true, context);
          extra = `\n\nAbout request ${need.code}: ${answer.reply}`;
        }
      }
    } else {
      const open = (await this.store.openNeeds(helper.serviceId, helper.city, 3)).filter((need) => need.requesterIdentityId !== context.identityId);
      let sent = 0;
      for (const need of open) sent += await this.dispatch(need, helper);
      if (sent) extra = `\n\n🔔 There ${sent === 1 ? "is already 1 request" : `are already ${sent} requests`} near you. I've just sent ${sent === 1 ? "it" : "them"} to you.`;
    }
    return { reply: `${lines.join("\n")}${extra}`, state: null, action: "answer" };
  }

  // ---------- Shared requests, settings, my profile ----------

  private async shared(code: string, context: HelpersContext): Promise<HelpersReply> {
    const need = await this.store.needByCode(code);
    if (!need || need.status !== "open") return { reply: `Request ${code} is already sorted or has closed. Type MENU to find help or offer yours.`, state: null, action: "answer" };
    if (need.requesterIdentityId === context.identityId) return { reply: `That's your own request (${code}). I'll message you as soon as someone offers to help.`, state: null, action: "answer" };
    const mine = context.identityId ? (await this.store.helpersOf(context.identityId)).find((helper) => helper.serviceId === need.serviceId) : null;
    const where = whereOf(need.area, need.city);
    if (mine) {
      const alert = await this.store.recordAlert(need.id, mine.id, "sent", "interactive") ?? (await this.store.alertsFor(need.id)).find((item) => item.helperId === mine.id) ?? null;
      if (!alert) return { reply: "I couldn't open that request just now. Please try again.", state: null, action: "answer" };
      const message = this.jobAlert(need, alert);
      return { reply: message.text, interactive: message.interactive, state: null, action: "answer" };
    }
    const body = `📣 Request *${need.code}*: someone needs a *${need.serviceLabel}* in *${where}* (${URGENCY_LABEL[need.urgency]}).${need.detail ? `\n📝 ${quote(need.detail)}` : ""}\n\nDo you do ${need.serviceLabel} work? Join as a helper in one minute and I'll send them your offer.`;
    return { reply: body, interactive: buttons(body, [[`helper:offer:${need.id}`, "✋ I can help"], ["btn.menu", "Main menu"]]), state: null, action: "answer" };
  }

  private async offerOnShared(needId: string, context: HelpersContext): Promise<HelpersReply> {
    const need = await this.store.getNeed(needId);
    if (!need || need.status !== "open") return { reply: "That request has already been sorted. I'll send you the next one if you join as a helper: type *I CAN HELP*.", state: null, action: "answer" };
    return await this.helperStep({ serviceId: need.serviceId, serviceLabel: need.serviceLabel, city: need.city, areas: need.area, intro: null, acceptNeed: need.id }, context);
  }

  private async setPaused(paused: boolean, context: HelpersContext): Promise<HelpersReply> {
    const mine = context.identityId ? await this.store.helpersOf(context.identityId) : [];
    if (!mine.length) {
      const body = "You're not getting job alerts yet. Want to join as a helper?";
      return { reply: body, interactive: buttons(body, [["menu.helper", "🙋 I can help"], ["btn.menu", "Main menu"]]), state: null, action: "answer" };
    }
    for (const helper of mine) await this.store.updateHelper(helper.id, { status: paused ? "paused" : "active" });
    return { reply: paused ? "Paused ⏸️ You won't get job alerts. Reply *START JOBS* to turn them back on." : "You're back on ▶️ I'll send you jobs nearby again.", state: null, action: "answer" };
  }

  private async mine(context: HelpersContext): Promise<HelpersReply> {
    const mine = context.identityId ? await this.store.helpersOf(context.identityId) : [];
    if (!mine.length) {
      const body = "You haven't joined as a helper yet. Tell me what you do and you'll start getting job alerts.";
      return { reply: body, interactive: buttons(body, [["menu.helper", "🙋 I can help"], ["menu.need", "📣 I need someone"], ["btn.menu", "Main menu"]]), state: null, action: "answer" };
    }
    const lines = mine.map((helper) => `• *${cap(helper.serviceLabel)}* in ${helper.areas.length ? `${helper.areas.join(", ")}, ${helper.city}` : helper.city}${helper.status === "paused" ? " (paused)" : ""}\n  ${helperStats(helper)} · answered ${helper.alertsAnswered} of ${helper.alertsReceived} alerts`);
    return { reply: `Your helper profile:\n\n${lines.join("\n")}\n\nReply *STOP JOBS* to pause or *START JOBS* to resume.`, state: null, action: "answer" };
  }
}
