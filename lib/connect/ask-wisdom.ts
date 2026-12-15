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
      demand: demand ? { servicesAskedFor: demand.services.slice(0, 8).map(({ service, asks, notFound, helpRequests, helpers }) => ({ service, asks, notFound, helpRequests, helpersAvailable: helpers })), gaps: demand.gaps.slice(0, 5).map((item) => item.service), skillsEmployersWant: demand.skillsWanted, jobAdvertsCounted: demand.totals.jobAdverts } : null,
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
