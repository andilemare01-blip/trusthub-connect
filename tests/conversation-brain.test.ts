import assert from "node:assert/strict";
import test from "node:test";
import { PolicyAnswerResolver } from "../lib/answer-resolution/resolver.ts";
import type { AnswerSource } from "../lib/answer-resolution/types.ts";
import { ConversationCoordinator } from "../lib/conversation-coordinator/coordinator.ts";
import { InMemoryRuntimeConversationRepository } from "../lib/conversation-coordinator/repository.ts";
import { ConnectJourneys } from "../lib/connect/journeys.ts";
import { InMemoryConnectStore } from "../lib/connect/store.ts";
import { createConversationalAnswerer, needsLocalData, parseTagged, type ConversationInput } from "../lib/connect/ask-wisdom.ts";
import type { AiRequest } from "../lib/ai/gateway.ts";

test("the hidden CHAT/ANSWER tag decides whether a reply uses a credit, and never reaches the person", () => {
  assert.deepEqual(parseTagged("CHAT: I'm great, thanks for asking! What are you up to?"), { text: "I'm great, thanks for asking! What are you up to?", substantive: false });
  assert.deepEqual(parseTagged("ANSWER: Start with what you already know."), { text: "Start with what you already know.", substantive: true });
  assert.equal(parseTagged("Just a short reply").substantive, false);
});

test("local data is fetched only for local questions", () => {
  assert.equal(needsLocalData("I'm good and you Emily"), false);
  assert.equal(needsLocalData("explain how compound interest works"), false);
  assert.equal(needsLocalData("how much is rent in Avondale"), true);
  assert.equal(needsLocalData("help me figure out what business to start"), true);
});

test("the brain sends the conversation, a natural temperature, and data only when the message needs it", async () => {
  const sent: AiRequest[] = [];
  const gateway = { async complete(request: AiRequest) { sent.push(request); return { ok: true as const, text: "CHAT: Doing well, thanks!", costMicroUsd: 0 }; } };
  const store = new InMemoryConnectStore(() => "2026-12-16T00:00:00.000Z");
  const brain = createConversationalAnswerer(gateway, store);
  const history = [{ role: "user" as const, content: "Hi wassup" }, { role: "assistant" as const, content: "All good here! How are you doing?" }];
  const out = await brain({ message: "I'm good and you Emily", history, city: "Harare", assistantName: "Emily", firstName: "Andile", key: "k1" });
  assert.deepEqual(out, { text: "Doing well, thanks!", substantive: false });
  assert.deepEqual(sent[0].history, history);
  assert.equal(sent[0].temperature, 0.6);
  assert.equal(sent[0].user, "I'm good and you Emily", "small talk carries no data dump");
  assert.match(sent[0].system, /You are talking with Andile/);
  await brain({ message: "how much is rent in Avondale", history: [], city: "Harare", assistantName: "Emily", firstName: null, key: "k2" });
  assert.match(sent[1].user, /\[TrustHub data for Harare/);
});

function chat(answer: (input: ConversationInput) => { text: string; substantive: boolean }) {
  const NOW = "2026-12-16T00:00:00.000Z";
  const store = new InMemoryConnectStore(() => NOW);
  const empty: AnswerSource = { async search() { return { matchStatus: "none", evidence: [] }; } };
  const seen: ConversationInput[] = [];
  const journeys = new ConnectJourneys(store, undefined, () => new Date(NOW), undefined, async (input) => { seen.push(input); return answer(input); });
  const coordinator = new ConversationCoordinator(new InMemoryRuntimeConversationRepository(), new PolicyAnswerResolver({ trusthub: empty }), () => NOW, undefined, null, undefined, undefined, { journeys, store });
  let n = 0;
  const say = (text: string) => coordinator.handleTurn({ conversationId: "c-brain", channel: "whatsapp", text, providerMessageId: `wamid.brain.${n += 1}`, identityId: "301", senderPhoneNumber: "+263774444444" });
  return { store, say, seen };
}

test("small talk is a free conversation that knows what came before", async () => {
  const { store, say, seen } = chat((input) => /good and you/i.test(input.message)
    ? { text: "I'm doing great, thanks for asking! What's on your mind today?", substantive: false }
    : { text: "Hey! All good here. How are you doing?", substantive: false });
  await say("Hi");
  const first = await say("Hi wassup");
  assert.match(first.reply, /How are you doing\?/);
  const second = await say("I'm good and you Emily");
  assert.match(second.reply, /^I'm doing great, thanks for asking!/);
  assert.doesNotMatch(second.reply, /credit|\$|fuel|rent/i, "no report, no charge");
  const last = seen.at(-1)!;
  assert.ok(last.history.some((turn) => turn.role === "user" && turn.content === "Hi wassup"), "the brain saw the earlier message");
  assert.ok(last.history.some((turn) => turn.role === "assistant" && /How are you doing/.test(turn.content)), "and its own earlier reply");
  assert.ok(!last.history.some((turn) => turn.content === "I'm good and you Emily"), "the message being answered is not repeated in the history");
  assert.equal(await store.creditBalance("301"), 10);
});

test("a real conversation about starting a business uses a credit per answer, and holds back when credits run out", async () => {
  const { store, say } = chat(() => ({ text: "Good question! What's your budget, and which town are you in?", substantive: true }));
  await say("Hi");
  const answered = await say("Hey can you help me figure out what business to start?");
  assert.match(answered.reply, /What's your budget/);
  assert.match(answered.reply, /1 credit used · 9 left/);
  assert.equal(await store.creditBalance("301"), 9);
  await store.addCredits("301", -9, "deep_question", "drain");
  const held = await say("I have $300 and I'm in Chitungwiza");
  assert.match(held.reply, /out of credits/);
  assert.equal(await store.creditBalance("301"), 0);
});
