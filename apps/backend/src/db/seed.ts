import { closeDb, dbClient } from "./client";
import {
  caseEvents,
  caseNotes,
  cases,
  safetyEvents,
  safetyReports,
  servicePoints,
  users,
} from "./schema";
import { and, eq } from "drizzle-orm";
import { hash } from "../services/auth.service";

if ((process.env.SEED_DEMO ?? "0") !== "1") {
  console.log("Demo seed skipped (set SEED_DEMO=1 to enable)");
  await closeDb();
  process.exit(0);
}

const now = Date.now();
const hoursAgo = (hours: number) => new Date(now - hours * 60 * 60 * 1000);
const daysAgo = (days: number) => new Date(now - days * 24 * 60 * 60 * 1000);
const hoursFromNow = (hours: number) => new Date(now + hours * 60 * 60 * 1000);
const daysFromNow = (days: number) => new Date(now + days * 24 * 60 * 60 * 1000);
const iso = (date: Date) => date.toISOString();

// ---------------------------------------------------------------------------
// Users — main demo accounts plus a few teammates so assignments/admin look lived in
// ---------------------------------------------------------------------------

type UserSeed = {
  key: "lead" | "volunteer" | "nusrat" | "amina" | "rafiq";
  name: string;
  email: string;
  password: string;
  role: "volunteer" | "team_lead";
};

const userSeeds: UserSeed[] = [
  { key: "lead", name: "Demo Lead", email: "lead@campbridge.local", password: "lead1234", role: "team_lead" },
  { key: "volunteer", name: "Demo Volunteer", email: "volunteer@campbridge.local", password: "demo1234", role: "volunteer" },
  { key: "nusrat", name: "Nusrat Jahan", email: "nusrat@campbridge.local", password: "lead1234", role: "team_lead" },
  { key: "amina", name: "Amina Khatun", email: "amina@campbridge.local", password: "demo1234", role: "volunteer" },
  { key: "rafiq", name: "Rafiq Hasan", email: "rafiq@campbridge.local", password: "demo1234", role: "volunteer" },
];

const insertedUsers = await dbClient
  .insert(users)
  .values(
    await Promise.all(
      userSeeds.map(async (seed) => ({
        name: seed.name,
        email: seed.email,
        passwordHash: await hash(seed.password),
        role: seed.role,
      })),
    ),
  )
  .onConflictDoNothing({ target: users.email })
  .returning({ id: users.id });

const ownerById: Record<string, string> = {};
const nameById: Record<string, string> = {};
for (const seed of userSeeds) {
  const [row] = await dbClient.select().from(users).where(eq(users.email, seed.email)).limit(1);
  if (!row) throw new Error(`seed user missing after upsert: ${seed.email}`);
  ownerById[seed.key] = row.id;
  nameById[seed.key] = row.name;
}

// ---------------------------------------------------------------------------
// Service points — 12 points covering every category
// ---------------------------------------------------------------------------

const servicePointSeeds = [
  {
    name: "Health Post",
    category: "health_post",
    latitude: 21.2,
    longitude: 92.15,
    area: "Camp central",
    description: "Main primary care point for all blocks.",
    openingHours: "08:00-20:00",
    contactNote: "Ask for the duty nurse.",
  },
  {
    name: "Tent Point A",
    category: "shelter_focal_point",
    latitude: 21.1952,
    longitude: 92.1523,
    area: "Block C",
    description: "Shelter focal point for Block C.",
    openingHours: "24 hours",
    contactNote: "Shelter focal point for Block C.",
  },
  {
    name: "Food Distribution Point",
    category: "food_distribution",
    latitude: 21.1888,
    longitude: 92.1452,
    area: "Block A",
    description: "General food distribution line for Block A households.",
    openingHours: "09:00-17:00",
    contactNote: "Hot meals twice daily.",
  },
  {
    name: "WASH Point",
    category: "wash_point",
    latitude: 21.1926,
    longitude: 92.1584,
    area: "Block B",
    description: "Communal water point and hygiene supplies.",
    openingHours: "06:00-22:00",
    contactNote: "Water and sanitation supplies.",
  },
  {
    name: "CFM Desk",
    category: "cfm_desk",
    latitude: 21.2015,
    longitude: 92.1461,
    area: "Camp entrance",
    description: "Community feedback and complaints mechanism desk.",
    openingHours: "10:00-16:00",
    contactNote: "Community feedback and complaints.",
  },
  {
    name: "Protection Desk",
    category: "protection_desk",
    latitude: 21.1968,
    longitude: 92.1622,
    area: "Block D",
    description: "Confidential protection case referrals and follow-up.",
    openingHours: "08:00-18:00",
    contactNote: "Confidential protection support.",
  },
  {
    name: "Mobile Health Clinic",
    category: "health_post",
    latitude: 21.1905,
    longitude: 92.1495,
    area: "Block A",
    description: "Visiting clinic for check-ups and vaccinations.",
    openingHours: "09:00-15:00",
    contactNote: "Visiting clinic; check weekly schedule.",
  },
  {
    name: "Community Kitchen",
    category: "food_distribution",
    latitude: 21.1982,
    longitude: 92.154,
    area: "Block C",
    description: "Community-led shared kitchen for hot meals.",
    openingHours: "07:00-19:00",
    contactNote: "Community-led kitchen for shared meals.",
  },
  {
    name: "Hygiene Promotion Point",
    category: "wash_point",
    latitude: 21.194,
    longitude: 92.1605,
    area: "Block D",
    description: "Soap, buckets, and hygiene promotion sessions.",
    openingHours: "08:00-17:00",
    contactNote: "Soap, buckets, and hygiene messaging.",
  },
  {
    name: "Women and Girls Safe Space",
    category: "women_safe_space",
    latitude: 21.199,
    longitude: 92.1505,
    area: "Block E",
    description: "Women-led safe space with support and referral services.",
    openingHours: "09:00-17:00",
    contactNote: "Women-led support and referral point.",
  },
  {
    name: "Block D Health Point",
    category: "health_post",
    latitude: 21.1948,
    longitude: 92.1612,
    area: "Block D",
    description: "Satellite clinic serving Blocks D and E.",
    openingHours: "08:00-18:00",
    contactNote: "Primary care and maternal health referrals.",
  },
  {
    name: "Community Feedback Kiosk",
    category: "cfm_desk",
    latitude: 21.1918,
    longitude: 92.1538,
    area: "Block B market lane",
    description: "Drop-in feedback and suggestion desk near the market lane.",
    openingHours: "09:00-15:00",
    contactNote: "Suggestions, complaints, and feedback forms.",
  },
];

