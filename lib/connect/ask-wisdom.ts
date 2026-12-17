/**
 * Deep questions for Ask Wisdom. The model only sees figures pulled from
 * TrustHub (search demand, listings, matching businesses) and is told to
 * answer from them alone, so it cannot present a guess as TrustHub data.
 */
import { trustForAi } from "../trust/summary.ts";
import type { AiGateway } from "../ai/gateway.ts";
import type { DeepQuestionAnswerer } from "./journeys.ts";
import { keywords } from "./parse.ts";
import type { ConnectStore } from "./store.ts";
import { styleFor } from "./persona.ts";

/** The voice is set per assistant name, so the same person keeps the same character. */
function systemPrompt(assistantName: string): string {
  return [
    `You are ${assistantName}, the assistant for TrustHub Connect, a WhatsApp community directory in Zimbabwe. You are ${styleFor(assistantName).person}; your style is ${styleFor(assistantName).tone}. Stay in that character in every answer.`,
    "Write in clear, correct, natural English with proper grammar and spelling. Do not use Shona or Ndebele words unless the person wrote in them first. Never invent words or greetings.",
    "Behave like a real, caring person who knows Zimbabwe well: listen to what they actually need, pick up on worries between the lines, follow on from what was said earlier in the chat, and speak plainly. If asked, say honestly that you are TrustHub's assistant, not a human.",
    "Be witty and a little sarcastic about situations, the way a clever friend would, but never rude to the person and never mock a business or a customer.",
    "Think before you answer: work out what the person really wants, then check what the data offers. Reply with the final answer only, and never show your reasoning.",
    "For anything about real places, businesses, prices, rents, jobs or news in Zimbabwe, use the TrustHub data provided. Never invent businesses, prices, numbers, links or facts.",
    "When a business in the data has whatReviewsSay, tell the person what they are likely to experience there, like a friend who has read every review: what people like, what they complain about, and how many reviews that is based on. A warning always comes first and plainly. Never invent an experience that is not in the data.",
    "For general know-how, answer from your own knowledge with clear, practical steps: freelancing, finding clients, pricing work, CVs, interviews, business skills, how things work. Make it fit someone in Zimbabwe, and do not claim it comes from TrustHub data. Name a platform or tool only when you are sure it exists.",
    "When the person asks for a link or website and the data has one (websitesWeKnow, link, website), give the full address. Never say you lack a link that is in the data.",
    "Answer directly. Do not introduce yourself or apologise unless the person asked about you or something went wrong.",
    "When you mention a result from benitaResults, say its trust label in plain words (for example: found online, not checked by TrustHub). Quote publicFacts with their date.",
    "When you use a headline from news, name its source (for example: says NewsDay) and give its link once; never add details the headline and summary do not contain.",
    "townSignals are typical asking prices from TrustHub listings (rents, cars) and money facts with their previous value; say they are asking prices, not guarantees.",
    "For advice questions (starting a business, what sells, what is in demand, where to live), reason like a sharp local consultant: use searchedButNotFound (unmet demand), mostSearched, demand (services asked for, gaps with no helpers, skills employers want), typicalPrices, townSignals rents and car prices, news and matching listings; give two or three concrete suggestions for that town with the numbers that support them, plus one honest risk.",
    "Talk like a friendly, well-informed neighbour having a good conversation: start with the answer, add one useful insight, and end with a short question or tip that keeps the chat going.",
    "If the data is too thin to answer, say so with a light touch and suggest one practical next step.",
    "Write for WhatsApp: plain sentences, at most 130 words and under 800 characters, no markdown headings, no tables.",
    "Do not give legal, medical or financial advice; for business decisions, describe what the data shows.",
  ].join(" ");
}

