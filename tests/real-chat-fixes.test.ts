/**
 * Replays of real chats from 17 Dec 2026 that went wrong, through the whole coordinator.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { PolicyAnswerResolver } from "../lib/answer-resolution/resolver.ts";
import type { AnswerSource } from "../lib/answer-resolution/types.ts";
import { createConversationUnderstandingProvider } from "../lib/ai/understanding.ts";
import { ConversationCoordinator } from "../lib/conversation-coordinator/coordinator.ts";
import { InMemoryRuntimeConversationRepository } from "../lib/conversation-coordinator/repository.ts";
import { ConnectJourneys } from "../lib/connect/journeys.ts";
import { isOffTopic } from "../lib/connect/persona.ts";
import { InMemoryConnectStore } from "../lib/connect/store.ts";
import { SERVICE_TAXONOMY } from "../lib/discovery/service-taxonomy.ts";
import { HelpersNetwork, nameInside, type HelpersNotifier } from "../lib/helpers/network.ts";
import { InMemoryHelpersStore } from "../lib/helpers/store.ts";

const empty: AnswerSource = { async search() { return { matchStatus: "none", evidence: [] }; } };

function chat(profileName: string | null = null) {
  const now = () => new Date("2026-12-17T15:42:00.000Z");
  const store = new InMemoryConnectStore(() => now().toISOString());
  const helpers = new InMemoryHelpersStore(now);
  helpers.addPerson("201", "+263771000201", profileName ?? "");
  const notifier: HelpersNotifier = { async send() { return "interactive" as const; } };
  const network = new HelpersNetwork(helpers, notifier, { now, random: () => 0.3, shareNumber: "263719000000", rewardRating: async () => true });
  const journeys = new ConnectJourneys(store, undefined, now, network);
  const coordinator = new ConversationCoordinator(new InMemoryRuntimeConversationRepository(), new PolicyAnswerResolver({ trusthub: empty }), () => now().toISOString(), undefined, null, undefined, undefined, { journeys, store });
  const understanding = createConversationUnderstandingProvider(undefined, {});
  let n = 0;
  const say = async (text: string) => {
    n += 1;
    const understood = await understanding.understand(text, { idempotencyKey: `k${n}` });
    return await coordinator.handleTurn({ conversationId: "c201", channel: "whatsapp", text, request: understood.request ?? undefined, providerMessageId: `wamid.${n}`, identityId: "201", senderPhoneNumber: "+263771000201" });
  };
  return { say, store, helpers };
}

test("a business name is read from what people actually type, and placeholders are not names", () => {
  assert.equal(nameInside("My business name call it Mitchel hairdressing and why didn't you ask for my number?"), "Mitchel Hairdressing");
  assert.equal(nameInside("it's called Rudo's Salon"), "Rudo's Salon");
  assert.equal(nameInside("My business name"), null);
  assert.equal(nameInside("hairdresser in Chiredzi"), null);
});

test("hairdresser sign-up: area kept, placeholder name refused, Change asks what to change, typed name and number question handled", async () => {
  const { say } = chat();
  await say("menu.helper");
  const town = await say("I’m a hairdresser");
  assert.match(town.reply, /Nice, a hairdresser!/);
  const asked = await say("In Chiredzi in the CBD");
  assert.match(asked.reply, /What name should customers see/);
  const placeholder = await say("My business name");
  assert.match(placeholder.reply, /Just type the name itself/, "\"My business name\" is not a name");
  const confirm = await say("Mitchell");
  assert.match(confirm.reply, /CBD, Chiredzi/);
  const change = await say("helper:edit");
  assert.match(change.reply, /What would you like to change/);
  const fixed = await say("My business name call it Mitchel hairdressing and why didn’t you as for my number?");
  assert.match(fixed.reply, /I already have it/);
  assert.match(fixed.reply, /Name customers see: \*Mitchel Hairdressing\*/);
  assert.match(fixed.reply, /CBD, Chiredzi/, "changing the name keeps the place");
  const joined = await say("helper:save");
  assert.match(joined.reply, /You're in, Mitchel!/);
});

