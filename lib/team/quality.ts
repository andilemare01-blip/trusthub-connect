/**
 * James, the quality checker: every night he talks to the real conversation engine the way customers do,
 * through every part of the menu, and reports anything broken. He uses throwaway in-memory data, so no real
 * customer, business or WhatsApp message is touched.
 */
import { PolicyAnswerResolver } from "../answer-resolution/resolver.ts";
import type { AnswerSource } from "../answer-resolution/types.ts";
import { createConversationUnderstandingProvider } from "../ai/understanding.ts";
import { ConversationCoordinator } from "../conversation-coordinator/coordinator.ts";
import { InMemoryRuntimeConversationRepository } from "../conversation-coordinator/repository.ts";
import { ConnectJourneys } from "../connect/journeys.ts";
import { InMemoryConnectStore } from "../connect/store.ts";
import { HelpersNetwork, type HelpersNotifier } from "../helpers/network.ts";
import { InMemoryHelpersStore } from "../helpers/store.ts";
import type { QualityResult } from "./departments.ts";

interface Step { say: string; expect?: RegExp; avoid?: RegExp }
interface Scenario { name: string; profileName?: string; steps: Step[] }

/** Replies that mean something went wrong, whatever was asked. */
const BROKEN = /\bundefined\b|\bnull\b|\[object |NaN|Something went wrong|error occurred/i;
const LOST = /not sure what you mean|didn't quite get that|lost me|beyond me for now|riddle to me|slipped past me|gave me nothing to work with/i;

export const SCENARIOS: Scenario[] = [
  { name: "Greeting and menu", steps: [{ say: "Hi", expect: /Find a business/ }, { say: "menu", expect: /Find a business/ }] },
  { name: "Small talk", profileName: "Tendai", steps: [{ say: "how are you", avoid: LOST }, { say: "tell me a joke", avoid: LOST }, { say: "thanks", avoid: LOST }] },
  { name: "Find a business", profileName: "Tendai", steps: [{ say: "plumber in Avondale", expect: /plumber/i, avoid: LOST }] },
  { name: "Typos are understood", profileName: "Tendai", steps: [{ say: "plumbr in avondale", expect: /plumber/i, avoid: /plumbr/ }, { say: "i need a mechanc in budiriro asap my car wont start", expect: /mechanic/i, avoid: /mechanc/ }] },
  { name: "Write a review of a new business", profileName: "Tendai", steps: [
    { say: "4" }, { say: "btn.write_review" }, { say: "Sunny Bakery in Harare", expect: /Add it|Sunny Bakery/ }, { say: "Add it" }, { say: "bakery" },
    { say: "btn.skip" }, { say: "yes", expect: /how was/i }, { say: "5" }, { say: "Great bread and friendly staff", expect: /Saved\. Thank you!/ },
  ] },
  { name: "Helper sign-up", steps: [
    { say: "menu.helper", expect: /What do you do/ }, { say: "I'm a hairdresser", expect: /hairdresser/ }, { say: "In Chiredzi in the CBD", expect: /name/i },
    { say: "My business name", expect: /type the name itself/ }, { say: "Mitchell", expect: /CBD, Chiredzi/ }, { say: "helper:save", expect: /You're in/ },
  ] },
  { name: "I need someone", profileName: "Tendai", steps: [{ say: "1" }, { say: "I need a plumber in Avondale, my geyser is leaking", expect: /plumber/i, avoid: LOST }] },
  { name: "Scam check", profileName: "Tendai", steps: [{ say: "5", expect: /number/i }, { say: "0771 234 567", expect: /reports? found|reported/i }] },
  { name: "Change of mind mid-flow", profileName: "Tendai", steps: [{ say: "5" }, { say: "actually i want to find a plumber in avondale", expect: /plumber/i, avoid: /doesn't look like a phone number/ }] },
  { name: "Buy & sell, jobs, houses, area", profileName: "Tendai", steps: [{ say: "6", avoid: LOST }, { say: "menu" }, { say: "7", avoid: LOST }, { say: "menu" }, { say: "8", avoid: LOST }, { say: "menu" }, { say: "9", avoid: LOST }] },
  { name: "Off-topic questions", profileName: "Tendai", steps: [{ say: "who won the champions league", expect: /TrustHub/ }, { say: "what is 25 times 17", expect: /TrustHub/ }] },
  { name: "Complaints are heard", profileName: "Tendai", steps: [{ say: "why are you taking so long", avoid: LOST }] },
];

const empty: AnswerSource = { async search() { return { matchStatus: "none", evidence: [] }; } };

function engine(profileName: string | null, at: Date) {
  const now = () => at;
  const store = new InMemoryConnectStore(() => now().toISOString());
  const helpers = new InMemoryHelpersStore(now);
  helpers.addPerson("qa-1", "+263700000999", profileName ?? "");
  const notifier: HelpersNotifier = { async send() { return "interactive" as const; } };
  const network = new HelpersNetwork(helpers, notifier, { now, random: () => 0.3, shareNumber: "263700000000", rewardRating: async () => true });
  const journeys = new ConnectJourneys(store, undefined, now, network);
  const coordinator = new ConversationCoordinator(new InMemoryRuntimeConversationRepository(), new PolicyAnswerResolver({ trusthub: empty }), () => now().toISOString(), undefined, null, undefined, undefined, { journeys, store });
  const understanding = createConversationUnderstandingProvider(undefined, {});
  let count = 0;
  return async (text: string): Promise<string> => {
    count += 1;
    const understood = await understanding.understand(text, { idempotencyKey: `qa-${count}` });
    const result = await coordinator.handleTurn({ conversationId: "qa-conversation", channel: "whatsapp", text, request: understood.request ?? undefined, providerMessageId: `qa.${count}`, identityId: "qa-1", senderPhoneNumber: "+263700000999" });
    return result.reply ?? "";
  };
}

/** Runs every scenario and returns what passed and what broke, with the exact message that broke it. */
export async function runQualityCheck(at: Date = new Date(), scenarios: Scenario[] = SCENARIOS): Promise<QualityResult> {
  const failures: QualityResult["failures"] = [];
  let passed = 0;
  for (const scenario of scenarios) {
    const say = engine(scenario.profileName ?? null, at);
    let problem: string | null = null;
    for (const step of scenario.steps) {
      let reply: string;
      try { reply = await say(step.say); } catch (error) { problem = `crashed on "${step.say}" (${error instanceof Error ? error.message.slice(0, 80) : "unknown"})`; break; }
      if (!reply.trim()) { problem = `no reply to "${step.say}"`; break; }
      if (BROKEN.test(reply)) { problem = `broken reply to "${step.say}"`; break; }
      if (step.expect && !step.expect.test(reply)) { problem = `"${step.say}" got: ${reply.replace(/\s+/g, " ").slice(0, 90)}`; break; }
      if (step.avoid && step.avoid.test(reply)) { problem = `"${step.say}" got: ${reply.replace(/\s+/g, " ").slice(0, 90)}`; break; }
    }
    if (problem) failures.push({ scenario: scenario.name, problem });
    else passed += 1;
  }
  return { passed, failed: failures.length, failures };
}