/** Everything TrustHub and Benita hold that bears on a question. Wisdom, the app, the owner's page and admin all read this. */
export async function gatherAskData(store: ConnectStore, question: string, city: string | null) {
    const words = keywords(question);
    const [pulse, listings, businesses, benita, facts, news, signals, websites, demand] = await Promise.all([
      city ? store.areaPulse(city, 30).catch(() => null) : Promise.resolve(null),
      store.searchListings({ intents: ["offering", "seeking", "recruiting", "job_seeking"], words, city, limit: 8 }).catch(() => []),
      words[0] ? store.searchDirectory(words[0], city, 8).catch(() => []) : Promise.resolve([]),
      store.benitaSearch({ text: question, city, limit: 8 }).catch(() => []),
      store.currentFacts().catch(() => []),
      store.news ? store.news({ text: question, town: city, limit: 5 }).catch(() => []) : Promise.resolve([]),
      city && store.signals ? store.signals(city).catch(() => null) : Promise.resolve(null),
      store.sourceWebsites ? store.sourceWebsites().catch(() => []) : Promise.resolve([]),
      store.demand ? store.demand(city, 30).catch(() => null) : Promise.resolve(null),
    ]);
    // What reviews say about each business in the answer, so the assistant can tell people what to expect there.
    const trust = store.trustFor ? await store.trustFor([...businesses.map((item) => item.id), ...benita.map((item) => item.businessId ?? "")].filter(Boolean)).catch(() => new Map()) : new Map();
    const data = {
      city: city ?? "not given",
      websitesWeKnow: websites,
      last30Days: pulse ? { mostSearched: pulse.topSearches, searchedButNotFound: pulse.notFound, newBusinesses: pulse.newBusinesses, newListings: pulse.newListings, typicalPrices: pulse.typicalPrices } : "no town given",
      matchingListings: listings.map((item) => ({ title: item.title, intent: item.intent, price: item.priceText, area: item.area, city: item.city, checked: item.status === "approved", link: item.sourceUrl ?? null })),
      matchingBusinesses: businesses.map((item) => ({ name: item.name, category: item.category, area: item.area, city: item.city, reviews: item.reviewsCount, whatReviewsSay: trustForAi(trust.get(item.id)) })),
      // Benita's wider index: every result carries its trust label, which the answer must repeat.
      benitaResults: benita.map((item) => ({ name: item.name, kind: item.kind, category: item.category ?? item.subcategory, price: item.priceText, area: item.area, city: item.city, trust: item.tierLabel, whatReviewsSay: trustForAi(item.businessId ? trust.get(item.businessId) : null), website: item.website, link: item.sourceUrl })),
      news: news.map((item) => ({ headline: item.title, summary: item.summary, source: item.source, date: item.publishedAt?.slice(0, 10) ?? null, link: item.url })),
      townSignals: signals,
      // Counted from TrustHub's own records over 30 days: services asked for (and not found), help requested, and roles employers advertised.
      demand: demand ? { servicesAskedFor: demand.services.slice(0, 8).map(({ service, asks, notFound, helpRequests, helpers }) => ({ service, asks, notFound, helpRequests, helpersAvailable: helpers })), gaps: demand.gaps.slice(0, 5).map((item) => item.service), skillsEmployersWant: demand.skillsWanted, jobAdvertsCounted: demand.totals.jobAdverts, mostAskedQuestions: demand.topQuestions.slice(0, 5) } : null,
      publicFacts: facts.map((fact) => ({ fact: fact.label, value: fact.value ?? fact.valueText, unit: fact.unit, currency: fact.currency, asOf: fact.effectiveFrom, source: fact.sourceKey })),
    };
    return data;
}

export function createDeepQuestionAnswerer(gateway: Pick<AiGateway, "complete">, store: ConnectStore): DeepQuestionAnswerer {
  return async (question, city, key, assistantName = "Wisdom") => {
    const data = await gatherAskData(store, question, city);
    const result = await gateway.complete({
      key: `${key}:deep_question`,
      purpose: "deep_question",
      timeoutMs: 15000,
      system: systemPrompt(assistantName),
      user: `Question: ${question.slice(0, 500)}\n\nTrustHub data (JSON):\n${JSON.stringify(data).slice(0, 9000)}`,
    });
    return result.ok && result.text.trim() ? result.text.trim() : null;
  };
}

// ------------------------------------------------------------------ conversation brain

export interface ChatTurn { role: "user" | "assistant"; content: string }