for (const point of servicePointSeeds) {
  await dbClient
    .insert(servicePoints)
    .values(point)
    .onConflictDoUpdate({ target: servicePoints.name, set: point });
}

// ---------------------------------------------------------------------------
// Cases — story threads across shelter, health, food, WASH, protection, other
// ---------------------------------------------------------------------------

type CaseSeed = {
  clientId: string;
  owner: UserSeed["key"];
  assigned: UserSeed["key"] | null;
  summary: string;
  description: string;
  category: "shelter" | "protection" | "food" | "wash" | "health" | "other";
  urgency: "low" | "medium" | "high" | "critical";
  status: "new" | "in_progress" | "referred" | "resolved";
  locationName: string;
  latitude: number;
  longitude: number;
  nextContact: string | null;
  nextContactAt: Date | null;
  lastContactedAt: Date | null;
  contactChannel: "phone" | "whatsapp" | "other" | "none";
  contactValue: string | null;
  contactConsent: boolean;
  source: "manual" | "voice";
  aiAssisted: boolean;
  aiSource: string | null;
  createdAt: Date;
  updatedAt: Date;
};

const caseSeeds: CaseSeed[] = [
  {
    clientId: "seed-case-01",
    owner: "volunteer",
    assigned: null,
    summary: "Torn tarpaulin after storm",
    description: "Family of four reports a torn tarpaulin and leaking roof since last night's storm.",
    category: "shelter",
    urgency: "high",
    status: "new",
    locationName: "Block C, Tent Point A",
    latitude: 21.1952,
    longitude: 92.1523,
    nextContact: "Shelter team stock check",
    nextContactAt: hoursFromNow(20),
    lastContactedAt: daysAgo(5),
    contactChannel: "none",
    contactValue: null,
    contactConsent: false,
    source: "manual",
    aiAssisted: false,
    aiSource: null,
    createdAt: daysAgo(6),
    updatedAt: daysAgo(5),
  },
  {
    clientId: "seed-case-02",
    owner: "volunteer",
    assigned: "volunteer",
    summary: "Child with high fever",
    description: "Three-year-old with fever for two days; caregiver requests urgent medical attention.",
    category: "health",
    urgency: "critical",
    status: "in_progress",
    locationName: "Block B, near WASH Point",
    latitude: 21.1926,
    longitude: 92.1584,
    nextContact: "Health Post review",
    nextContactAt: hoursFromNow(2),
    lastContactedAt: hoursAgo(3),
    contactChannel: "phone",
    contactValue: "01712345678",
    contactConsent: true,
    source: "voice",
    aiAssisted: true,
    aiSource: "voice-transcript",
    createdAt: hoursAgo(8),
    updatedAt: hoursAgo(2),
  },
  {
    clientId: "seed-case-03",
    owner: "volunteer",
    assigned: null,
    summary: "Family of six missed ration cycle",
    description: "Household missed the last two distribution cycles after losing their ration card.",
    category: "food",
    urgency: "medium",
    status: "referred",
    locationName: "Food Distribution Point, Block A",
    latitude: 21.1888,
    longitude: 92.1452,
    nextContact: "Distribution list update",
    nextContactAt: daysFromNow(2),
    lastContactedAt: daysAgo(2),
    contactChannel: "none",
    contactValue: null,
    contactConsent: false,
    source: "manual",
    aiAssisted: false,
    aiSource: null,
    createdAt: daysAgo(3),
    updatedAt: daysAgo(2),
  },
  {
    clientId: "seed-case-04",
    owner: "volunteer",
    assigned: "volunteer",
    summary: "Blocked drainage near latrine",
    description: "Standing water around the shared latrine block; residents ask for drainage clearing.",
    category: "wash",
    urgency: "low",
    status: "resolved",
    locationName: "Block B sanitation lane",
    latitude: 21.193,
    longitude: 92.159,
    nextContact: null,
    nextContactAt: null,
    lastContactedAt: daysAgo(1),
    contactChannel: "none",
    contactValue: null,
    contactConsent: false,
    source: "manual",
    aiAssisted: false,
    aiSource: null,
    createdAt: daysAgo(4),
    updatedAt: daysAgo(1),
  },
  {
    clientId: "seed-case-05",
    owner: "volunteer",
    assigned: "volunteer",
    summary: "Unaccompanied minor spotted",
    description: "Community member reports a child traveling alone near the camp entrance.",
    category: "protection",
    urgency: "high",
    status: "new",
    locationName: "CFM Desk, Camp entrance",
    latitude: 21.2015,
    longitude: 92.1461,
    nextContact: "Protection desk update",
    nextContactAt: hoursFromNow(4),
    lastContactedAt: hoursAgo(5),
    contactChannel: "none",
    contactValue: null,
    contactConsent: false,
    source: "manual",
    aiAssisted: true,
    aiSource: "case-intake-assistant",
    createdAt: hoursAgo(10),
    updatedAt: hoursAgo(6),
  },
  {
    clientId: "seed-case-06",
    owner: "volunteer",
    assigned: null,
    summary: "Lost ID documents replacement",
    description: "Resident lost registration documents while moving tents and needs help with replacement.",
    category: "other",
    urgency: "medium",
    status: "in_progress",
    locationName: "Camp entrance, registration desk",
    latitude: 21.2005,
    longitude: 92.147,
    nextContact: "Registration desk visit",
    nextContactAt: daysFromNow(1),
    lastContactedAt: daysAgo(4),
    contactChannel: "none",
    contactValue: null,
    contactConsent: false,
    source: "manual",
    aiAssisted: false,
    aiSource: null,
    createdAt: daysAgo(5),
    updatedAt: daysAgo(4),
  },
  {
    clientId: "seed-case-07",
    owner: "lead",
    assigned: "lead",
    summary: "Collapse risk in temporary shelter",
    description: "Shelter structure is leaning with cracked support poles; immediate safety risk to occupants.",
    category: "shelter",
    urgency: "critical",
    status: "new",
    locationName: "Block D, row 12",
    latitude: 21.1968,
    longitude: 92.1622,
    nextContact: "Structural assessment",
    nextContactAt: hoursFromNow(1),
    lastContactedAt: hoursAgo(2),
    contactChannel: "phone",
    contactValue: "01812345678",
    contactConsent: true,
    source: "voice",
    aiAssisted: true,
    aiSource: "voice-transcript",
    createdAt: hoursAgo(5),
    updatedAt: hoursAgo(3),
  },
  {
    clientId: "seed-case-08",
    owner: "lead",
    assigned: "lead",
    summary: "Elderly patient needs referral",
    description: "Elderly man with chronic pain requires a hospital referral beyond the Health Post.",
    category: "health",
    urgency: "medium",
    status: "referred",
    locationName: "Health Post, Camp central",
    latitude: 21.2,
    longitude: 92.15,
    nextContact: "Hospital referral confirmation",
    nextContactAt: daysFromNow(3),
    lastContactedAt: daysAgo(2),
    contactChannel: "phone",
    contactValue: "01911223344",
    contactConsent: true,
    source: "manual",
    aiAssisted: false,
    aiSource: null,
    createdAt: daysAgo(3),
    updatedAt: daysAgo(2),
  },
  {
    clientId: "seed-case-09",
    owner: "lead",
    assigned: "lead",
    summary: "Duplicate ration card request",
    description: "Household received a second ration card by mistake and asked to return it.",
    category: "food",
    urgency: "low",
    status: "resolved",
    locationName: "Block A distribution line",
    latitude: 21.1888,
    longitude: 92.1452,
    nextContact: null,
    nextContactAt: null,
    lastContactedAt: daysAgo(3),
    contactChannel: "none",
    contactValue: null,
    contactConsent: false,
    source: "manual",
    aiAssisted: false,
    aiSource: null,
    createdAt: daysAgo(7),
    updatedAt: daysAgo(3),
  },
  {
    clientId: "seed-case-10",
    owner: "lead",
    assigned: "rafiq",
    summary: "Water pump pressure drop",
    description: "Residents report very low water pressure at the communal pump during morning hours.",
    category: "wash",
    urgency: "high",
    status: "in_progress",
    locationName: "WASH Point, Block B",
    latitude: 21.1926,
    longitude: 92.1584,
    nextContact: "WASH technician visit",
    nextContactAt: hoursFromNow(6),
    lastContactedAt: hoursAgo(20),
    contactChannel: "phone",
    contactValue: "01799887766",
    contactConsent: true,
    source: "manual",
    aiAssisted: true,
    aiSource: "field-report-draft",
    createdAt: daysAgo(2),
    updatedAt: daysAgo(1),
  },
  {
    clientId: "seed-case-11",
    owner: "rafiq",
    assigned: "rafiq",
    summary: "Medicine stock low at Block D clinic",
    description: "ব্লক ডি ক্লিনিকে জ্বর ও ব্যথার ওষুধ প্রায় শেষ; আগামী দুই দিনের জন্য সরবরাহ দরকার।",
    category: "health",
    urgency: "high",
    status: "in_progress",
    locationName: "Block D Health Point",
    latitude: 21.1948,
    longitude: 92.1612,
    nextContact: "Clinic stock check",
    nextContactAt: hoursFromNow(3),
    lastContactedAt: hoursAgo(8),
    contactChannel: "phone",
    contactValue: "01923456780",
    contactConsent: true,
    source: "manual",
    aiAssisted: true,
    aiSource: "case-intake-assistant",
    createdAt: daysAgo(1),
    updatedAt: hoursAgo(5),
  },
  {
    clientId: "seed-case-12",
    owner: "amina",
    assigned: null,
    summary: "Two families sharing one tap stand",
    description: "দুই পরিবার একই পানির ট্যাপ ব্যবহার করছে; সকালে লাইন ও পানি কমে যায়।",
    category: "wash",
    urgency: "medium",
    status: "new",
    locationName: "Block B, lane 3 tap stand",
    latitude: 21.192,
    longitude: 92.155,
    nextContact: "Tap stand repair decision",
    nextContactAt: hoursFromNow(12),
    lastContactedAt: null,
    contactChannel: "none",
    contactValue: null,
    contactConsent: false,
    source: "manual",
    aiAssisted: true,
    aiSource: "remote",
    createdAt: daysAgo(4),
    updatedAt: daysAgo(4),
  },
  {
    clientId: "seed-case-13",
    owner: "amina",
    assigned: "amina",
    summary: "New arrivals need food baskets",
    description: "Twelve households arrived from Block E yesterday and have not received a food basket yet.",
    category: "food",
    urgency: "high",
    status: "new",
    locationName: "Block A, extension rows",
    latitude: 21.1895,
    longitude: 92.147,
    nextContact: "Food basket delivery",
    nextContactAt: hoursFromNow(4),
    lastContactedAt: hoursAgo(5),
    contactChannel: "whatsapp",
    contactValue: "01755550123",
    contactConsent: true,
    source: "manual",
    aiAssisted: true,
    aiSource: "case-intake-assistant",
    createdAt: hoursAgo(9),
    updatedAt: hoursAgo(4),
  },
  {
    clientId: "seed-case-14",
    owner: "amina",
    assigned: "amina",
    summary: "Woman requests safe space transport",
    description: "A woman asks for transport support to reach the Women and Girls Safe Space.",
    category: "protection",
    urgency: "high",
    status: "referred",
    locationName: "Block E, near safe space",
    latitude: 21.199,
    longitude: 92.1505,
    nextContact: "Safe space coordinator callback",
    nextContactAt: daysFromNow(2),
    lastContactedAt: daysAgo(1),
    contactChannel: "phone",
    contactValue: "01677778899",
    contactConsent: true,
    source: "voice",
    aiAssisted: true,
    aiSource: "voice-transcript",
    createdAt: daysAgo(2),
    updatedAt: daysAgo(1),
  },
  {
    clientId: "seed-case-15",
    owner: "lead",
    assigned: "rafiq",
    summary: "Tent repair follow-up after storm",
    description: "ঝড়ের পর ছাউনির খুঁটি ও টারপলিন মেরামতের কাজ এখনও বাকি আছে।",
    category: "shelter",
    urgency: "medium",
    status: "in_progress",
    locationName: "Block C, row 4",
    latitude: 21.1956,
    longitude: 92.153,
    nextContact: "Repair material pickup",
    nextContactAt: daysFromNow(1),
    lastContactedAt: hoursAgo(12),
    contactChannel: "none",
    contactValue: null,
    contactConsent: false,
    source: "manual",
    aiAssisted: false,
    aiSource: null,
    createdAt: daysAgo(3),
    updatedAt: hoursAgo(6),
  },
  {
    clientId: "seed-case-16",
    owner: "lead",
    assigned: null,
    summary: "Elderly couple needs blankets",
    description: "An elderly couple in Block F asked for warm blankets before the cold night.",
    category: "other",
    urgency: "medium",
    status: "new",
    locationName: "Block F, row 2",
    latitude: 21.2,
    longitude: 92.147,
    nextContact: "Blanket distribution",
    nextContactAt: daysAgo(1),
    lastContactedAt: null,
    contactChannel: "none",
    contactValue: null,
    contactConsent: false,
    source: "manual",
    aiAssisted: false,
    aiSource: null,
    createdAt: daysAgo(5),
    updatedAt: daysAgo(4),
  },
  {
    clientId: "seed-case-17",
    owner: "rafiq",
    assigned: "rafiq",
    summary: "Block B latrine lights not working",
    description: "Residents report that the three solar lights near the Block B latrines stopped working.",
    category: "wash",
    urgency: "low",
    status: "resolved",
    locationName: "Block B latrine block",
    latitude: 21.1932,
    longitude: 92.1587,
    nextContact: null,
    nextContactAt: null,
    lastContactedAt: daysAgo(2),
    contactChannel: "none",
    contactValue: null,
    contactConsent: false,
    source: "manual",
    aiAssisted: false,
    aiSource: null,
    createdAt: daysAgo(6),
    updatedAt: daysAgo(2),
  },
  {
    clientId: "seed-case-18",
    owner: "volunteer",
    assigned: "volunteer",
    summary: "Child nutrition screening follow-up",
    description: "Household needs a follow-up appointment for the child's nutrition screening.",
    category: "health",
    urgency: "medium",
    status: "new",
    locationName: "Block B, near Mobile Health Clinic",
    latitude: 21.1905,
    longitude: 92.1495,
    nextContact: "Nutrition screening results",
    nextContactAt: hoursFromNow(18),
    lastContactedAt: hoursAgo(20),
    contactChannel: "phone",
    contactValue: "01700011223",
    contactConsent: true,
    source: "voice",
    aiAssisted: true,
    aiSource: "voice-transcript",
    createdAt: daysAgo(1),
    updatedAt: hoursAgo(8),
  },
];

