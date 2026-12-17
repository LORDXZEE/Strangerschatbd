/**
 * Input validation and automatic content masking.
 *
 * Pure TypeScript with no platform APIs so the exact same logic runs in the
 * browser (preview before send) and on the server (authoritative enforcement
 * before any write). The server result is what gets stored.
 */

import {
  INTEREST_TAGS,
  LANGUAGES,
  REGIONS,
  LIMITS,
  type InterestTag,
  type Language,
  type Region,
} from "./types";

/* ---------- Structural validation ---------- */

export function sanitizeTags(input: unknown): InterestTag[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<InterestTag>();
  for (const raw of input) {
    if (typeof raw !== "string") continue;
    const tag = raw.trim().toLowerCase() as InterestTag;
    if ((INTEREST_TAGS as readonly string[]).includes(tag)) seen.add(tag);
    if (seen.size >= LIMITS.maxTags) break;
  }
  return [...seen];
}

export function sanitizeRegion(input: unknown): Region {
  return REGIONS.includes(input as Region) ? (input as Region) : "worldwide";
}

export function sanitizeLanguage(input: unknown): Language {
  return LANGUAGES.includes(input as Language) ? (input as Language) : "any";
}

/** Clamps length and removes control characters that carry no meaning in chat. */
export function clampText(input: unknown, maxLength: number): string {
  if (typeof input !== "string") return "";
  // Zero-width and bidi control characters are a common obfuscation trick
  // ("0​177…"), so they are removed before anything else can be matched.
  const stripped = input.replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, "");
  const noControl = stripped
    .split("")
    .filter((ch) => ch === "\n" || ch === "\t" || (ch >= " " && ch !== "\u007F"))
    .join("");
  const collapsed = noControl.replace(/\n{3,}/g, "\n\n").trim();
  return collapsed.slice(0, maxLength);
}

export function excerptForReply(text: string, max = 72): string {
  const single = text.replace(/\s+/g, " ").trim();
  return single.length <= max ? single : `${single.slice(0, max - 1).trimEnd()}…`;
}

/* ---------- Masking engine ---------- */

/**
 * Digit scripts that map one character to one ASCII digit. Mapping is
 * index-preserving, so spans found on the normalized string can be cut from
 * the original string directly. This catches Bangla numerals (০১২…), Eastern
 * Arabic numerals, and fullwidth digits.
 */
const DIGIT_MAP: Record<string, string> = {
  "০": "0", "১": "1", "২": "2", "৩": "3", "৪": "4",
  "৫": "5", "৬": "6", "৭": "7", "৮": "8", "৯": "9",
  "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4",
  "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
  "０": "0", "１": "1", "２": "2", "３": "3", "４": "4",
  "５": "5", "６": "6", "７": "7", "８": "8", "９": "9",
};

const MASK_TOKENS = {
  email: "[email hidden]",
  link: "[link hidden]",
  handle: "[handle hidden]",
  phone: "[number hidden]",
} as const;

const EMAIL_RE = /\b[a-z0-9._%+-]{1,64}@[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})+\b/gi;

const URL_RE =
  /\b(?:https?:\/\/|www\.)[^\s<>"')\]}]+|\b[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|me|co|info|xyz|link|site|online|app|dev|tech|store|live|fun|gg|tv|cc|club|shop|in|bd|pk|ca|de|uk|us)(?:\/[^\s<>"')\]}]*)?\b/gi;

/**
 * Platform keywords deliberately kept to unambiguous names. "line" and other
 * common words are excluded to avoid masking ordinary sentences.
 */
const PLATFORM_HANDLE_RE =
  /\b(?:telegram|whatsapp|imo|messenger|instagram|insta|snapchat|snap|discord|tiktok|facebook|wechat)\b[\s:#-]{0,3}(?:id[:\s-]{0,2})?[a-z0-9_.#-]{2,40}/gi;

const MENTION_RE = /(^|[\s(])@[a-z0-9_.]{3,30}\b/gi;

/**
 * Phone detector: after digit-script normalization, any run of 8 to 15 digits
 * joined by nothing, spaces, dots, dashes, slashes, or brackets. Handles
 * "01712 345 678", "+880.1712.345.678", "০১৭১২৩৪৫৬৭৮" and mixed-script runs.
 */
const PHONE_CANDIDATE_RE = /\+?[\d\s\-./()\[\]]{7,24}/g;

function normalizeDigits(text: string): string {
  let out = "";
  for (const ch of text) out += DIGIT_MAP[ch] ?? ch;
  return out;
}

interface Span {
  start: number;
  end: number;
  mask: string;
}

function spansFrom(
  text: string,
  regexes: RegExp[],
  mask: (match: string) => string | null,
): Span[] {
  const spans: Span[] = [];
  for (const regex of regexes) {
    regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      const value = mask(match[0]);
      if (value) {
        const offset = match[1] !== undefined ? match[1].length : 0;
        spans.push({
          start: match.index + offset,
          end: match.index + match[0].length,
          mask: value,
        });
      }
      // Zero-length matches must be advanced explicitly.
      if (match[0].length === 0) regex.lastIndex++;
    }
  }
  return spans;
}

function applySpans(original: string, spans: Span[]): string {
  if (spans.length === 0) return original;
  spans.sort((a, b) => a.start - b.start);
  let out = "";
  let cursor = 0;
  for (const span of spans) {
    if (span.start < cursor) continue; // overlap: earlier span wins
    out += original.slice(cursor, span.start) + span.mask;
    cursor = span.end;
  }
  return out + original.slice(cursor);
}

/**
 * Masks external links, e-mail addresses, phone numbers across digit scripts
 * (including Bangla numerals and separator tricks), and overt contact
 * handles. Runs in passes ordered so mask tokens can never be re-matched by
 * a later pass. This deliberately errs toward masking: an over-masked word is
 * a small inconvenience while a leaked phone number is a safety failure.
 */
export function maskText(input: string): string {
  if (!input) return input;
  let text = input;

  // Pass 1 — e-mail addresses (before links so "user@host.com" is not cut in half).
  text = applySpans(
    text,
    spansFrom(text, [EMAIL_RE], () => MASK_TOKENS.email),
  );

  // Pass 2 — links: explicit protocols, www forms, and bare domain.tld tokens.
  text = applySpans(text, spansFrom(text, [URL_RE], () => MASK_TOKENS.link));

  // Pass 3 — platform handles such as "telegram: some_user" and "@handle".
  text = applySpans(
    text,
    spansFrom(text, [PLATFORM_HANDLE_RE, MENTION_RE], () => MASK_TOKENS.handle),
  );

  // Pass 4 — phone numbers across digit scripts. The normalization below is
  // index-preserving, so spans found on the normalized copy map exactly onto
  // the original text.
  const normalized = normalizeDigits(text);
  const phoneSpans = spansFrom(normalized, [PHONE_CANDIDATE_RE], (candidate) => {
    const digits = candidate.replace(/\D/g, "");
    const cleaned = candidate.replace(/[\s\-./()\[\]]/g, "");
    if (digits.length < 8 || digits.length > 15) return null;
    if (cleaned.startsWith("+") && digits.length < 9) return null;
    return MASK_TOKENS.phone;
  });
  text = applySpans(text, phoneSpans);

  return text;
}

/** Full pipeline for chat message bodies. */
export function sanitizeMessage(input: unknown): string {
  const clamped = clampText(input, LIMITS.messageLength);
  return maskText(clamped);
}