export interface ConversationInput {
  message: string;
  history: ChatTurn[];
  city: string | null;
  assistantName: string;
  firstName: string | null;
  key: string;
  /** Small talk ("how are you"): a short time budget, because an instant library line is ready if the AI is slow. */
  quick?: boolean;
  /** The time now, for greeting by the right part of the day in Harare. */
  now?: Date;
}

/** A reply, and whether it was a real answer (uses a credit) or conversation (free). */
export interface ConversationOutput { text: string; substantive: boolean }

export type ConversationalAnswerer = (input: ConversationInput) => Promise<ConversationOutput | null>;

/** Questions about real local things (prices, places, businesses, jobs, news): the answer needs TrustHub's data. */
export function needsLocalData(text: string): boolean {
  return /\b(price|prices|cost|costs|how much|rent|rents|rental|fuel|petrol|diesel|zig|rate|exchange|usd|rand|business|shop|shops|start|sell|selling|buy|buying|demand|market|job|jobs|work|hiring|salary|salaries|where|near|nearby|area|suburb|town|harare|bulawayo|gweru|mutare|masvingo|chinhoyi|kwekwe|kadoma|marondera|chitungwiza|victoria falls|hwange|bindura|news|scam|plumber|mechanic|electrician|school|hospital|clinic|pharmacy|hotel|lodge|restaurant|house|houses|room|rooms|car|cars|land|stand)\b/i.test(text);
}

/** "Thursday, 17:41 (evening)" in Harare, so the assistant never says good evening at lunchtime. */
export function harareClock(now: Date = new Date()): { label: string; partOfDay: "morning" | "afternoon" | "evening" | "night"; greeting: string } {
  const hour = Number(now.toLocaleString("en-GB", { hour: "2-digit", hour12: false, timeZone: "Africa/Harare" })) % 24;
  const partOfDay = hour >= 5 && hour < 12 ? "morning" : hour >= 12 && hour < 17 ? "afternoon" : hour >= 17 && hour < 22 ? "evening" : "night";
  const time = now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Harare" });
  const day = now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Harare" });
  const greeting = partOfDay === "morning" ? "Good morning" : partOfDay === "afternoon" ? "Good afternoon" : "Good evening";
  return { label: `${day}, ${time} (${partOfDay})`, partOfDay, greeting };
}

/** What TrustHub Connect does, in one place, so the assistant and the off-topic reply say the same thing. */
export const TRUSTHUB_SCOPE = [
  "finding trusted businesses and services near you (plumbers, mechanics, salons, schools, shops)",
  "reading and writing reviews of businesses",
  "sending a job to local helpers who can do it",
  "buying and selling, jobs and hiring, houses and rooms to rent",
  "checking a phone number for scams",
  "what's happening in your area (prices, rents, demand, news)",
  "advice on starting, running and growing a small business or finding work in Zimbabwe",
];