const caseIdByClientId = new Map<string, string>();
let casesInserted = 0;
let casesExisting = 0;

for (const seed of caseSeeds) {
  const createdBy = ownerById[seed.owner];
  const assignedTo = seed.assigned ? ownerById[seed.assigned] : null;
  const values = {
    clientId: seed.clientId,
    createdBy,
    assignedTo,
    summary: seed.summary,
    description: seed.description,
    category: seed.category,
    urgency: seed.urgency,
    status: seed.status,
    locationName: seed.locationName,
    latitude: seed.latitude,
    longitude: seed.longitude,
    nextContact: seed.nextContact,
    nextContactAt: seed.nextContactAt,
    lastContactedAt: seed.lastContactedAt,
    contactChannel: seed.contactChannel,
    contactValue: seed.contactValue,
    contactConsent: seed.contactConsent,
    source: seed.source,
    aiAssisted: seed.aiAssisted,
    aiSource: seed.aiSource,
    createdAt: seed.createdAt,
    updatedAt: seed.updatedAt,
  };

  const [existing] = await dbClient
    .select({ id: cases.id })
    .from(cases)
    .where(and(eq(cases.createdBy, createdBy), eq(cases.clientId, seed.clientId)))
    .limit(1);

  if (existing) {
    await dbClient.update(cases).set(values).where(eq(cases.id, existing.id));
    caseIdByClientId.set(seed.clientId, existing.id);
    casesExisting += 1;
    continue;
  }

  const [inserted] = await dbClient.insert(cases).values(values).returning({ id: cases.id });
  caseIdByClientId.set(seed.clientId, inserted.id);
  casesInserted += 1;
}

