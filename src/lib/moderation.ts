// Flags attempts to move a conversation off TierUp (BACKEND.md › Moderation & privacy).
// Matches are reported to staff. Actual contact details (phone numbers, emails, @handles, $cashtags) are also
// removed from what the other person sees (redactContactInfo); staff keep the original. Payment details never go
// through chat: the structured payment-instructions field is the only allowed route (FEATURE_SPEC 2026-12-02 §4).

const PATTERNS: [kind: string, re: RegExp][] = [
  ["phone number", /(?:\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/],
  ["email address", /[\w.+-]+@[\w-]+\.[a-z]{2,}/i],
  ["social handle", /(?:^|\s)@[a-z0-9_.]{3,}/i],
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
  return PATTERNS.filter(([, re]) => re.test(body)).map(([kind]) => kind);
}

export const REMOVED = "[removed]";

/** Contact details themselves (not phrases like "text me", which hold no details): removed before delivery. */
const PHONE = /(?:\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g;
const EMAIL = /[\w.+-]+@[\w-]+\.[a-z]{2,}/gi;
const HANDLE = /(^|\s)@[a-z0-9_.]{3,}/gi;
/** Cash App "$cashtags" (a letter after the $, so "$20" is left alone). */
const CASHTAG = /(^|\s)\$[a-z][\w-]{2,}/gi;

/** The text with phone numbers, email addresses and @handles replaced by "[removed]". */
export function redactContactInfo(body: string): { text: string; redacted: boolean } {
  const text = body
    .replace(PHONE, REMOVED)
    .replace(EMAIL, REMOVED)
    // Keep the space before a handle: "follow @maya" → "follow [removed]".
    .replace(HANDLE, (_match, lead: string) => `${lead}${REMOVED}`)
    .replace(CASHTAG, (_match, lead: string) => `${lead}${REMOVED}`);
  return { text, redacted: text !== body };
}
