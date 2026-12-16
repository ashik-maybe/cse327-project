import { anonymizeCleanupWithRemote, classifyRemoteError, hasRemoteConfig } from "./openai.provider";
import { env } from "../../env";

export type AnonymizeResult = {
  anonymizedText: string;
  redactionCount: number;
  provider: "regex" | "regex+remote";
};

// Regex redaction is best-effort: it trades false negatives (unlabeled
// mentions in running prose) against false positives (destroying meaning).
// Patterns are ordered so structured identifiers are removed before the
// looser name patterns, and URLs/emails before names (a URL containing
// "name=" must not be mangled by the name pattern).
const REDACTION_PATTERNS: RegExp[] = [
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, // emails
  /\b(?:https?:\/\/|www\.)\S+/gi, // URLs
  /\+[\d][\d\s\-()]{7,17}\d/g, // international phone numbers
  /(?:\+?880[-\s]?1[3-9]\d{2}[-\s]?\d{6}|\b01[3-9]\d{2}[-\s]?\d{6}\b)/g, // BD mobile numbers
  /\b\d{4}\s\d{4}\s\d{6}\b/g, // spaced NID
  /[\u09E6-\u09EF]{4}\s[\u09E6-\u09EF]{4}\s[\u09E6-\u09EF]{6}/g, // spaced Bengali NID
  /\b\d{4}[\s\-]\d{4}[\s\-]\d{4}\b/g, // spaced card-like numbers
  /\b\d{10}\b|\b\d{13}\b|\b\d{17}\b/g, // NID-like digit runs
  /[\u09E6-\u09EF]{6,}/g, // Bengali digit runs (phone/NID)
  /(?:passport|পাসপোর্ট|nid|এনআইডি)\s*(?:no\.?|number)?\s*[:：]?\s*[A-Za-z0-9][A-Za-z0-9\-]{4,19}/gi, // labeled passport/NID numbers
  /\b(?:d\.?o\.?b\.?|date\s+of\s+birth)\s*[:：]?\s*\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4}\b/gi, // labeled dates of birth
  /জন্ম\s*(?:তারিখ|সাল)?\s*[:：]?\s*[\u09E6-\u09EF\d]{1,4}[\/\-.][\u09E6-\u09EF\d]{1,2}[\/\-.][\u09E6-\u09EF\d]{2,4}/g, // Bangla DOB
  /\b\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4}\b/g, // numeric dates
  /\b(?:age|বয়স|বয়স)\s*[:：]?\s*\d{1,3}\b/gi, // labeled ages
  // Camp-structure locations. Requiring a code-like token (digit, or a
  // letter+digit mix) keeps phrases like "camp is" / "block of" intact.
  /\bcamp\s*(?:no\.?|number)?\s*[:#-]?\s*(?:\d+[A-Za-z]?|[A-Za-z]\d+|[A-Za-z]\b)/gi,
  /\b(?:block|sector)\s*(?:no\.?|number)?\s*[:#-]?\s*(?:\d+[A-Za-z]?|[A-Za-z]\d+|[A-Za-z]\b)/gi,
  /\bhouse\s*(?:no\.?|number)?\s*[:#-]?\s*\d+/gi,
  /\broom\s*(?:no\.?|number)?\s*[:#-]?\s*\d+/gi,
  /(?:ক্যাম্প|ব্লক|সেক্টর)\s*(?:নং|নম্বর)?\s*[:#-]?\s*(?:[\u09E6-\u09EF]+|\d+[A-Za-z]?|[A-Za-z]\d*|[\u0980-\u09FF]{1,2}(?![\u0980-\u09FF]))/g,
  // Labeled names. The English alternatives require a word boundary and an
  // immediate ":" or "is", so "username: ..." and "the name of the camp"
  // do not match. The Bangla alternatives require a separator or colon
  // after নাম, so inflected words like "নামের" do not match.
  /(?:\bmy\s+name\s+is\b|\bname\s*[:：]|\bname\s+is\b|আমার\s*নাম(?=[\s:：,.;]|$)|নাম\s*[:：]|নাম\s+(?=[\u0980-\u09FFA-Za-z]))\s*[:：]?\s*(?:[A-Za-z][A-Za-z'’\-]+(?:\s+[A-Za-z][A-Za-z'’\-]+){0,2}|[\u0980-\u09FF]{2,}(?:\s+[\u0980-\u09FF]{2,}){0,2})/gi,
  // Introduced names without a label: capitalized English ("I am Karim")
  // and Bangla আমি + name token(s) immediately before segment punctuation
  // ("আমি করিম, ..." but not "আমি ভালো আছি").
  /\b(?:I\s+am|I'm|i\s+am|i'm)\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2}/g,
  /আমি\s+[\u0980-\u09FF]{2,}(?=\s*[,.;।]|$)/g,
];

export function redactWithRegex(text: string): { text: string; count: number } {
  let count = 0;
  let out = text;
  for (const pattern of REDACTION_PATTERNS) {
    out = out.replace(pattern, () => {
      count += 1;
      return "[REDACTED]";
    });
  }
  return { text: out, count };
}

export async function anonymizeText(text: string, useRemote = false): Promise<AnonymizeResult> {
  const { text: regexText, count } = redactWithRegex(text);
  if (useRemote && env.aiProvider === "remote") {
    // Explicit remote mode must never silently degrade to regex-only.
    if (!hasRemoteConfig()) throw new Error("AI_NOT_CONFIGURED");
    try {
      const cleaned = await anonymizeCleanupWithRemote(regexText);
      if (cleaned) return { anonymizedText: cleaned, redactionCount: count, provider: "regex+remote" };
    } catch (error) {
      throw classifyRemoteError(error);
    }
  } else if (useRemote && hasRemoteConfig()) {
    // Auto mode keeps the best-effort behaviour: fall back to regex on any
    // remote failure.
    try {
      const cleaned = await anonymizeCleanupWithRemote(regexText);
      if (cleaned) return { anonymizedText: cleaned, redactionCount: count, provider: "regex+remote" };
    } catch {
      // fall through to regex-only result
    }
  }
  return { anonymizedText: regexText, redactionCount: count, provider: "regex" };
}
