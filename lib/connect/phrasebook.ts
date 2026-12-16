/**
 * Understanding everyday WhatsApp messages with the Wisdom Conversation Library:
 * about 1,000 real ways people say things, in 68 moments. A message is compared with
 * every example and takes the moment of the closest one, when it is close enough.
 * The library is used to recognise what people mean; what the bot says back is chosen
 * separately, so a reply never promises something TrustHub does not do.
 */
import type { WisdomLibrary } from "../conversation-coordinator/wisdom-library.ts";

/** WhatsApp shorthand and common slips, so "can l ask", "wat u do" and "hw r u" read as meant. */
const SHORTHAND: [RegExp, string][] = [
  [/\bl\b(?=\s+(?:ask|want|need|have|am|will|can|know|think|get|got|use|see|just|was|do|did|dont|don't|wanna|would|should|could|go|come|said|say|like|love|tried|try)\b)/g, "i"],
  [/^l\s/, "i "], [/\bim\b/g, "i'm"], [/\bu\b/g, "you"], [/\bur\b/g, "your"], [/\br\b/g, "are"], [/\by\b/g, "why"],
  [/\b(?:pls|plz|plis|pliz|plse)\b/g, "please"], [/\b(?:wat|wht|wot|whta)\b/g, "what"], [/\bhw\b/g, "how"], [/\bcn\b/g, "can"],
  [/\b(?:thnx|thanx|thx|tnx|tnks)\b/g, "thanks"], [/\b(?:wanna)\b/g, "want to"], [/\b(?:gonna)\b/g, "going to"], [/\b(?:dnt|dont)\b/g, "don't"],
  [/\b(?:knw|kno)\b/g, "know"], [/\b(?:abt|abut)\b/g, "about"], [/\b(?:hv)\b/g, "have"], [/\b(?:qn|qstn|questn)\b/g, "question"],
  [/\b(?:2day|tdy)\b/g, "today"], [/\b(?:2moro|tmrw|tmr)\b/g, "tomorrow"], [/\b(?:ppl)\b/g, "people"], [/\b(?:bt)\b/g, "but"],
];

/** Lower case, shorthand spelled out, punctuation dropped, spaces single. */
export function normalizeChat(text: string): string {
  let value = text.toLocaleLowerCase().normalize("NFKC").replace(/[’`]/g, "'").replace(/[^\p{L}\p{N}' ]+/gu, " ").replace(/\s+/g, " ").trim();
  for (const [pattern, replacement] of SHORTHAND) value = value.replace(pattern, replacement);
  return value.replace(/\s+/g, " ").trim();
}

/**
 * "Can I ask?", "I have a question", "quick question": someone about to ask something.
 * Returns the question when it came in the same message ("can I ask, how much is rent in Avondale?"),
 * an empty string when the question is still to come, or null when this is not an opener.
 */
export function askOpener(text: string): string | null {
  const plain = normalizeChat(text);
  const opener = /^(?:(?:hi|hello|hey|hie|sorry|excuse me|please)\s+)?(?:(?:can|may|could|let) (?:i|me) (?:just )?ask(?: you)?(?: (?:something|a question|a quick question|one thing|anything))?|i (?:have|got|had) (?:a |one |another |some )?(?:quick |small |little )?questions?|i (?:want|would like|need) to ask(?: you)?(?: (?:something|a question))?|(?:quick |small |one )?question(?: please)?|ask(?:ing)? (?:a|one) (?:quick )?question)\b/.exec(plain);
  if (!opener) return null;
  const rest = plain.slice(opener[0].length).replace(/^(?:please|ok|okay|so|and|about|if|whether)\s+/, "").trim();
  return rest.split(" ").filter(Boolean).length >= 3 ? text.trim().replace(/^[^,?:\-]*?\b(?:ask(?: you)?(?: something| a question)?|questions?)\b[\s,?:\-]*/i, "").trim() || rest : "";
}

const STOP = new Set(["a", "an", "the", "to", "of", "and", "or", "is", "are", "am", "be", "do", "does", "it", "this", "that", "for", "in", "on", "at", "me", "my", "you", "your", "i", "i'm", "we", "so", "just", "please"]);
const tokens = (text: string) => normalizeChat(text).split(" ").filter(Boolean);
const content = (words: string[]) => words.filter((word) => !STOP.has(word));
const bigrams = (words: string[]) => words.slice(1).map((word, index) => `${words.at(index)} ${word}`);

function dice(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const counts = new Map<string, number>();
  for (const item of b) counts.set(item, (counts.get(item) ?? 0) + 1);
  let shared = 0;
  for (const item of a) {
    const left = counts.get(item) ?? 0;
    if (left > 0) { shared += 1; counts.set(item, left - 1); }
  }
  return (2 * shared) / (a.length + b.length);
}

/** How alike two messages are, 0 to 1: shared words (meaningful words count most) and shared word pairs. */
export function similarity(left: string, right: string): number {
  const a = tokens(left), b = tokens(right);
  if (normalizeChat(left) === normalizeChat(right)) return 1;
  const words = dice(a, b), meaningful = dice(content(a), content(b)), pairs = dice(bigrams(a), bigrams(b));
  return 0.25 * words + 0.45 * meaningful + 0.3 * pairs;
}

export interface PhraseMatch { category: string; score: number; example: string; entryId: string }

interface Indexed { category: string; entryId: string; user: string }

export class Phrasebook {
  private readonly examples: Indexed[];
  constructor(examples: Indexed[]) { this.examples = examples.filter((item) => item.user.trim() && item.category); }

  static fromLibrary(library: WisdomLibrary, categories: readonly string[]): Phrasebook {
    return new Phrasebook(categories.flatMap((category) => library.byCategory(category).map((entry) => ({ category, entryId: entry.id, user: entry.user }))));
  }

  /** The moment of the closest example, when it is at least `threshold` alike and clearly ahead of any other moment. */
  match(text: string, threshold = 0.6): PhraseMatch | null {
    const words = tokens(text);
    if (!words.length || words.length > 14) return null;
    let best: PhraseMatch | null = null;
    let runnerUp = 0;
    for (const example of this.examples) {
      const score = similarity(text, example.user);
      if (!best || score > best.score) {
        if (best && best.category !== example.category) runnerUp = Math.max(runnerUp, best.score);
        best = { category: example.category, score, example: example.user, entryId: example.entryId };
      } else if (example.category !== best.category) runnerUp = Math.max(runnerUp, score);
    }
    if (!best || best.score < threshold) return null;
    // Two moments almost equally close means the message is ambiguous: better to ask than to guess.
    if (best.score < 0.95 && best.score - runnerUp < 0.08) return null;
    return best;
  }
}