// ---------------------------------------------------------------------------
// Case notes — conversation-style updates across the storyline cases
// ---------------------------------------------------------------------------

type NoteSeed = {
  caseClientId: string;
  author: UserSeed["key"];
  note: string;
  createdAt: Date;
};

const noteSeeds: NoteSeed[] = [
  {
    caseClientId: "seed-case-01",
    author: "lead",
    note: "Tarpaulin request logged with the shelter team; stock expected tomorrow.",
    createdAt: daysAgo(5),
  },
  {
    caseClientId: "seed-case-02",
    author: "volunteer",
    note: "Visited household in Block B; child still feverish, advised oral rehydration.",
    createdAt: hoursAgo(6),
  },
  {
    caseClientId: "seed-case-02",
    author: "lead",
    note: "Escalated to health coordinator for urgent review.",
    createdAt: hoursAgo(4),
  },
  {
    caseClientId: "seed-case-02",
    author: "volunteer",
    note: "Duty nurse at Health Post confirmed the appointment for this afternoon.",
    createdAt: hoursAgo(1),
  },
  {
    caseClientId: "seed-case-03",
    author: "volunteer",
    note: "Ration card copy collected; pending distribution list update.",
    createdAt: daysAgo(2),
  },
  {
    caseClientId: "seed-case-03",
    author: "amina",
    note: "Distribution focal point asked to add the household to Friday's list.",
    createdAt: daysAgo(2),
  },
  {
    caseClientId: "seed-case-04",
    author: "volunteer",
    note: "Site cleared with community volunteers; monitoring for recurrence.",
    createdAt: daysAgo(1),
  },
  {
    caseClientId: "seed-case-05",
    author: "lead",
    note: "Case registered with protection desk; do not share identifying details.",
    createdAt: hoursAgo(7),
  },
  {
    caseClientId: "seed-case-05",
    author: "volunteer",
    note: "Protection officer will visit the family with a female volunteer.",
    createdAt: hoursAgo(5),
  },
  {
    caseClientId: "seed-case-07",
    author: "lead",
    note: "Structural assessment requested; families temporarily relocated.",
    createdAt: hoursAgo(3),
  },
  {
    caseClientId: "seed-case-07",
    author: "rafiq",
    note: "Moved two households to Tent Point B pending inspection.",
    createdAt: hoursAgo(2),
  },
  {
    caseClientId: "seed-case-10",
    author: "rafiq",
    note: "WASH technician scheduled for pump inspection.",
    createdAt: hoursAgo(20),
  },
  {
    caseClientId: "seed-case-10",
    author: "lead",
    note: "Pressure readings shared with the WASH committee.",
    createdAt: hoursAgo(18),
  },
  {
    caseClientId: "seed-case-11",
    author: "rafiq",
    note: "Clinic has enough paracetamol for two days only.",
    createdAt: hoursAgo(8),
  },
  {
    caseClientId: "seed-case-11",
    author: "lead",
    note: "Requested emergency medicine restock from partner pharmacy.",
    createdAt: hoursAgo(4),
  },
  {
    caseClientId: "seed-case-12",
    author: "amina",
    note: "Households agreed to share the tap in the mornings until a second line is added.",
    createdAt: daysAgo(4),
  },
  {
    caseClientId: "seed-case-13",
    author: "amina",
    note: "Verified 12 newly arrived households in Block A.",
    createdAt: hoursAgo(7),
  },
  {
    caseClientId: "seed-case-13",
    author: "lead",
    note: "Food baskets added to tomorrow morning's distribution.",
    createdAt: hoursAgo(3),
  },
  {
    caseClientId: "seed-case-14",
    author: "amina",
    note: "Coordinating transport with the women's safe space team.",
    createdAt: daysAgo(1),
  },
  {
    caseClientId: "seed-case-14",
    author: "nusrat",
    note: "Referral approved; escort roster updated.",
    createdAt: hoursAgo(20),
  },
  {
    caseClientId: "seed-case-15",
    author: "rafiq",
    note: "Picked up tarpaulin sheets and rope from the Block D store.",
    createdAt: hoursAgo(12),
  },
  {
    caseClientId: "seed-case-15",
    author: "lead",
    note: "Repair team scheduled for tomorrow morning.",
    createdAt: hoursAgo(5),
  },
  {
    caseClientId: "seed-case-17",
    author: "rafiq",
    note: "Solar lamps replaced and tested by the maintenance team.",
    createdAt: daysAgo(2),
  },
  {
    caseClientId: "seed-case-18",
    author: "volunteer",
    note: "Screening appointment booked for Thursday morning.",
    createdAt: hoursAgo(20),
  },
  {
    caseClientId: "seed-case-18",
    author: "lead",
    note: "Nutrition team added the child to the follow-up list.",
    createdAt: hoursAgo(8),
  },
];

