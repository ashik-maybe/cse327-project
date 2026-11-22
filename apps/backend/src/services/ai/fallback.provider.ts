export type TriageResult = {
  category: "shelter" | "protection" | "food" | "wash" | "health" | "other";
  urgency: "low" | "medium" | "high" | "critical";
  nextContact: string;
};

export const NEXT_CONTACT_BY_CATEGORY: Record<TriageResult["category"], string> = {
  shelter: "Shelter Focal Point",
  health: "Health Post",
  food: "Food Distribution Point",
  wash: "WASH Point",
  protection: "Protection Desk",
  other: "Camp CFM Desk",
};

const CATEGORY_KEYWORDS: Array<
  [TriageResult["category"], Array<[keyword: string, weight: number]>]
> = [
  [
    "shelter",
    [
      ["shelter", 2],
      ["tent", 2],
      ["roof", 2],
      ["ছাউনি", 2],
      ["ছাদ", 2],
      ["আশ্রয়", 2],
      ["বাসস্থান", 2],
      ["house", 1],
      ["housing", 1],
      ["ঘর", 1],
      ["বাড়ি", 1],
    ],
  ],
  [
    "health",
    [
      ["health", 2],
      ["sick", 2],
      ["ill", 2],
      ["injury", 2],
      ["injured", 2],
      ["medical", 2],
      ["doctor", 2],
      ["hospital", 2],
      ["fever", 2],
      ["pain", 2],
      ["medicine", 2],
      ["অসুস্থ", 2],
      ["ডাক্তার", 2],
      ["চিকিৎসা", 2],
      ["হাসপাতাল", 2],
      ["জ্বর", 2],
      ["ব্যথা", 2],
      ["ওষুধ", 2],
      ["রক্তক্ষরণ", 2],
      ["অচেতন", 2],
    ],
  ],
  [
    "food",
    [
      ["food", 2],
      ["ration", 2],
      ["rice", 2],
      ["hungry", 2],
      ["hunger", 2],
      ["খাবার", 2],
      ["ক্ষুধা", 2],
      ["অনাহার", 2],
      ["চাল", 2],
      ["ডাল", 2],
      ["রেশন", 2],
    ],
  ],
  [
    "wash",
    [
      ["wash", 2],
      ["water", 2],
      ["toilet", 2],
      ["latrine", 2],
      ["hygiene", 2],
      ["sanitation", 2],
      ["bathing", 2],
      ["পানি", 2],
      ["টয়লেট", 2],
      ["স্নান", 2],
      ["পরিষ্কার", 2],
      ["স্যানিটেশন", 2],
    ],
  ],
  [
    "protection",
    [
      ["protection", 2],
      ["threat", 2],
      ["harassment", 2],
      ["violence", 2],
      ["abuse", 2],
      ["assault", 2],
      ["beaten", 2],
      ["হুমকি", 2],
      ["হয়রানি", 2],
      ["সহিংস", 2],
      ["মারধর", 2],
      ["নিরাপত্তা", 2],
      ["সুরক্ষা", 2],
      ["নির্যাতন", 2],
    ],
  ],
];

const CRITICAL_KEYWORDS = ["critical", "emergency", "dying", "dead", "fire", "unconscious", "blood", "hemorrhage", "আগুন", "রক্তক্ষরণ", "অচেতন", "মৃত্যু", "মারা"];
const HIGH_KEYWORDS = ["urgent", "severe", "serious", "bleeding", "জরুরি", "তীব্র", "গুরুতর"];
const LOW_KEYWORDS = ["minor", "routine", "low", "সামান্য", "সাধারণ", "কম"];

function keywordHit(text: string, keyword: string): boolean {
  const lower = text.toLowerCase();
  const needle = keyword.toLowerCase();
  // Bangla has no ASCII word boundaries; Latin keywords match whole words so
  // "firewood" does not count as "fire" and "below" does not count as "low".
  if (/^[\x00-\x7F]+$/.test(needle)) {
    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`\\b${escaped}\\b`, "i").test(lower);
  }
  return lower.includes(needle);
}

function containsAny(text: string, keywords: string[]): boolean {
  return keywords.some((keyword) => keywordHit(text, keyword));
}

export function detectCategory(text: string): TriageResult["category"] {
  let best: TriageResult["category"] = "other";
  let bestScore = 0;
  for (const [category, keywords] of CATEGORY_KEYWORDS) {
    const score = keywords.reduce(
      (total, [keyword, weight]) => total + (keywordHit(text, keyword) ? weight : 0),
      0
    );
    if (score > bestScore) {
      best = category;
      bestScore = score;
    }
  }
  return best;
}

export function detectUrgency(text: string): TriageResult["urgency"] {
  if (containsAny(text, CRITICAL_KEYWORDS)) return "critical";
  if (containsAny(text, HIGH_KEYWORDS)) return "high";
  if (containsAny(text, LOW_KEYWORDS)) return "low";
  return "medium";
}

export function nextContactFor(category: TriageResult["category"]): string {
  return NEXT_CONTACT_BY_CATEGORY[category];
}

export function triageWithFallback(text: string): TriageResult {
  const category = detectCategory(text);
  return { category, urgency: detectUrgency(text), nextContact: nextContactFor(category) };
}

function excerpt(text: string, max = 140): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

export function summarizeWithFallback(text: string, category: TriageResult["category"]): string {
  return `Reported ${category} need (auto-summary, translation unavailable without AI key). Original note: ${excerpt(text)}`;
}

export function followUpWithFallback(summary: string): string {
  const triage = triageWithFallback(summary);
  if (triage.urgency === "critical") {
    return `Escalate immediately to the ${triage.nextContact} and re-check the case within 2 hours.`;
  }
  if (triage.urgency === "high") {
    return `Refer to the ${triage.nextContact} today and follow up within 24 hours.`;
  }
  return `Check in with the household within 48 hours and confirm the referral to the ${triage.nextContact} was received.`;
}
