/**
 * Telling a question that wants thinking ("what do I need to start a gas business?") from a search for
 * someone to call ("gas refill in Mabvuku"). Every reader of a message (the search parser, the coordinator,
 * the AI understanding step) asks this one place, so they never disagree. No imports: anything can use it.
 */

/** WhatsApp slips that change meaning for the readers: a lone "l" typed for "I", and common shorthand. */
export function readable(text: string): string {
  return text
    .replace(/(^|[\s,.!?])l(?=\s+(?:need|want|have|am|will|can|could|should|would|must|start|open|run|get|got|do|did|know|think|was|wanna|plan|intend|hope|wish|ask|register|sell|buy)\b)/gi, "$1I")
    .replace(/\b(?:hw)\b/gi, "how").replace(/\b(?:wat|wht)\b/gi, "what").replace(/\bu\b/gi, "you").replace(/\br\b/gi, "are").replace(/\b(?:pls|plz)\b/gi, "please");
}

/** Things a person starts, runs or registers, as opposed to a service they want done. */
const VENTURE = "(?:business|businesses|company|shop|store|tuck ?shop|spaza|farm|farming|restaurant|takeaway|salon|barbershop|hustle|side hustle|venture|enterprise|project|startup|start-up|franchise|brand|agency|school|clinic|pharmacy|bakery|butchery|garage|car wash|boutique|kiosk|stall|trade|import business|export business)";

const HOW_TO = new RegExp([
  // "what do I need to start…", "what does someone need for a licence"
  "\\bwhat (?:[\\w']+ ){0,3}(?:do|would|does|will) (?:i|we|you|one|someone|a person) need (?:to|for|in order to)\\b",
  "\\bwhat (?:are|is) the (?:requirements?|steps?|process|procedure|documents?|papers?|start-?up costs?|capital (?:needed|required))\\b",
  // "how do I start / register / get a licence…", "how to open a shop"
  "\\bhow (?:do|can|would|should|could|will) (?:i|we|you|one|someone) (?:start|open|run|register|get|apply|set ?up|grow|price|import|export|become|qualify|begin|launch|make|find customers|market|advertise|fund|finance|raise|save|budget|license|licence)\\b",
  "\\bhow to (?:start|open|run|register|get|apply|set ?up|grow|price|import|export|become|qualify|begin|launch|make money|find customers|market|advertise|fund|finance|raise|save|budget)\\b",
  "\\b(?:steps?|process|procedure|requirements?|documents?|papers?) (?:to|for|of|needed|required)\\b",
  // Business paperwork only: "a drivers licence" is a driving-school search, not advice.
  "\\b(?:business|trading|liquor|shop|vendor|vending|hawker|hawking|operating|import|export|food|health|fishing|mining|transport|council) (?:licen[cs]es?|permits?)\\b|\\b(?:licen[cs]es?|permits?) (?:for|to (?:sell|trade|operate|run|open|import|export)) (?:a|an|my|our)\\b|\\b(?:register(?:ing)? (?:a|an|my|our) (?:business|company|shop|name|trust|ngo)|zimra|tax clearance|cr14|cr6|company registration|business registration|vendor number)\\b",
  "\\b(?:start-?up|starting|initial) (?:capital|money|costs?|budget|funds?)\\b|\\bcapital (?:needed|required|to start)\\b|\\bbusiness plan\\b",
  // "start a gas business", "open my own salon", "starting a small poultry farm"
  `\\b(?:start|starting|started|launch|launching|set ?up|setting up|begin|beginning) (?:a |an |my |our |the |my own |our own |own )?(?:[\\w'-]+ ){0,3}${VENTURE}\\b`,
  // "open a salon", "run my own shop": open/run/own need "a/my/our", so "running shoes shop" stays a search.
  `\\b(?:open|opening|run|running|own|owning) (?:a |an |my |our |my own |our own )(?:[\\w'-]+ ){0,3}${VENTURE}\\b`,
  "\\b(?:best|good|profitable|cheap|small|easy) (?:business|businesses|ideas?|hustles?|ventures?|projects?)\\b",
  "\\bis it (?:a )?(?:worth|wise|good|safe|smart|bad|legal|possible|profitable|allowed)\\b",
].join("|"), "i");

/** Advice and market questions, even when they name a kind of business: they want thinking, not a phone number. */
export function isAdviceQuestion(text: string): boolean {
  const message = readable(text);
  return HOW_TO.test(message) || /\b(freelanc\w*|fiverr|upwork|remote work|work from home|online (?:jobs?|work|income)|earn(?:ing)? (?:money )?online|(?:get|find|finding|getting) clients|advice|advise|good idea|should i|shall i|in demand|demand for|opportunit\w*|business idea|profitable|make money|side hustle|how much (?:does|do|is|are|would|should|will|can)|cost of living|worth it|market for|trends?)\b/i.test(message);
}

/** A question that deserves a thought-through answer rather than a directory search. */
export function isOpenQuestion(text: string): boolean {
  const message = readable(text).trim();
  if (message.length < 12 || message.length > 500) return false;
  // How-to and starting-a-business questions are open even when they begin "I need…".
  if (HOW_TO.test(message)) return true;
  if (/^(?:find|search|looking for|i need|i'?m looking|where can i (?:buy|find|get)|where is|show me|list)\b/i.test(message)) return false;
  if (isAdviceQuestion(message)) return true;
  return /\b(how does|recommend|suggest|is it (?:a )?(?:worth|wise|good|safe|smart|bad)|how (?:do|can|should|would) i|how to|what (?:business|businesses|kind of business|is the best way|can i sell|sells)|ideas? for|tips?|compare|difference between|explain|why (?:is|are|do|does)|what do you think|your opinion)\b/i.test(message);
}

/** A "category" that is really a task or a question ("to start a gas business"), never a kind of business. */
export function isTaskPhrase(category: string): boolean {
  return /^(?:to|how|what|why|when|if|whether)\b/i.test(category.trim()) || HOW_TO.test(category);
}

/** "Zimbabwe" or "Zim" named as a place means the whole country, not a town. */
export function isCountryName(place: string | null | undefined): boolean {
  return /^(?:zimbabwe|zim|zw|zimba|the country|countrywide|nationwide|all over zimbabwe)$/i.test((place ?? "").trim());
}