let notesInserted = 0;
let notesExisting = 0;

for (const seed of noteSeeds) {
  const caseId = caseIdByClientId.get(seed.caseClientId);
  if (!caseId) throw new Error(`no seeded case found for clientId ${seed.caseClientId}`);
  const userId = ownerById[seed.author];
  const [existing] = await dbClient
    .select({ id: caseNotes.id })
    .from(caseNotes)
    .where(and(eq(caseNotes.caseId, caseId), eq(caseNotes.userId, userId), eq(caseNotes.note, seed.note)))
    .limit(1);
  if (existing) {
    notesExisting += 1;
    continue;
  }
  await dbClient.insert(caseNotes).values({ caseId, userId, note: seed.note, createdAt: seed.createdAt });
  notesInserted += 1;
}

// ---------------------------------------------------------------------------
// Case timeline events (seed-marked so reruns refresh timestamps safely)
// ---------------------------------------------------------------------------

const SEED_EVENT_DETAILS = JSON.stringify({ seeded: true });

await dbClient.delete(caseEvents).where(eq(caseEvents.details, SEED_EVENT_DETAILS));

type NewCaseEvent = typeof caseEvents.$inferInsert;
const seededCaseEvents: NewCaseEvent[] = [];

function eventTime(start: Date, end: Date, fraction: number) {
  if (end.getTime() <= start.getTime()) return start;
  return new Date(start.getTime() + (end.getTime() - start.getTime()) * fraction);
}

