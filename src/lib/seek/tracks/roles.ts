import type { ArtifactKind, Bilingual, TrackId } from "./types";

// Databayt's own opportunity roles: the seek loop run for the company, not for
// a person. They stay out of TRACKS on purpose: the public seek page lists the
// tracks anyone can run, and these eleven concern Databayt only. Each role
// rides one track's board (job or funding) for its cards; "soon" means no
// discover adapter yet, so nothing finds or sends on its own.
// The pages: the Kun app's docs, Sales → Opportunities (machine
// src/components/docs/stations/department/sales-roles-*.ts).

export type RoleId =
  | "clients"
  | "tenders"
  | "partners"
  | "contracts"
  | "grants"
  | "programmes"
  | "investors"
  | "perks"
  | "press"
  | "talent"
  | "scout";

export interface RoleDef {
  id: RoleId;
  org: "databayt";
  // "live" once a discover adapter feeds it; contracts rides the running job loop.
  status: "live" | "soon";
  label: Bilingual;
  // The track whose board holds its cards; null while it has no board.
  rides: TrackId | null;
  // The kinds of counterpart it reaches: categories, never names or contacts.
  whom: string[];
  artifacts: ArtifactKind[];
  // The nudges after a send: day 7 and day 14, then a quiet archive.
  followUpDays: number[];
}

const NUDGES = [7, 14];

export const ROLES: readonly RoleDef[] = [
  {
    id: "clients",
    org: "databayt",
    status: "soon",
    label: { en: "Account executive", ar: "مدير الحسابات" },
    rides: null,
    whom: [
      "Ministries and departments of education",
      "School groups and franchises",
      "International and community schools",
      "Training institutes and academies",
      "Universities and colleges",
      "NGOs that run schools or learning centres",
      "Businesses that post a request to build software",
    ],
    artifacts: ["proposal", "pitch"],
    followUpDays: NUDGES,
  },
  {
    id: "tenders",
    org: "databayt",
    status: "soon",
    label: { en: "Bid manager", ar: "مدير العطاءات" },
    rides: "job",
    whom: [
      "Government tenders for education and digital services",
      "UN-agency procurement",
      "Development-bank education projects",
      "NGO requests for proposals",
      "Donor-funded programmes that need a platform",
      "Municipal digitisation",
      "Corporate requests for proposals",
    ],
    artifacts: ["proposal", "form-answers", "document-checklist"],
    followUpDays: NUDGES,
  },
  {
    id: "partners",
    org: "databayt",
    status: "soon",
    label: { en: "Partnerships manager", ar: "مدير الشراكات" },
    rides: null,
    whom: [
      "Commission agents and resellers",
      "Telecoms that bundle services",
      "Mobile-money and payment providers",
      "Device and tablet vendors",
      "Publishers and curriculum owners",
      "System integrators and agencies",
      "Universities for pilots and research",
    ],
    artifacts: ["pitch", "proposal"],
    followUpDays: NUDGES,
  },
  {
    id: "contracts",
    org: "databayt",
    status: "live",
    label: { en: "Contracts developer", ar: "مطوّر العقود" },
    rides: "job",
    whom: [
      "Freelance platforms, as a studio",
      "Agencies that subcontract a build",
      "White-label builds of our products",
      "Maintenance retainers",
      "Consulting calls",
      "App rescues: projects someone left half done",
      "Technical due diligence for investors",
    ],
    artifacts: ["proposal", "cover-letter", "form-answers"],
    followUpDays: NUDGES,
  },
  {
    id: "grants",
    org: "databayt",
    status: "soon",
    label: { en: "Grants writer", ar: "كاتب المنح" },
    rides: "funding",
    whom: [
      "Education-innovation funds",
      "Foundations that fund learning",
      "Development-bank and EU calls",
      "Government innovation funds",
      "Open-source funds",
      "Research grants with a university",
      "Climate and digital-inclusion calls",
    ],
    artifacts: ["proposal", "form-answers"],
    followUpDays: NUDGES,
  },
  {
    id: "programmes",
    org: "databayt",
    status: "soon",
    label: { en: "Programmes manager", ar: "مدير البرامج" },
    rides: "funding",
    whom: [
      "Accelerators",
      "Incubators and innovation hubs",
      "Venture studios",
      "Corporate innovation programmes",
      "Government startup programmes",
      "Founder fellowships",
      "Demo days and pitch competitions",
    ],
    artifacts: ["pitch", "form-answers"],
    followUpDays: NUDGES,
  },
  {
    id: "investors",
    org: "databayt",
    status: "soon",
    label: { en: "Investor relations", ar: "علاقات المستثمرين" },
    rides: null,
    whom: [
      "Angels",
      "Diaspora angels",
      "Seed and education-technology funds",
      "Impact funds",
      "Development-finance institutions",
      "Revenue-based financing",
      "Strategic investors: telecom and education groups",
    ],
    artifacts: ["pitch"],
    followUpDays: NUDGES,
  },
  {
    id: "perks",
    org: "databayt",
    status: "soon",
    label: { en: "Perks manager", ar: "مدير المزايا" },
    rides: null,
    whom: [
      "Cloud credits",
      "AI-model startup programmes",
      "Developer-tool startup plans",
      "App-store and payment-platform programmes",
      "Nonprofit and education discounts",
      "Free hosting and network plans",
      "Startup-bank perks",
    ],
    artifacts: ["form-answers"],
    followUpDays: NUDGES,
  },
  {
    id: "press",
    org: "databayt",
    status: "soon",
    label: { en: "Press and stage", ar: "الإعلام والمنصّات" },
    rides: null,
    whom: [
      "Journalists on education and technology",
      "Podcasts",
      "Conference speaking calls",
      "Awards and competitions",
      "Newsletters",
      "Vendor case studies of how we use their platform",
      "Communities and meetups",
    ],
    artifacts: ["pitch", "form-answers"],
    followUpDays: NUDGES,
  },
  {
    id: "talent",
    org: "databayt",
    status: "soon",
    label: { en: "Talent scout", ar: "مستقطب المواهب" },
    rides: null,
    whom: [
      "Open-source contributors",
      "Interns",
      "Freelancers for a project",
      "Campus ambassadors",
      "Sales reps on commission",
      "Advisors and mentors",
      "Board members",
    ],
    artifacts: ["pitch"],
    followUpDays: NUDGES,
  },
  {
    id: "scout",
    org: "databayt",
    status: "soon",
    label: { en: "Opportunity scout", ar: "كشّاف الفرص" },
    rides: null,
    whom: [
      "CSR budgets of banks and telecoms",
      "Endowments (awqaf) and zakat funds for education",
      "Philanthropists who fund schools",
      "Embassy and cultural programmes",
      "Diaspora associations",
      "Hackathons and bounties",
      "Data and research partnerships; acquisition interest",
    ],
    artifacts: ["pitch", "proposal"],
    followUpDays: NUDGES,
  },
];

export function getRole(id: RoleId): RoleDef {
  const role = ROLES.find((r) => r.id === id);
  if (!role) throw new Error(`Unknown Databayt role: ${id}`);
  return role;
}
