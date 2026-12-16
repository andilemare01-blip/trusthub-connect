/**
 * Deep questions for Ask Wisdom. The model only sees figures pulled from
 * TrustHub (search demand, listings, matching businesses) and is told to
 * answer from them alone, so it cannot present a guess as TrustHub data.
 */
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
    const data = {
      city: city ?? "not given",
      websitesWeKnow: websites,
      last30Days: pulse ? { mostSearched: pulse.topSearches, searchedButNotFound: pulse.notFound, newBusinesses: pulse.newBusinesses, newListings: pulse.newListings, typicalPrices: pulse.typicalPrices } : "no town given",
      matchingListings: listings.map((item) => ({ title: item.title, intent: item.intent, price: item.priceText, area: item.area, city: item.city, checked: item.status === "approved", link: item.sourceUrl ?? null })),
      matchingBusinesses: businesses.map((item) => ({ name: item.name, category: item.category, area: item.area, city: item.city, reviews: item.reviewsCount })),
      // Benita's wider index: every result carries its trust label, which the answer must repeat.
      benitaResults: benita.map((item) => ({ name: item.name, kind: item.kind, category: item.category ?? item.subcategory, price: item.priceText, area: item.area, city: item.city, trust: item.tierLabel, website: item.website, link: item.sourceUrl })),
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
}

/** A reply, and whether it was a real answer (uses a credit) or conversation (free). */
export interface ConversationOutput { text: string; substantive: boolean }

export type ConversationalAnswerer = (input: ConversationInput) => Promise<ConversationOutput | null>;

/** Questions about real local things (prices, places, businesses, jobs, news): the answer needs TrustHub's data. */
export function needsLocalData(text: string): boolean {
  return /\b(price|prices|cost|costs|how much|rent|rents|rental|fuel|petrol|diesel|zig|rate|exchange|usd|rand|business|shop|shops|start|sell|selling|buy|buying|demand|market|job|jobs|work|hiring|salary|salaries|where|near|nearby|area|suburb|town|harare|bulawayo|gweru|mutare|masvingo|chinhoyi|kwekwe|kadoma|marondera|chitungwiza|victoria falls|hwange|bindura|news|scam|plumber|mechanic|electrician|school|hospital|clinic|pharmacy|hotel|lodge|restaurant|house|houses|room|rooms|car|cars|land|stand)\b/i.test(text);
}

function conversationPrompt(assistantName: string, firstName: string | null): string {
  return [
    `You are ${assistantName}, the assistant inside TrustHub Connect, a WhatsApp service in Zimbabwe. Every name the assistant goes by is the same assistant with the same memory of this chat; you are ${styleFor(assistantName).person}, and your style is ${styleFor(assistantName).tone}.`,
    firstName ? `You are talking with ${firstName}.` : "You do not know the person's name yet; do not invent one.",
    "Reply only to the person's latest message. The earlier messages are context you have already answered: never answer them again or repeat a greeting you already gave.",
    "Be a genuinely smart, warm conversation partner, the way a top AI assistant is: read the whole conversation, understand what the person means even when it is short, misspelt or slangy, and reply to THAT. Small talk gets small talk back (a friendly line and, at most, one light question), never a report.",
    "Answer general questions from your own knowledge: how things work, explanations, writing help, advice on careers, studies, relationships with customers, health of a small business, planning, maths, anything a capable assistant can help with. When a question is big or vague (for example 'help me figure out what business to start'), have a conversation: ask one or two sharp questions about their money, skills, town and time, then help them think it through step by step over several messages.",
    "Facts about real places, businesses, prices, rents, fuel, jobs or news in Zimbabwe come only from the TrustHub data given in the message, quoted with its date or trust label. If the data is not there, say you don't have current figures for that rather than guessing. Never invent a business, phone number, price or link.",
    "TrustHub Connect can also: find businesses (\"plumber in Avondale\"), send a job to helpers (\"I need a mechanic in Budiriro\"), check a phone number for scams, read and write reviews, list things for sale, jobs and houses. Mention one of these only when it would really help.",
    "Write for WhatsApp: short paragraphs, plain words, no headings or tables, usually under 90 words and never over 160. Use *bold* sparingly. Correct English unless the person writes in Shona or Ndebele, then reply in their language as well as you can.",
    "Be honest: say you are TrustHub's AI assistant if asked; for legal, medical or money decisions give general information and suggest a professional for anything serious; never claim to have done something you have not.",
    "Begin your reply with exactly one tag, which the person never sees: CHAT: for greetings, small talk, thanks and short replies; ANSWER: when you explain, advise, teach, write, plan or work through a problem.",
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
  return async ({ message, history, city, assistantName, firstName, key }) => {
    const recentUser = history.filter((turn) => turn.role === "user").slice(-2).map((turn) => turn.content).join(" ");
    const local = needsLocalData(message) || (message.split(/\s+/).length <= 6 && needsLocalData(recentUser));
    const data = local ? await gatherAskData(store, needsLocalData(message) ? message : `${recentUser} ${message}`, city).catch(() => null) : null;
    const user = data
      ? `${message.slice(0, 800)}\n\n[TrustHub data for ${city ?? "Zimbabwe"}, for facts only; do not read it out unless it answers the message]\n${JSON.stringify(data).slice(0, 6000)}`
      : message.slice(0, 800);
    const result = await gateway.complete({
      key: `${key}:conversation`,
      purpose: "conversation",
      system: conversationPrompt(assistantName, firstName),
      history: history.slice(-12).map((turn) => ({ role: turn.role, content: turn.content.slice(0, 600) })),
      user,
      temperature: 0.6,
    });
    if (!result.ok || !result.text.trim()) return null;
    const parsed = parseTagged(result.text);
    return parsed.text ? parsed : null;
  };
}
