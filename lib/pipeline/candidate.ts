/**
 * Candidate facts derived from the profile — the only ground truth.
 *
 * Employers, official titles, dates and locations are copied verbatim into the
 * final resume; the model never sets them. Optional `highlights` and
 * `technologies` on a company are the candidate's own confirmed facts and are
 * the only source of confirmed metrics.
 */
import { extractNumbers } from "./text";

export interface ProfileCompany {
  title?: string;
  company?: string;
  startDate?: string;
  endDate?: string;
  location?: string;
  description?: string;
  /** Confirmed accomplishments or facts, one per line (optional). */
  highlights?: string[] | string;
  /** Technologies the candidate confirms using in this role (optional). */
  technologies?: string[] | string;
}

export interface ProfileData {
  default_resume?: {
    name?: string;
    email?: string;
    phone?: string;
    location?: string;
    linkedin?: string;
    education?: Array<{ degree?: string; school?: string; graduationDate?: string; gpa?: string }>;
    skills?: Record<string, string[]>;
    hardSkills?: Record<string, string[]>;
    certifications?: Array<string | { name?: string; title?: string }>;
    projects?: Array<{ name?: string; description?: string; technologies?: string[] }>;
  };
  company_1?: ProfileCompany | null;
  company_2?: ProfileCompany | null;
  company_3?: ProfileCompany | null;
}

export interface Employer {
  id: string; // E1, E2, E3 — most recent first
  title: string;
  company: string;
  startDate: string;
  endDate: string;
  location: string;
  description: string;
  highlights: string[];
  technologies: string[];
  start: YearMonth;
  end: YearMonth;
  level: SeniorityLevel;
}

export interface ConfirmedMetric {
  id: string; // M1...
  employerId: string;
  raw: string;
  value: number;
  unit: string;
  context: string; // the highlight it came from
}

export type SeniorityLevel =
  | "intern"
  | "entry"
  | "mid"
  | "senior"
  | "staff"
  | "principal"
  | "manager"
  | "director";

export const SENIORITY_ORDER: SeniorityLevel[] = [
  "intern",
  "entry",
  "mid",
  "senior",
  "staff",
  "principal",
  "manager",
  "director",
];

export interface CandidateFacts {
  name: string;
  email: string;
  phone: string;
  location: string;
  linkedin: string;
  employers: Employer[];
  education: Array<{ degree: string; school: string; graduationDate: string }>;
  certifications: string[];
  profileSkills: string[];
  confirmedMetrics: ConfirmedMetric[];
  /** Whole years of experience, overlapping roles counted once. */
  yearsOfExperience: number;
  /** Fractional years, for reporting. */
  exactYears: number;
  level: SeniorityLevel;
}

export interface YearMonth {
  year: number;
  month: number; // 1-12
}

function toList(value: string[] | string | undefined): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v || "").trim()).filter(Boolean);
  if (typeof value === "string") {
    return value
      .split(/\r?\n|;|,(?![^(]*\))/)
      .map((v) => v.replace(/^\s*[-*•]\s*/, "").trim())
      .filter(Boolean);
  }
  return [];
}

function toLines(value: string[] | string | undefined): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v || "").trim()).filter(Boolean);
  if (typeof value === "string") {
    return value
      .split(/\r?\n/)
      .map((v) => v.replace(/^\s*[-*•]\s*/, "").trim())
      .filter(Boolean);
  }
  return [];
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

/** Parses "03/2022", "2022-03", "Mar 2022", "2022" or "Present". */
export function parseYearMonth(value: string | undefined, now: Date = new Date()): YearMonth | null {
  const text = String(value || "").trim().toLowerCase();
  if (!text) return null;
  if (/^(present|current|now|today)$/.test(text)) {
    return { year: now.getFullYear(), month: now.getMonth() + 1 };
  }
  let m = text.match(/^(\d{1,2})\s*[/.-]\s*(\d{4})$/);
  if (m) return { year: Number(m[2]), month: Math.min(12, Math.max(1, Number(m[1]))) };
  m = text.match(/^(\d{4})\s*[/.-]\s*(\d{1,2})$/);
  if (m) return { year: Number(m[1]), month: Math.min(12, Math.max(1, Number(m[2]))) };
  m = text.match(/^([a-z]{3,9})\.?\s+(\d{4})$/);
  if (m) {
    const month = MONTHS[m[1].slice(0, 4)] ?? MONTHS[m[1].slice(0, 3)];
    if (month) return { year: Number(m[2]), month };
  }
  m = text.match(/^(\d{4})$/);
  if (m) return { year: Number(m[1]), month: 1 };
  return null;
}

function monthIndex(ym: YearMonth): number {
  return ym.year * 12 + (ym.month - 1);
}

/**
 * Total months worked, counting overlapping employment once.
 * Both endpoints are inclusive: 05/2018–09/2019 is 17 months.
 */
