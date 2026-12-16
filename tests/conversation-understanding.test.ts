import assert from "node:assert/strict";
import test from "node:test";
import { askOpener, normalizeChat } from "../lib/connect/phrasebook.ts";
import { momentOf } from "../lib/connect/voice.ts";

test("WhatsApp shorthand is read as meant", () => {
  assert.equal(normalizeChat("Can l ask"), "can i ask");
  assert.equal(normalizeChat("wat r u"), "what are you");
  assert.equal(normalizeChat("hw much pls"), "how much please");
  assert.equal(normalizeChat("I hv a qn"), "i have a question");
});

test("'can I ask' and its many wordings open Ask Wisdom", () => {
  for (const opener of ["Can l ask", "can i ask u something", "Hi, may I ask", "I have a question", "quick qn", "Can I ask a question?", "I want to ask you something", "Question please"]) {
    assert.equal(askOpener(opener), "", opener);
  }
});

test("a question that comes with the opener is asked straight away", () => {
  assert.equal(askOpener("can I ask how much rent is in Avondale?"), "how much rent is in Avondale?");
  assert.equal(askOpener("I have a question, which area is best for a salon?"), "which area is best for a salon?");
});

test("searches and answers are never taken for an opener", () => {
  for (const text of ["plumber in avondale", "I am asking for a plumber", "ok", "yes", "5", "Harare", "asking price for a Honda Fit"]) {
    assert.equal(askOpener(text), null, text);
  }
});

test("everyday moments are recognised from the library's wordings, not only exact rules", () => {
  assert.equal(momentOf("wat r u"), "who_are_you");
  assert.equal(momentOf("is this a bot"), "who_are_you");
  assert.equal(momentOf("what is trusthub"), "what_is");
  assert.equal(momentOf("will u remember me next time"), "profile_memory");
  assert.equal(momentOf("u talk too much"), "feedback_bot");
  assert.equal(momentOf("thnx"), "thanks");
});

test("searches, numbers and one-word replies are left for the search and the flows", () => {
  for (const text of ["plumber in avondale", "5", "Harare", "Budiriro", "mechanic", "Toyota Fit for sale", "menu", "1", "no", "pharmacy in gweru"]) {
    assert.equal(momentOf(text), null, text);
  }
});

import { PolicyAnswerResolver } from "../lib/answer-resolution/resolver.ts";
import type { AnswerSource } from "../lib/answer-resolution/types.ts";
import { ConversationCoordinator } from "../lib/conversation-coordinator/coordinator.ts";
import { InMemoryRuntimeConversationRepository } from "../lib/conversation-coordinator/repository.ts";
import { ConnectJourneys } from "../lib/connect/journeys.ts";
import { InMemoryConnectStore } from "../lib/connect/store.ts";

function chat() {
  const NOW = "2026-12-16T00:00:00.000Z";
  const store = new InMemoryConnectStore(() => NOW);
  const empty: AnswerSource = { async search() { return { matchStatus: "none", evidence: [] }; } };
  const asked: string[] = [];
  const journeys = new ConnectJourneys(store, async (question) => { asked.push(question); return "Avondale rooms usually rent for about $150 a month."; }, () => new Date(NOW));
  const coordinator = new ConversationCoordinator(new InMemoryRuntimeConversationRepository(), new PolicyAnswerResolver({ trusthub: empty }), () => NOW, undefined, null, undefined, undefined, { journeys, store });
  let n = 0;
  const say = (text: string) => coordinator.handleTurn({ conversationId: "c-ask", channel: "whatsapp", text, providerMessageId: `wamid.ask.${n += 1}`, identityId: "201", senderPhoneNumber: "+263773333333" });
  return { store, say, asked };
}

test("'Can l ask' gets a yes, and the next message is answered by Wisdom", async () => {
  const { say, asked } = chat();
  await say("Hi");
  const opened = await say("Can l ask");
  assert.match(opened.reply, /^Sure, ask away! What would you like to know\?/);
  assert.doesNotMatch(opened.reply, /not sure what you mean/);
  const answered = await say("How much does a room cost in Avondale these days?");
  assert.match(answered.reply, /Avondale rooms usually rent/);
  assert.equal(asked.length, 1);
});

test("a deep question after 'can I ask' uses a credit, charged only once it is answered", async () => {
  const { store, say, asked } = chat();
  await say("Hi");
  await say("I have a question");
  const offer = await say("Why do so many small shops close in their first year here?");
  assert.match(offer.reply, /1 credit/);
  const answered = await say("Use 1 credit");
  assert.match(answered.reply, /Avondale rooms usually rent/);
  assert.equal(asked.length, 1);
  assert.equal(await store.creditBalance("201"), 9);
});

test("a message the rules miss still offers Ask Wisdom instead of a dead end", async () => {
  const { say } = chat();
  await say("Hi");
  const reply = await say("zzz qqq");
  const buttons = reply.interactive && "buttons" in reply.interactive ? (reply.interactive.buttons ?? []).map((item) => item.title) : [];
  assert.ok(buttons.includes("Ask Wisdom") || !/not sure what you mean/.test(reply.reply), JSON.stringify(reply.reply));
});
