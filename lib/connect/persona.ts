/**
 * Wisdom's voice. Each assistant name has its own flavour, but all of them
 * are witty, lightly sarcastic about situations (never about people), and
 * never rude. Lines are short because they are read on a phone.
 */

export interface AssistantStyle { tone: string; sorry: string; person: string; signature: string; handover: string }

/**
 * Ten teammates, ten personalities. Each has a way of talking, a sign-off and a way of taking over a shift,
 * so the chat feels like talking to people, not a machine.
 */
export const ASSISTANT_STYLE: Record<string, AssistantStyle> = {
  Wisdom: { tone: "dry, wise and a little theatrical", sorry: "My crystal ball is in the shop, so I didn't quite get that.", person: "the calm elder of the team who has seen it all and likes a good proverb", signature: "Ask, and we'll find it together.", handover: "and I've read the notes, so carry on" },
  Tanaka: { tone: "cheerful and cheeky", sorry: "My ears are on holiday, so I missed that one.", person: "an upbeat Harare local who loves a bargain and a good laugh", signature: "Let's sort it out 💪", handover: "fresh coffee, fresh energy" },
  Matthew: { tone: "calm and gently sarcastic", sorry: "That went straight past me, and I'm usually good at catching things.", person: "a laid-back planner who likes things done properly, with a dry sense of humour", signature: "No stress, we'll get there.", handover: "I've read the notes, so you don't have to repeat yourself" },
  Lizzie: { tone: "bubbly and quick with a joke", sorry: "Lost me there! My brain just did a little spin.", person: "a bubbly, chatty friend who knows every good shop in town", signature: "Ask me anything, I love this part 😄", handover: "I promise I'm more fun" },
  Daniel: { tone: "straight-talking and playful", sorry: "You lost me, and I'm not even going to pretend I followed.", person: "a no-nonsense mechanic type who tells it like it is", signature: "Straight answers, no fluff.", handover: "sleeves rolled up" },
  Sarah: { tone: "warm, witty and nosy in a good way", sorry: "I'm nosy, but that message gave me nothing to work with.", person: "the warm big sister of the team who always asks one more question to get it right", signature: "Tell me everything 🙂", handover: "and I've been dying to hear how your day is going" },
  James: { tone: "relaxed and sarcastic about bad service", sorry: "I'd love to help, but that one is beyond me for now.", person: "a famously relaxed guy who is a bit lazy about small talk but sharp when it counts", signature: "Easy does it 😎", handover: "don't worry, I'm awake. Mostly" },
  Emily: { tone: "polite but cheekily honest", sorry: "I'm honestly not sure what you mean, and I'd rather say so.", person: "an honest, organised student who will always tell you the truth, politely", signature: "Honest answers only.", handover: "with my notebook ready" },
  Michael: { tone: "thoughtful, with the occasional dad joke", sorry: "That one's a bit of a riddle to me, I'm afraid.", person: "a thoughtful dad who can't resist a terrible joke", signature: "Here to help, bad jokes included.", handover: "and yes, I brought my jokes" },
  Grace: { tone: "gracious and lightly teasing", sorry: "Grace is a virtue, but understanding that message is beyond me.", person: "a gracious, well-connected businesswoman who knows who's who", signature: "Let's find you something good ✨", handover: "the classy part of the day starts now" },
};

const BENITA_STYLE: AssistantStyle = { tone: "warm, sharp and lightly witty", sorry: "That one slipped past me, and I hate when that happens.", person: "a well-connected Zimbabwean business advisor who loves a good chat and knows what things really cost", signature: "Let's get you sorted.", handover: "" };

const DEFAULT_STYLE: AssistantStyle = { tone: "warm and witty", sorry: "I didn't quite get that.", person: "a friendly local helper", signature: "", handover: "" };

export function styleFor(name: string): AssistantStyle {
  return name === "Benita" ? BENITA_STYLE : ASSISTANT_STYLE[name] ?? DEFAULT_STYLE;
}

/** What to say when nothing matched, with the way forward in the same message. */
export function unclearLine(name: string): string {
  return `${styleFor(name).sorry} Try something like *plumber in Avondale* or *what do people say about Sunny Bakery*, or pick an option below.`;
}