for (const seed of caseSeeds) {
  const caseId = caseIdByClientId.get(seed.clientId);
  if (!caseId) continue;
  const actor = ownerById[seed.owner];
  const timeline: Array<{ actor: string; type: string; message: string; createdAt: Date }> = [
    { actor, type: "case_created", message: "Case created", createdAt: seed.createdAt },
  ];
  if (seed.assigned) {
    timeline.push({
      actor: ownerById[seed.assigned],
      type: "case_assigned",
      message: `Assigned to ${nameById[seed.assigned]}`,
      createdAt: eventTime(seed.createdAt, seed.updatedAt, 0.2),
    });
  }
  if (seed.status !== "new") {
    timeline.push({
      actor: ownerById.lead,
      type: "status_changed",
      message: `Status changed to ${seed.status}`,
      createdAt: eventTime(seed.createdAt, seed.updatedAt, 0.5),
    });
  }
  if (seed.lastContactedAt) {
    timeline.push({
      actor: seed.assigned ? ownerById[seed.assigned] : actor,
      type: "contact_marked",
      message: "Marked contacted",
      createdAt: seed.lastContactedAt,
    });
  }
  for (const note of noteSeeds.filter((entry) => entry.caseClientId === seed.clientId)) {
    timeline.push({
      actor: ownerById[note.author],
      type: "note_added",
      message: "Note added",
      createdAt: note.createdAt,
    });
  }
  for (const event of timeline) {
    seededCaseEvents.push({
      caseId,
      actorUserId: event.actor,
      type: event.type,
      message: event.message,
      details: SEED_EVENT_DETAILS,
      createdAt: event.createdAt,
    });
  }
}