export function totalExperienceMonths(
  ranges: Array<{ start: YearMonth | null; end: YearMonth | null }>
): number {
  const intervals = ranges
    .filter((r): r is { start: YearMonth; end: YearMonth } => Boolean(r.start && r.end))
    .map((r) => [monthIndex(r.start), monthIndex(r.end)] as [number, number])
    .filter(([a, b]) => b >= a)
    .sort((a, b) => a[0] - b[0]);

  let total = 0;
  let current: [number, number] | null = null;
  for (const [start, end] of intervals) {
    if (!current) {
      current = [start, end];
    } else if (start <= current[1] + 1) {
      current[1] = Math.max(current[1], end);
    } else {
      total += current[1] - current[0] + 1;
      current = [start, end];
    }
  }
  if (current) total += current[1] - current[0] + 1;
  return total;
}

export function inferLevelFromTitle(title: string): SeniorityLevel {
  const t = title.toLowerCase();
  if (/\b(director|vp|head of)\b/.test(t)) return "director";
  if (/\b(engineering manager|manager)\b/.test(t)) return "manager";
  if (/\b(principal|distinguished|fellow)\b/.test(t)) return "principal";
  if (/\b(staff|architect)\b/.test(t)) return "staff";
  if (/\b(senior|sr\.?|lead)\b/.test(t)) return "senior";
  if (/\b(intern|internship|trainee)\b/.test(t)) return "intern";
  if (/\b(junior|jr\.?|associate|graduate|entry)\b/.test(t)) return "entry";
  return "mid";
}

export function buildCandidateFacts(profile: ProfileData | null | undefined, now: Date = new Date()): CandidateFacts {
  const defaults = profile?.default_resume || {};
  const companies = [profile?.company_1, profile?.company_2, profile?.company_3].filter(
    (c): c is ProfileCompany => Boolean(c && (c.company || c.title))
  );

  const employers: Employer[] = companies
    .map((c) => {
      const start = parseYearMonth(c.startDate, now);
      const end = parseYearMonth(c.endDate, now);
      const title = String(c.title || "").trim().replace(/\s+/g, " ");
      return {
        id: "",
        title,
        company: String(c.company || "").trim().replace(/\s+/g, " "),
        startDate: String(c.startDate || "").trim(),
        endDate: String(c.endDate || "").trim(),
        location: String(c.location || "").trim(),
        description: String(c.description || "").trim(),
        highlights: toLines(c.highlights),
        technologies: toList(c.technologies),
        start: start || { year: 1970, month: 1 },
        end: end || start || { year: 1970, month: 1 },
        level: inferLevelFromTitle(title),
      };
    })
    // Most recent first: by end date, then start date.
    .sort((a, b) => monthIndex(b.end) - monthIndex(a.end) || monthIndex(b.start) - monthIndex(a.start))
    .map((e, i) => ({ ...e, id: `E${i + 1}` }));

  const months = totalExperienceMonths(employers.map((e) => ({ start: e.start, end: e.end })));
  const exactYears = Math.round((months / 12) * 10) / 10;

  const confirmedMetrics: ConfirmedMetric[] = [];
  for (const employer of employers) {
    for (const highlight of employer.highlights) {
      for (const n of extractNumbers(highlight)) {
        confirmedMetrics.push({
          id: `M${confirmedMetrics.length + 1}`,
          employerId: employer.id,
          raw: n.raw,
          value: n.value,
          unit: n.unit,
          context: highlight,
        });
      }
    }
  }

  const skillMap = defaults.hardSkills || defaults.skills || {};
  const profileSkills = Object.values(skillMap)
    .flatMap((v) => (Array.isArray(v) ? v : []))
    .map((s) => String(s).trim())
    .filter(Boolean);

  const certifications = (defaults.certifications || [])
    .map((c) => (typeof c === "string" ? c : c?.name || c?.title || ""))
    .map((c) => String(c).trim())
    .filter(Boolean);

  const latest = employers[0];
  let level: SeniorityLevel = latest ? latest.level : "mid";
  // Years alone never promote above the official title, but a "mid" title
  // with very little experience reads as entry level.
  if (level === "mid" && exactYears < 2) level = "entry";

  return {
    name: String(defaults.name || "").trim(),
    email: String(defaults.email || "").trim(),
    phone: String(defaults.phone || "").trim(),
    location: String(defaults.location || "").trim(),
    linkedin: String(defaults.linkedin || "").trim(),
    employers,
    education: (defaults.education || [])
      .map((e) => ({
        degree: String(e.degree || "").trim(),
        school: String(e.school || "").trim(),
        graduationDate: String(e.graduationDate || "").trim(),
      }))
      .filter((e) => e.degree || e.school),
    certifications,
    profileSkills,
    confirmedMetrics,
    yearsOfExperience: Math.floor(months / 12),
    exactYears,
    level,
  };
}

export function formatYearMonth(ym: YearMonth): string {
  return `${String(ym.month).padStart(2, "0")}/${ym.year}`;
}

export function employerYears(e: Employer): number {
  return Math.round(((monthIndex(e.end) - monthIndex(e.start) + 1) / 12) * 10) / 10;
}
