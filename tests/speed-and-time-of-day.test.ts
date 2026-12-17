import assert from "node:assert/strict";
import test from "node:test";
import { AiGateway } from "../lib/ai/gateway.ts";
import { InMemoryAiSpendLedger } from "../lib/ai/spend-ledger.ts";
import { readAiConfig } from "../lib/ai/config.ts";
import { createConversationalAnswerer, harareClock, TRUSTHUB_SCOPE } from "../lib/connect/ask-wisdom.ts";
import { InMemoryConnectStore } from "../lib/connect/store.ts";
import { hararePartOfDay, matchTimeOfDay } from "../lib/connect/voice.ts";
import { handoverLine } from "../lib/connect/persona.ts";

// Harare is UTC+2: 10:48 UTC is 12:48 in Harare, 15:38 UTC is 17:38.
const LUNCH = new Date("2026-12-17T10:48:00Z");
const EVENING = new Date("2026-12-17T15:38:00Z");
const MORNING = new Date("2026-12-17T06:30:00Z");

test("greetings follow the clock in Harare, not the line picked from the library", () => {
  assert.equal(hararePartOfDay(LUNCH), "afternoon");
  assert.equal(hararePartOfDay(EVENING), "evening");
  assert.equal(matchTimeOfDay("Good evening, Chipo. Good to see you again.", LUNCH), "Good afternoon, Chipo. Good to see you again.");
  assert.equal(matchTimeOfDay("Good afternoon. What are we sorting out today?", EVENING), "Good evening. What are we sorting out today?");
  assert.equal(matchTimeOfDay("Good evening, Tapiwa.", MORNING), "Good morning, Tapiwa.");
  assert.equal(matchTimeOfDay("good night, stay safe", LUNCH), "have a good day, stay safe");
  assert.equal(matchTimeOfDay("Hi there!", LUNCH), "Hi there!");
});

test("the handover line never talks about the night in the afternoon", () => {
  assert.match(handoverLine("Wisdom", "Emily", LUNCH), /this afternoon/);
  assert.match(handoverLine("Wisdom", "Emily", EVENING), /this evening/);
  assert.doesNotMatch(handoverLine("Wisdom", "Emily", EVENING), /night/);
});

test("the AI is told the real time in Harare", () => {
  assert.match(harareClock(EVENING).label, /17:38 \(evening\)/);
  assert.equal(harareClock(LUNCH).greeting, "Good afternoon");
});

function slowBodyFetch(delayMs: number): typeof fetch {
  // OpenRouter answers with headers at once and keeps the body open while a slow model thinks.
  return (async (_url: string, init?: RequestInit) => {
    const signal = init?.signal;
    const body = new ReadableStream({
      start(controller) {
        const timer = setTimeout(() => {
          controller.enqueue(new TextEncoder().encode(JSON.stringify({ choices: [{ message: { content: "CHAT: I'm well, thanks!" } }], usage: { prompt_tokens: 10, completion_tokens: 5 } })));
          controller.close();
        }, delayMs);
        signal?.addEventListener("abort", () => { clearTimeout(timer); controller.error(Object.assign(new Error("aborted"), { name: "AbortError" })); });
      },
    });
    return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
}

test("a model that sends headers and then stalls is cut off at the time budget", async () => {
  const status = readAiConfig({ AI_PROVIDER_API_KEY: "test" });
  const gateway = new AiGateway(status, new InMemoryAiSpendLedger(), slowBodyFetch(60_000));
  const started = Date.now();
  const result = await gateway.complete({ key: "k1", purpose: "conversation", system: "s", user: "How are you", timeoutMs: 1200 });
  const took = Date.now() - started;
  assert.equal(result.ok, false);
  assert.equal(!result.ok && result.reason, "timeout");
  assert.ok(took < 4000, `gave up after ${took}ms instead of waiting for the slow model`);
});

test("a fast model still answers inside the budget", async () => {
  const status = readAiConfig({ AI_PROVIDER_API_KEY: "test" });
  const gateway = new AiGateway(status, new InMemoryAiSpendLedger(), slowBodyFetch(50));
  const result = await gateway.complete({ key: "k2", purpose: "conversation", system: "s", user: "How are you", timeoutMs: 3000 });
  assert.equal(result.ok, true);
});

test("small talk asks the AI for a quick reply; the prompt keeps it on TrustHub's work", async () => {
  const calls: { system: string; timeoutMs?: number }[] = [];
  const answer = createConversationalAnswerer({ complete: async (request) => { calls.push({ system: request.system, timeoutMs: request.timeoutMs }); return { ok: true, text: "CHAT: Good evening! All well here.", costMicroUsd: 0 }; } }, new InMemoryConnectStore());
  const out = await answer({ message: "How are you", history: [], city: null, assistantName: "Wisdom", firstName: null, key: "x", quick: true, now: EVENING });
  assert.equal(out?.text, "Good evening! All well here.");
  assert.ok((calls[0].timeoutMs ?? 99_999) <= 6000);
  assert.match(calls[0].system, /Good evening/);
  assert.match(calls[0].system, /STAY ON TOPIC/);
  assert.match(calls[0].system, /review/i);
  assert.ok(TRUSTHUB_SCOPE.length >= 5);
});