if (seededCaseEvents.length > 0) {
  await dbClient.insert(caseEvents).values(seededCaseEvents);
}

// ---------------------------------------------------------------------------
// Safety reports — six statuses represented, checklists, assignments
// ---------------------------------------------------------------------------

type SafetyStatus = "new" | "acknowledged" | "in_progress" | "needs_follow_up" | "resolved" | "safe";

type SafetySeed = {
  clientId: string;
  owner: UserSeed["key"];
  assigned: UserSeed["key"] | null;
  incidentType: "threat" | "harassment" | "other";
  anonymizedDescription: string;
  originalDescription: string | null;
  storeOriginal: boolean;
  approximateLocation: string;
  urgency: "low" | "medium" | "high" | "critical";
  status: SafetyStatus;
  needsFollowUp: boolean;
  responseChecklist: Array<{ label: string; done: boolean }> | null;
  occurredAt: Date;
  createdAt: Date;
  updatedAt: Date;
};

const safetySeeds: SafetySeed[] = [
  {
    clientId: "seed-safety-01",
    owner: "volunteer",
    assigned: null,
    incidentType: "threat",
    anonymizedDescription: "An individual reported being threatened by an unknown person near a distribution point.",
    originalDescription: "A man threatened me near the food line and said he would come back tonight.",
    storeOriginal: true,
    approximateLocation: "Near Food Distribution Point, Block A",
    urgency: "high",
    status: "acknowledged",
    needsFollowUp: false,
    responseChecklist: null,
    occurredAt: hoursAgo(30),
    createdAt: hoursAgo(28),
    updatedAt: hoursAgo(26),
  },
  {
    clientId: "seed-safety-02",
    owner: "volunteer",
    assigned: null,
    incidentType: "harassment",
    anonymizedDescription: "Report of repeated verbal harassment near a sanitation point after dark.",
    originalDescription: null,
    storeOriginal: false,
    approximateLocation: "Block B WASH point",
    urgency: "medium",
    status: "new",
    needsFollowUp: false,
    responseChecklist: null,
    occurredAt: hoursAgo(10),
    createdAt: hoursAgo(9),
    updatedAt: hoursAgo(9),
  },
  {
    clientId: "seed-safety-03",
    owner: "lead",
    assigned: "lead",
    incidentType: "other",
    anonymizedDescription: "Minor dispute between neighbors over tent boundaries resolved by community leaders.",
    originalDescription: null,
    storeOriginal: false,
    approximateLocation: "Block D",
    urgency: "low",
    status: "resolved",
    needsFollowUp: false,
    responseChecklist: [
      { label: "Speak with both households", done: true },
      { label: "Confirm agreement with community leaders", done: true },
    ],
    occurredAt: daysAgo(4),
    createdAt: daysAgo(4),
    updatedAt: daysAgo(3),
  },
  {
    clientId: "seed-safety-04",
    owner: "volunteer",
    assigned: "amina",
    incidentType: "harassment",
    anonymizedDescription: "A woman reported harassment while collecting water in the evening and asked for an escort.",
    originalDescription: null,
    storeOriginal: false,
    approximateLocation: "Block B sanitation lane",
    urgency: "high",
    status: "in_progress",
    needsFollowUp: true,
    responseChecklist: [
      { label: "Contact protection desk", done: true },
      { label: "Arrange evening water-collection escort", done: false },
      { label: "Follow up after 24 hours", done: false },
    ],
    occurredAt: daysAgo(1),
    createdAt: hoursAgo(22),
    updatedAt: hoursAgo(3),
  },
  {
    clientId: "seed-safety-05",
    owner: "lead",
    assigned: "nusrat",
    incidentType: "threat",
    anonymizedDescription: "Verbal threat reported near the temporary shelter rows; security focal point informed.",
    originalDescription: null,
    storeOriginal: false,
    approximateLocation: "Block C, row 8",
    urgency: "critical",
    status: "needs_follow_up",
    needsFollowUp: true,
    responseChecklist: [
      { label: "Escalate to camp security focal point", done: true },
      { label: "Check household safety tonight", done: false },
      { label: "Update protection desk after visit", done: false },
    ],
    occurredAt: hoursAgo(6),
    createdAt: hoursAgo(5.5),
    updatedAt: hoursAgo(2),
  },
  {
    clientId: "seed-safety-06",
    owner: "volunteer",
    assigned: null,
    incidentType: "other",
    anonymizedDescription: "Report about missing locks on the community centre storage room; no suspects named.",
    originalDescription: null,
    storeOriginal: false,
    approximateLocation: "Block E community centre",
    urgency: "medium",
    status: "safe",
    needsFollowUp: false,
    responseChecklist: null,
    occurredAt: daysAgo(2),
    createdAt: daysAgo(2),
    updatedAt: daysAgo(1),
  },
  {
    clientId: "seed-safety-07",
    owner: "volunteer",
    assigned: null,
    incidentType: "harassment",
    anonymizedDescription: "Low-urgency report of unwanted comments near the women's safe space entrance in the afternoon.",
    originalDescription: null,
    storeOriginal: false,
    approximateLocation: "Near Women and Girls Safe Space",
    urgency: "low",
    status: "new",
    needsFollowUp: false,
    responseChecklist: null,
    occurredAt: hoursAgo(4),
    createdAt: hoursAgo(3.5),
    updatedAt: hoursAgo(3.5),
  },
];