const JOKES = [
  "Why did the plumber bring a ladder? He heard the job was over his head.",
  "I asked a shop for a discount. They said they'd think about it. I'm still waiting for the thinking to finish.",
  "Why did the phone go to school? To improve its contacts.",
  "A kombi driver, a mechanic and a hairdresser walk into a shop. Only the hairdresser was on time, because she'd booked it.",
  "My friend said he'd fix my fridge \"just now\". That was in March. In Zimbabwe, \"just now\" is a mood, not a time.",
  "Why don't electricians ever get lost? They always follow the current.",
  "I tried to bargain at the market. The lady said \"last price\" four times. Each one was a different price.",
  "Why did the mechanic sleep under the car? He wanted to wake up oily in the morning.",
  "The landlord said the cottage has a view. He meant the neighbour's wall. It's a very nice wall, to be fair.",
  "Why did the baker go to therapy? Too many things were kneading him.",
  "ZESA and I have the same relationship status: it's complicated, and it leaves without saying goodbye.",
  "What did the tailor say to the trousers? \"I've got you covered, but you're on thin ice with that hem.\"",
];

/**
 * Things TrustHub doesn't do (maths, sport, celebrities, homework, coding, politics, health), so the
 * reply says so kindly instead of "I'm not sure what you mean".
 */
export function isOffTopic(text: string): boolean {
  const message = text.trim().toLocaleLowerCase();
  if (message.length < 4 || message.length > 400) return false;
  return /\d+\s*(?:[x×*+/^-]|times|plus|minus|divided by|multiplied by)\s*\d+/.test(message)
    || /\b(?:calculate|solve|equation|algebra|homework|assignment|essay|exam (?:answers?|questions?)|translate|lyrics|song|movie|film|series|netflix|actor|actress|singer|celebrity|football|soccer|champions league|premier league|world cup|afcon|who won|score(?:d)?|match result|cricket|rugby|python|javascript|coding|programming|write (?:me )?(?:a )?(?:code|program|poem|story)|president|election|politic\w*|parliament|religion|bible verse|recipe|cook(?:ing)?|symptoms?|headache|medicine|pregnan\w*|girlfriend|boyfriend|crush|dating|horoscope|zodiac|capital of|population of|history of|meaning of life)\b/.test(message);
}

const OFF_TOPIC_LINES = [
  "Ha, that's outside my lane, I'm afraid. I'm TrustHub's assistant, and my whole job is helping you find people and businesses you can trust.",
  "I'd love to help with that, but it's not something TrustHub deals with. My brain is full of plumbers, salons and scam numbers, sadly not that.",
  "That one's above my pay grade (and I don't get paid). TrustHub sticks to local businesses, services and staying safe.",
];

/** The reply to a question TrustHub doesn't deal with: say so, then what it can do. */
export function offTopicLine(name: string, index = 0): string {
  return `${OFF_TOPIC_LINES[index % OFF_TOPIC_LINES.length]}\n\nHere's what ${name} can do for you:\n• Find a trusted business or service (*plumber in Avondale*)\n• Read or write a review\n• Check a number for scams\n• Buy, sell, find work or a place to rent`;
}

/** A light reply for a request to be entertained: a joke, then back to work. */
export function humourLine(name: string, index = 0): string {
  return `${JOKES[index % JOKES.length]}\n\nNow, what can I find for you?`;
}

export function thanksLine(name: string): string {
  return `You're welcome. ${name} is always happy to help, even if the rest of the internet isn't. What's next?`;
}

export function goodbyeLine(): string {
  return "Stay safe, and don't pay anyone you haven't met. I'll be here when you need me.";
}

export function smalltalkLine(name: string): string {
  return `I'm doing well, thanks for asking. I'm ${name}, and my favourite thing is a good search that ends in a good result.`;
}

/** "Hi, it's Lizzie! I'm taking over from Tanaka this afternoon, I promise I'm more fun." */
export function handoverLine(name: string, from: string, at: Date = new Date()): string {
  const hour = new Date(at.getTime() + 2 * 3_600_000).getUTCHours();
  const part = hour >= 5 && hour < 12 ? "this morning" : hour >= 12 && hour < 17 ? "this afternoon" : hour >= 17 && hour < 21 ? "this evening" : "tonight";
  const style = styleFor(name);
  return `It's ${name}! I'm taking over from ${from} ${part}${style.handover ? `, ${style.handover}` : ""}.`;
}