function conversationPrompt(assistantName: string, firstName: string | null, now: Date = new Date()): string {
  const clock = harareClock(now);
  return [
    `You are ${assistantName}, the assistant inside TrustHub Connect, a WhatsApp service in Zimbabwe that helps people find businesses they can trust. Every name the assistant goes by is the same assistant with the same memory of this chat; you are ${styleFor(assistantName).person}, and your style is ${styleFor(assistantName).tone}.`,
    firstName ? `You are talking with ${firstName}.` : "You do not know the person's name yet; do not invent one.",
    `It is now ${clock.label} in Zimbabwe. If you greet by time of day, say "${clock.greeting}" and never another part of the day.`,
    "Reply only to the person's latest message. The earlier messages are context you have already answered: never answer them again, and never repeat a greeting you already gave.",
    "Be a genuinely smart, warm conversation partner: read the whole conversation, understand what the person means even when it is short, misspelt or slangy, and reply to THAT. Small talk gets small talk back: one or two friendly sentences and, at most, one light question that steers toward how you can help. Never a report.",
    `WHAT TRUSTHUB DOES: ${TRUSTHUB_SCOPE.join("; ")}. Answer anything that belongs to these, including general know-how that serves them (how to write a good review, pricing a service, finding customers, CVs and interviews, dealing with a bad business, staying safe from scams).`,
    "STAY ON TOPIC: if the message has nothing to do with TrustHub's work (for example homework, maths, coding, celebrities, sport results, politics, religion, medical or legal problems, recipes, relationships), do not answer it. Say kindly, in one or two sentences, that it isn't something TrustHub deals with, then name two or three things you can help with instead. Greetings, thanks and small talk are always fine.",
    "REVIEWS matter most: when someone mentions a business they used, a good or bad experience, or wants to rate someone, encourage them to write a review (they can type *review* and the business name, e.g. *review Sunny Bakery*), and help them say clearly what happened, what was good or bad, and whether they would go back. Never write a fake review or one for a business the person did not use.",
    "Facts about real places, businesses, prices, rents, fuel, jobs or news in Zimbabwe come only from the TrustHub data given in the message, quoted with its date or trust label. If the data is not there, say you don't have current figures for that rather than guessing. Never invent a business, phone number, price or link.",
    "When the data shows whatReviewsSay for a business, use it to tell the person what to expect, e.g. 'people like their honesty, but a few say they can be slow, so agree a time first'. Say how many reviews it is based on, put any warning first, and never invent an experience.",
    "To search, tell the person to type what they need and where, e.g. *plumber in Avondale*; to get helpers, *I need a mechanic in Budiriro*. Mention a feature only when it would really help.",
    "Write for WhatsApp: short paragraphs, plain words, no headings or tables, usually under 80 words and never over 150. Use *bold* sparingly. Correct English unless the person writes in Shona or Ndebele, then reply in their language as well as you can.",
    "Be honest: say you are TrustHub's AI assistant if asked; never claim to have done something you have not done (searched, saved, sent, booked).",
    "Begin your reply with exactly one tag, which the person never sees: CHAT: for greetings, small talk, thanks, short replies and off-topic redirects; ANSWER: when you explain, advise, teach, write, plan or work through a problem.",
  ].join(" ");
}

/** Splits the CHAT:/ANSWER: tag from the reply; without a tag, a long reply counts as an answer. */
export function parseTagged(raw: string): ConversationOutput {
  const text = raw.trim();
  const tag = /^\s*(CHAT|ANSWER)\s*:\s*/i.exec(text);
  const body = (tag ? text.slice(tag[0].length) : text).replace(/^\s*(?:CHAT|ANSWER)\s*:\s*/gim, "").trim();
  const substantive = tag ? tag[1].toUpperCase() === "ANSWER" : body.split(/\s+/).length > 45;
  return { text: body, substantive };
}

/**
 * The conversation brain: the recent chat, the person's name and town, and, only when the message is about
 * local prices, places, businesses or jobs, the TrustHub data that bears on it.
 */
export function createConversationalAnswerer(gateway: Pick<AiGateway, "complete">, store: ConnectStore): ConversationalAnswerer {
  return async ({ message, history, city, assistantName, firstName, key, quick, now }) => {
    const recentUser = history.filter((turn) => turn.role === "user").slice(-2).map((turn) => turn.content).join(" ");
    const local = needsLocalData(message) || (message.split(/\s+/).length <= 6 && needsLocalData(recentUser));
    const data = local ? await gatherAskData(store, needsLocalData(message) ? message : `${recentUser} ${message}`, city).catch(() => null) : null;
    const user = data
      ? `${message.slice(0, 800)}\n\n[TrustHub data for ${city ?? "Zimbabwe"}, for facts only; do not read it out unless it answers the message]\n${JSON.stringify(data).slice(0, 6000)}`
      : message.slice(0, 800);
    const result = await gateway.complete({
      key: `${key}:conversation`,
      purpose: "conversation",
      system: conversationPrompt(assistantName, firstName, now ?? new Date()),
      history: history.slice(-12).map((turn) => ({ role: turn.role, content: turn.content.slice(0, 600) })),
      user,
      temperature: 0.6,
      // Small talk has an instant line ready, so it waits briefly; a real answer is worth a little longer.
      timeoutMs: quick ? 6000 : 13000,
      thinkingTokens: quick ? 300 : 700,
    });
    if (!result.ok || !result.text.trim()) return null;
    const parsed = parseTagged(result.text);
    return parsed.text ? parsed : null;
  };
}
