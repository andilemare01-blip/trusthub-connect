import assert from "node:assert/strict";
import test from "node:test";
import { PolicyAnswerResolver } from "../lib/answer-resolution/resolver.ts";
import type { AnswerSource } from "../lib/answer-resolution/types.ts";
import { ConversationCoordinator } from "../lib/conversation-coordinator/coordinator.ts";
import { InMemoryRuntimeConversationRepository } from "../lib/conversation-coordinator/repository.ts";
import { ConnectJourneys } from "../lib/connect/journeys.ts";
import { InMemoryConnectStore } from "../lib/connect/store.ts";
import { MENU_ROWS, resolveMenuSelection } from "../lib/connect/menu.ts";
import { HelpersNetwork, rankHelper, type HelpersNotifier, type OutgoingMessage } from "../lib/helpers/network.ts";
import { InMemoryHelpersStore, type Helper } from "../lib/helpers/store.ts";
import { detectNeed, detectOffer, resolveService, sharedNeedCode, urgencyOf } from "../lib/helpers/parse.ts";
import { WhatsAppHelpersNotifier } from "../lib/helpers/whatsapp-notifier.ts";
import { parseMetaWhatsAppWebhook } from "../lib/whatsapp/meta-webhook.ts";

const START = Date.parse("2026-12-09T10:00:00.000Z");
const empty: AnswerSource = { async search() { return { matchStatus: "none", evidence: [] }; } };

class RecordingNotifier implements HelpersNotifier {
  readonly sent: { to: string; message: OutgoingMessage }[] = [];
  async send(identityId: string, message: OutgoingMessage) { this.sent.push({ to: identityId, message }); return "interactive" as const; }
  to(identityId: string) { return this.sent.filter((item) => item.to === identityId); }
  last(identityId: string) { return this.to(identityId).at(-1)?.message; }
}

function setup() {
  let clock = START;
  const now = () => new Date(clock);
  const store = new InMemoryConnectStore(() => now().toISOString());
  const helpers = new InMemoryHelpersStore(now);
  helpers.addPerson("201", "+263771000201", "Tafadzwa");
  helpers.addPerson("202", "+263771000202", "Rudo");
  helpers.addPerson("301", "+263772000301", "Chipo");
  const notifier = new RecordingNotifier();
  const rewarded: string[] = [];
  const network = new HelpersNetwork(helpers, notifier, { now, random: () => 0.12345, shareNumber: "263719000000", rewardRating: async (id, ref) => { rewarded.push(`${id}:${ref}`); return true; } });
  const journeys = new ConnectJourneys(store, undefined, now, network);
  const coordinator = new ConversationCoordinator(new InMemoryRuntimeConversationRepository(), new PolicyAnswerResolver({ trusthub: empty }), () => now().toISOString(), undefined, null, undefined, undefined, { journeys, store });
  let n = 0;
  const say = async (identityId: string, text: string) => {
    const result = await coordinator.handleTurn({ conversationId: `c${identityId}`, channel: "whatsapp", text, providerMessageId: `wamid.${identityId}.${n += 1}`, identityId, senderPhoneNumber: helpers.people.get(identityId)?.phone ?? "+263770000000" });
    return result;
  };
  return { store, helpers, notifier, network, say, rewarded, advance: (hours: number) => { clock += hours * 3_600_000; } };
}

async function join(ctx: ReturnType<typeof setup>, identityId: string, text: string) {
  await ctx.say(identityId, text);
  const confirmed = await ctx.say(identityId, "helper:save");
  return confirmed;
}

test("understands needs and offers, and keeps places to visit out of the helpers network", () => {
  const need = detectNeed("I need a plumber in Avondale today, geyser is leaking");
  assert.equal(need?.service?.id, "plumber");
  assert.equal(need?.place.city, "Harare");
  assert.equal(need?.place.area, "Avondale");
  assert.equal(need?.urgency, "today");
  assert.equal(detectNeed("plumber in Avondale"), null, "a bare search stays a search");
  assert.equal(detectNeed("I need a restaurant in Harare"), null, "restaurants are places, not helpers");
  const offer = detectOffer("I'm a plumber in Avondale and Borrowdale, Harare");
  assert.equal(offer?.service?.id, "plumber");
  assert.equal(offer?.place.city, "Harare");
  assert.deepEqual(offer?.areas, ["Avondale", "Borrowdale"]);
  assert.equal(detectOffer("I'm looking for a plumber in Harare"), null);
  assert.equal(resolveService("electrician")?.id, "electrician");
  assert.equal(sharedNeedCode("HELP N01234"), "N01234");
  assert.equal(urgencyOf("asap please"), "now");
});

test("the menu leads with the helpers network and stays inside WhatsApp's limits", () => {
  assert.equal(MENU_ROWS.length, 10);
  assert.equal(MENU_ROWS[0].id, "menu.need");
  assert.equal(MENU_ROWS[1].id, "menu.helper");
  for (const row of MENU_ROWS) {
    assert.ok([...row.title].length <= 24, row.title);
    assert.ok(row.description.length <= 72, row.description);
  }
  assert.equal(resolveMenuSelection("menu.ask")?.id, "menu.ask", "old buttons keep working");
  assert.equal(resolveMenuSelection("menu.add_business")?.id, "menu.add_business");
});