let safetyInserted = 0;
let safetyExisting = 0;
const safetyIdByClientId = new Map<string, string>();

for (const seed of safetySeeds) {
  const createdBy = ownerById[seed.owner];
  const assignedTo = seed.assigned ? ownerById[seed.assigned] : null;
  const values = {
    clientId: seed.clientId,
    createdBy,
    assignedTo,
    incidentType: seed.incidentType,
    anonymizedDescription: seed.anonymizedDescription,
    originalDescription: seed.originalDescription,
    storeOriginal: seed.storeOriginal,
    approximateLocation: seed.approximateLocation,
    urgency: seed.urgency,
    status: seed.status,
    needsFollowUp: seed.needsFollowUp,
    responseChecklist: seed.responseChecklist ? JSON.stringify(seed.responseChecklist) : null,
    occurredAt: seed.occurredAt,
    createdAt: seed.createdAt,
    updatedAt: seed.updatedAt,
  };
  const [existing] = await dbClient
    .select({ id: safetyReports.id })
    .from(safetyReports)
    .where(and(eq(safetyReports.createdBy, createdBy), eq(safetyReports.clientId, seed.clientId)))
    .limit(1);
  if (existing) {
    await dbClient.update(safetyReports).set(values).where(eq(safetyReports.id, existing.id));
    safetyIdByClientId.set(seed.clientId, existing.id);
    safetyExisting += 1;
    continue;
  }
  const [inserted] = await dbClient.insert(safetyReports).values(values).returning({ id: safetyReports.id });
  safetyIdByClientId.set(seed.clientId, inserted.id);
  safetyInserted += 1;
}

await dbClient.delete(safetyEvents).where(eq(safetyEvents.details, SEED_EVENT_DETAILS));

type NewSafetyEvent = typeof safetyEvents.$inferInsert;
const seededSafetyEvents: NewSafetyEvent[] = [];

for (const seed of safetySeeds) {
  const safetyReportId = safetyIdByClientId.get(seed.clientId);
  if (!safetyReportId) continue;
  const events: Array<{ actor: string; type: string; message: string; createdAt: Date }> = [
    {
      actor: ownerById[seed.owner],
      type: "safety_created",
      message: "Safety report created",
      createdAt: seed.createdAt,
    },
  ];
  if (seed.assigned) {
    events.push({
      actor: ownerById.lead,
      type: "assigned",
      message: `Assigned to ${nameById[seed.assigned]}`,
      createdAt: eventTime(seed.createdAt, seed.updatedAt, 0.25),
    });
  }
  if (seed.status !== "new") {
    events.push({
      actor: ownerById.lead,
      type: "status_changed",
      message: `Status changed to ${seed.status}`,
      createdAt: eventTime(seed.createdAt, seed.updatedAt, 0.5),
    });
  }
  if (seed.needsFollowUp) {
    events.push({
      actor: ownerById.lead,
      type: "follow_up_changed",
      message: "Marked needs follow-up",
      createdAt: eventTime(seed.createdAt, seed.updatedAt, 0.65),
    });
  }
  if (seed.responseChecklist && seed.responseChecklist.length > 0) {
    events.push({
      actor: seed.assigned ? ownerById[seed.assigned] : ownerById.lead,
      type: "checklist_updated",
      message: "Response checklist updated",
      createdAt: seed.updatedAt,
    });
  }
  for (const event of events) {
    seededSafetyEvents.push({
      safetyReportId,
      actorUserId: event.actor,
      type: event.type,
      message: event.message,
      details: SEED_EVENT_DETAILS,
      createdAt: event.createdAt,
    });
  }
}

if (seededSafetyEvents.length > 0) {
  await dbClient.insert(safetyEvents).values(seededSafetyEvents);
}

console.log(
  `seed done: users ${insertedUsers.length} inserted / ${userSeeds.length - insertedUsers.length} existing, cases ${casesInserted} inserted / ${casesExisting} existing, notes ${notesInserted} inserted / ${notesExisting} existing, safety reports ${safetyInserted} inserted / ${safetyExisting} existing, service points ${servicePointSeeds.length}, case events ${seededCaseEvents.length}, safety events ${seededSafetyEvents.length}`,
);
await closeDb();
