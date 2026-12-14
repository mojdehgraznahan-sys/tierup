// Flags attempts to move a conversation off TierUp (BACKEND.md › Moderation & privacy).
// Matches are reported to staff. Actual contact details (phone numbers, emails, @handles, $cashtags, links and street
// addresses) are also removed from what others see (redactContactInfo); staff keep the original. Used by chat, help
// requests and review comments and replies. Payment details never go through chat: the structured
// payment-instructions field is the only allowed route (FEATURE_SPEC 2026-12-02 §4).

/** Contact details themselves (not phrases like "text me", which hold no details). */
const PHONE = /(?:\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g;
const EMAIL = /[\w.+-]+@[\w-]+\.[a-z]{2,}/gi;
const HANDLE = /(^|\s)@[a-z0-9_.]{3,}/gi;
/** Cash App "$cashtags" (a letter after the $, so "$20" is left alone). */
const CASHTAG = /(^|\s)\$[a-z][\w-]{2,}/gi;
/** Links: "https://…", "www.…", and bare domains with a common ending ("snapchat.com/add/maya", "maya.dev"). */
const LINK =
  /\b(?:https?:\/\/|www\.)[^\s<>"]+|\b(?:[a-z0-9-]+\.)+(?:com|net|org|io|me|co|us|edu|gov|gg|app|dev|ly|link|tv|info|biz|xyz|site|page)\b(?:\/[^\s<>"]*)?/gi;
/** A street address: a house number, one to three capitalized words, and a street type ("4210 Oak Hill Dr"). */
const STREET_TYPES = ["Street", "St", "Avenue", "Ave", "Road", "Rd", "Boulevard", "Blvd", "Drive", "Dr", "Lane", "Ln", "Court", "Ct", "Way", "Place", "Pl", "Terrace", "Ter", "Circle", "Cir", "Parkway", "Pkwy", "Highway", "Hwy", "Pike"];
const ADDRESS = new RegExp(
  `\\b\\d{1,6}\\s+(?:[NSEW]\\.?\\s+)?(?:[A-Z][\\w'-]*\\s+){1,3}(?:${STREET_TYPES.flatMap((t) => [t, t.toLowerCase()]).join("|")})\\b\\.?`,
  "g",
);

const PATTERNS: [kind: string, re: RegExp][] = [
  ["phone number", PHONE],
  ["email address", EMAIL],
  ["social handle", /(?:^|\s)@[a-z0-9_.]{3,}/i],
  ["link", LINK],
  ["street address", ADDRESS],
  ["social app", /\b(?:snap(?:chat)?|insta(?:gram)?|tiktok|discord|whats ?app|telegram|signal app|kik)\b/i],
  ["request to talk elsewhere", /\b(?:text|call|dm|facetime) me\b|\bmy (?:number|cell|phone|snap|insta|handle)\b/i],
  [
    "payment outside TierUp",
    /\b(?:venmo|cash ?app|zelle|paypal(?: me)?)\b|(?:^|\s)\$[a-z][\w-]{2,}|\bpay (?:me|you) (?:directly|in cash|cash|outside|off(?: the)? app)\b|\bskip the (?:app |tierup |booking )?(?:booking )?fees?\b|\bskip the booking\b|\b(?:tip|pay) me (?:on|through|via)\b/i,
  ],
];

/** The kind a payment-in-chat match is reported as (Trust & Safety: "Payment details shared in chat"). */
export const PAYMENT_KIND = "payment outside TierUp";

/** The kinds of off-platform contact a message seems to contain (empty if none). */
export function detectContactInfo(body: string): string[] {
  return PATTERNS.filter(([, re]) => {
    re.lastIndex = 0; // the shared global patterns keep state between test() calls
    return re.test(body);
  }).map(([kind]) => kind);
}

export const REMOVED = "[removed]";

/** The text with phone numbers, email addresses, @handles, $cashtags, links and street addresses replaced by "[removed]". */
export function redactContactInfo(body: string): { text: string; redacted: boolean } {
  const text = body
    // Emails before links, so "maya@gmail.com" goes as one detail.
    .replace(EMAIL, REMOVED)
    .replace(LINK, REMOVED)
    .replace(ADDRESS, REMOVED)
    .replace(PHONE, REMOVED)
    // Keep the space before a handle: "follow @maya" → "follow [removed]".
    .replace(HANDLE, (_match, lead: string) => `${lead}${REMOVED}`)
    .replace(CASHTAG, (_match, lead: string) => `${lead}${REMOVED}`);
  return { text, redacted: text !== body };
}