test("the full loop: join, need, alert, offer, choose, follow up, rate", async () => {
  const ctx = setup();
  const joined = await join(ctx, "201", "I'm a plumber in Avondale, Harare");
  assert.match(joined.reply, /You're in, Tafadzwa/);
  assert.equal(ctx.helpers.helpers.length, 1);
  assert.deepEqual(ctx.helpers.helpers[0].areas, ["Avondale"]);

  const asked = await ctx.say("301", "menu.need");
  assert.match(asked.reply, /What do you need done/);
  const confirm = await ctx.say("301", "plumber in Avondale today, geyser leaking");
  assert.match(confirm.reply, /Plumber\* needed in \*Avondale, Harare/);
  assert.match(confirm.reply, /number stays private/);
  const sent = await ctx.say("301", "need:send");
  assert.match(sent.reply, /Sent ✅ to 1 plumber/);
  assert.match(sent.reply, /wa\.me\/263719000000\?text=HELP%20N/);

  const alert = ctx.notifier.last("201");
  assert.ok(alert?.interactive?.buttons?.[0].id.startsWith("job:yes:"));
  assert.doesNotMatch(alert!.text, /263772000301|Chipo/, "the alert never shows who asked");

  const accepted = await ctx.say("201", alert!.interactive!.buttons![0].id);
  assert.match(accepted.reply, /I've told them you can help/);
  const offer = ctx.notifier.last("301");
  assert.match(offer!.text, /Tafadzwa\* can help/);
  assert.match(offer!.text, /New on TrustHub, no ratings yet/);
  assert.doesNotMatch(offer!.text, /263771000201/, "the helper's number is shared only after choosing");

  const picked = await ctx.say("301", offer!.interactive!.buttons![0].id);
  assert.match(picked.reply, /wa\.me\/263771000201/);
  assert.match(ctx.notifier.last("201")!.text, /You got the job!.*\n[\s\S]*wa\.me\/263772000301/);

  ctx.advance(7);
  const run = await ctx.network.runFollowups();
  assert.equal(run.followups, 1);
  const followup = ctx.notifier.last("301");
  assert.match(followup!.text, /How did \*Tafadzwa\* do/);
  const done = await ctx.say("301", followup!.interactive!.buttons![0].id);
  assert.match(done.reply, /How many stars/);
  const rated = await ctx.say("301", done.interactive!.sections![0].rows[0].id);
  assert.match(rated.reply, /5 stars saved/);
  assert.match(rated.reply, /\+5 credits/);
  const helper = ctx.helpers.helpers[0];
  assert.equal(helper.ratingCount, 1);
  assert.equal(helper.jobsDone, 1);
  assert.equal(helper.alertsAnswered, 1);
  assert.match(ctx.notifier.last("201")!.text, /5-star rating/);
  assert.equal(ctx.rewarded.length, 1);
  assert.match((await ctx.say("301", done.interactive!.sections![0].rows[0].id)).reply, /already rated/);
});

test("a plain search stays a search when no helpers are ready, and offers the helpers when they are", async () => {
  const ctx = setup();
  assert.equal(await ctx.network.handle("I need a plumber in Harare", { identityId: "301", profileName: null, providerMessageId: "m1" }, null), null);
  await join(ctx, "201", "I'm a plumber in Harare");
  const reply = await ctx.network.handle("I need a plumber in Harare", { identityId: "301", profileName: null, providerMessageId: "m2" }, null);
  assert.match(reply!.reply, /trusted plumber in Harare/);
  assert.equal(reply!.interactive!.buttons![2].id, "plumber in Harare", "the directory is one tap away");
});

test("nobody yet: the request is kept open and reaches the first helper who joins", async () => {
  const ctx = setup();
  await ctx.say("301", "menu.need");
  await ctx.say("301", "electrician in Bulawayo");
  const sent = await ctx.say("301", "need:send");
  assert.match(sent.reply, /No electricians in Bulawayo have joined yet/);
  assert.equal(sent.interactive?.buttons?.[0].id, "electrician in Bulawayo", "the directory is one tap away");
  const joined = await join(ctx, "202", "I am an electrician in Bulawayo");
  assert.match(joined.reply, /already 1 request near you/);
  assert.match(ctx.notifier.last("202")!.text, /New job near you/);
});

test("a request shared in a group brings in a new helper whose offer goes straight to the requester", async () => {
  const ctx = setup();
  await ctx.say("301", "menu.need");
  await ctx.say("301", "builder in Gweru");
  await ctx.say("301", "need:send");
  const code = ctx.helpers.needs[0].code;
  const opened = await ctx.say("202", `HELP ${code}`);
  assert.match(opened.reply, /someone needs a \*builder\* in \*Gweru\*/);
  const offering = await ctx.say("202", opened.interactive!.buttons![0].id);
  assert.match(offering.reply, /Builder\* in \*Gweru/);
  const saved = await ctx.say("202", "helper:save");
  assert.match(saved.reply, /I've told them you can help/);
  assert.match(ctx.notifier.last("301")!.text, /Rudo\* can help/);
});

test("a no-show can be sent to other helpers, and pausing stops alerts", async () => {
  const ctx = setup();
  await join(ctx, "201", "I'm a mechanic in Harare");
  await join(ctx, "202", "I'm a mechanic in Harare");
  ctx.helpers.helpers[1].ratingSum = 20; ctx.helpers.helpers[1].ratingCount = 4; ctx.helpers.helpers[1].jobsDone = 4;
  await ctx.say("202", "STOP JOBS");
  assert.equal(ctx.helpers.helpers[1].status, "paused");
  await ctx.say("301", "menu.need");
  await ctx.say("301", "mechanic in Harare, car won't start");
  await ctx.say("301", "need:send");
  assert.equal(ctx.notifier.to("202").length, 0, "a paused helper gets nothing");
  await ctx.say("201", ctx.notifier.last("201")!.interactive!.buttons![0].id);
  await ctx.say("301", ctx.notifier.last("301")!.interactive!.buttons![0].id);
  const need = ctx.helpers.needs[0];
  const noShow = await ctx.say("301", `need:done:${need.id}:noshow`);
  assert.match(noShow.reply, /Want me to ask other mechanics/);
  await ctx.say("202", "START JOBS");
  const resent = await ctx.say("301", `need:resend:${need.id}`);
  assert.match(resent.reply, /Sent to 1 more mechanic/);
  assert.match(ctx.notifier.last("202")!.text, /New job near you/);
});

test("nobody can act on someone else's alert or request", async () => {
  const ctx = setup();
  await join(ctx, "201", "I'm a plumber in Harare");
  await ctx.say("301", "menu.need");
  await ctx.say("301", "plumber in Harare");
  await ctx.say("301", "need:send");
  const alertId = ctx.helpers.alerts[0].id;
  assert.match((await ctx.say("202", `job:yes:${alertId}`)).reply, /couldn't find that job alert/);
  await ctx.say("201", `job:yes:${alertId}`);
  assert.match((await ctx.say("202", `need:pick:${alertId}`)).reply, /couldn't find that offer/);
});

test("matching puts helpers in the requested area and with good ratings first", () => {
  const base: Helper = { id: "h", identityId: "1", displayName: null, serviceId: "plumber", serviceLabel: "plumber", city: "Harare", areas: [], intro: null, status: "active", verified: false, jobsDone: 0, ratingSum: 0, ratingCount: 0, alertsReceived: 0, alertsAnswered: 0, lastAlertedAt: null, createdAt: "" };
  const now = new Date(START);
  const local = rankHelper({ ...base, areas: ["Avondale"] }, { area: "Avondale" }, now);
  const far = rankHelper(base, { area: "Avondale" }, now);
  const rated = rankHelper({ ...base, ratingSum: 25, ratingCount: 5, jobsDone: 5 }, { area: null }, now);
  const poor = rankHelper({ ...base, ratingSum: 5, ratingCount: 5, alertsReceived: 10, alertsAnswered: 1 }, { area: null }, now);
  assert.ok(local > far);
  assert.ok(rated > poor);
});

test("WhatsApp delivery: free-form inside 24 hours, a template outside it, nothing without one", async () => {
  const helpers = new InMemoryHelpersStore();
  const sent: unknown[] = [];
  const sender = { async sendMessage(message: unknown) { sent.push(message); return { providerMessageId: "x", status: "accepted" as const, acceptedAt: "" }; } };
  const now = () => new Date(START);
  helpers.addPerson("1", "+263771000001", null, new Date(START - 3_600_000).toISOString());
  helpers.addPerson("2", "+263771000002", null, new Date(START - 48 * 3_600_000).toISOString());
  const message: OutgoingMessage = { text: "hi", template: { kind: "job_alert", params: ["plumber", "Harare", "leak", "today"], buttonPayloads: ["job:yes:a", "job:no:a"] } };
  const withTemplate = new WhatsAppHelpersNotifier(sender, helpers, { WHATSAPP_TEMPLATE_JOB_ALERT: "trusthub_job_alert" }, now);
  assert.equal(await withTemplate.send("1", message), "interactive");
  assert.equal(await withTemplate.send("2", message), "template");
  assert.deepEqual((sent[1] as { template: unknown }).template, { name: "trusthub_job_alert", language: "en", bodyParams: ["plumber", "Harare", "leak", "today"], buttonPayloads: ["job:yes:a", "job:no:a"] });
  assert.equal(await new WhatsAppHelpersNotifier(sender, helpers, {}, now).send("2", message), null);
  assert.equal(sent.length, 2);
});

test("a tapped template button arrives as its payload", async () => {
  const message = await parseMetaWhatsAppWebhook({ object: "whatsapp_business_account", entry: [{ changes: [{ value: { contacts: [{ wa_id: "263771000001" }], messages: [{ id: "wamid.1", from: "263771000001", timestamp: "1796000000", type: "button", button: { payload: "job:yes:abc", text: "I can help" } }] } }] }] });
  assert.equal(message?.text, "job:yes:abc");
});