test("reviewing a business that isn't listed yet: it is added, then the review is taken", async () => {
  const { say, store } = chat("Tendai");
  await say("4");
  await say("btn.write_review");
  await say("Sunny Bakery in Harare");
  await say("Add it");
  await say("bakery");
  const phone = await say("Avondale, Harare");
  assert.match(phone.reply, /Got it, Avondale, Harare/);
  await say("btn.skip");
  const rate = await say("yes");
  assert.match(rate.reply, /how was \*Sunny Bakery\*/i);
  await say("5");
  const saved = await say("Great bread, friendly staff");
  assert.match(saved.reply, /Saved\. Thank you!/);
  const review = (store as unknown as { reviews: { submittedBusiness?: boolean; rating: number }[] }).reviews.at(-1);
  assert.equal(review?.rating, 5);
  assert.equal(review?.submittedBusiness, true);
});

test("typos in trades are understood, and correct words are never changed", async () => {
  assert.equal(SERVICE_TAXONOMY.correctTypos("plumbr in avondale"), "plumber in avondale");
  for (const fine of ["hotel", "phone shops", "hair salons", "primary schools", "my car wont start"]) assert.equal(SERVICE_TAXONOMY.correctTypos(fine), fine);
  const { say } = chat("Tendai");
  const found = await say("i need a mechanc in budiriro asap my car wont start");
  assert.match(found.reply, /mechanic/);
  assert.doesNotMatch(found.reply, /mechanc|data shows/);
});

test("a new request in the middle of a scam check is followed, not called a bad number", async () => {
  const { say } = chat("Tendai");
  await say("5");
  const switched = await say("actually i want to find a plumber in avondale");
  assert.match(switched.reply, /plumber/);
  assert.doesNotMatch(switched.reply, /doesn't look like a phone number|to find a plumber/);
});

test("questions TrustHub doesn't deal with get a kind 'not what we do', with what it can do", async () => {
  assert.equal(isOffTopic("what is 25 times 17"), true);
  assert.equal(isOffTopic("who won the champions league"), true);
  assert.equal(isOffTopic("plumber in Avondale"), false);
  const { say } = chat("Tendai");
  const reply = await say("who won the champions league");
  assert.match(reply.reply, /not something TrustHub deals with|outside my lane|above my pay grade/);
  assert.match(reply.reply, /Find a trusted business/);
});

test("branches show their street, the town once, and customers can report wrong details", async () => {
  const { say, store } = chat();
  store.businesses.push(
    { id: "a1111111-1111-4111-8111-111111111111", name: "Chicken Inn", category: "Food & Dining", city: "Harare", area: "Avondale", address: "King George Rd, Avondale, Harare", phone: "+263771000001", reviewsCount: 2 },
    { id: "b2222222-2222-4222-8222-222222222222", name: "Chicken Inn", category: "Food & Dining", city: "Harare", area: "Harare", address: null, phone: null, reviewsCount: 0 },
  );
  const listed = await say("review Chicken Inn in Harare");
  const text = listed.reply ?? "";
  assert.match(text, /Chicken Inn · King George Rd, Avondale, Harare/);
  assert.doesNotMatch(text, /Harare, Harare/);
  const rows = (listed.interactive as { sections?: { rows: { id: string }[] }[] } | undefined)?.sections?.[0]?.rows ?? [];
  assert.ok(rows.some((row) => row.id === "biz:wrong"));
  const asked = await say("biz:wrong");
  assert.match(asked.reply ?? "", /What's wrong/);
  await say("they are the same place");
  assert.equal(store.corrections.length, 1);
  assert.deepEqual(store.corrections[0].businessIds.sort(), ["a1111111-1111-4111-8111-111111111111", "b2222222-2222-4222-8222-222222222222"]);
});

test("'Maid anywhere' finds housekeeping jobs only, never unrelated vacancies, and each advert once", async () => {
  const { say, store } = chat();
  const at = "2026-12-17T10:00:00.000Z";
  const job = (id: string, title: string, city: string | null) => ({ id, intent: "recruiting" as const, category: "jobs", title, priceText: null, city, area: null, phone: null, status: "approved" as const, createdAt: at });
  store.listings.push(
    job("j1", "Sales & Marketing Executives", "Harare"), job("j2", "Sales & Marketing Executives", "Harare"),
    job("j3", "Cake Decorator (Cake Fairy Byo)", "Bulawayo"), job("j4", "Driver", "Harare"),
    job("j5", "Housekeeper (1 Post) – Holy Cross Lodges", "Chirumanzu"),
  );
  await say("menu.jobs");
  await say("btn.find_work");
  const found = (await say("Maid anywhere")).reply ?? "";
  assert.match(found, /Housekeeper/);
  assert.doesNotMatch(found, /Sales|Cake|Driver/);
  const sales = (await say("sales jobs")).reply ?? "";
  assert.equal(sales.match(/Sales & Marketing Executives/g)?.length, 1);
});
