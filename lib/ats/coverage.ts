import { JdAnalysis, JdKeyword, buildTermMatcher, normalizeForMatch } from "./keywords";
import { MIN_TOTAL_HARD_SKILLS, STUB_CATEGORY_SIZE } from "./config";

export interface KeywordCoverage {
  term: string;
  priority: "required" | "preferred";
  category: string;
  inSummary: boolean;
  inSkills: boolean;
  inExperience: boolean;
  covered: boolean;
}

export interface AtsReport {
  /** 0-100. Weighted keyword match plus resume-hygiene checks. */
  score: number;
  keywordScore: number;
  hygieneScore: number;
  requiredCovered: number;
  requiredTotal: number;
  preferredCovered: number;
  preferredTotal: number;
  missingRequired: string[];
  missingPreferred: string[];
  /** Covered only by the Skills list, never evidenced in a bullet. */
  skillsOnly: string[];
  coverage: KeywordCoverage[];
  warnings: string[];
  jobTitle: string | null;
}

interface ResumeLike {
  name?: string;
  email?: string;
  phone?: string;
  location?: string;
  summary?: string;
  experience?: Array<{
    title?: string;
    company?: string;
    startDate?: string;
    endDate?: string;
    achievements?: string[];
  }>;
  hardSkills?: Record<string, string[]>;
  softSkills?: string[];
  education?: Array<{ degree?: string; school?: string; graduationDate?: string }>;
  certifications?: string[];
}

function skillsText(resume: ResumeLike): string {
  const hard = Object.entries(resume.hardSkills || {})
    .map(([category, list]) => `${category}: ${(list || []).join(", ")}`)
    .join("\n");
  const soft = (resume.softSkills || []).join(", ");
  const certs = (resume.certifications || []).join(", ");
  return [hard, soft, certs].filter(Boolean).join("\n");
}

function experienceText(resume: ResumeLike): string {
  return (resume.experience || [])
    .map((exp) =>
      [exp.title, exp.company, ...(exp.achievements || [])].filter(Boolean).join("\n")
    )
    .join("\n");
}

function matches(keyword: JdKeyword, haystack: string): boolean {
  if (!haystack) return false;
  const matcher = buildTermMatcher(keyword.aliases);
  return matcher.test(normalizeForMatch(haystack));
}

const DATE_SHAPE = /^(\d{1,2}\/\d{4}|present)$/i;

/**
 * Openers that describe proximity to work rather than ownership of it. The
 * prompt bans them, but models reach for "Collaborated" when asked to show
 * cross-functional work, so the result is checked rather than assumed.
 */
const WEAK_OPENERS = [
  "helped",
  "assisted",
  "participated",
  "supported",
  "worked on",
  "collaborated",
  "contributed",
  "responsible for",
  "tasked with",
];

function weakOpeners(resume: ResumeLike): string[] {
  const offenders: string[] = [];
  for (const exp of resume.experience || []) {
    for (const bullet of exp.achievements || []) {
      const text = String(bullet || "").trim().toLowerCase();
      if (WEAK_OPENERS.some((verb) => text.startsWith(verb))) {
        offenders.push(String(bullet).trim());
      }
    }
  }
  return offenders;
}

/**
 * Structural checks that real parsers (Workday, Taleo, Greenhouse) apply before
 * any keyword matching happens. A resume that fails these can score zero on
 * keywords it actually contains, because the parser never read the section.
 */
function hygiene(resume: ResumeLike): { score: number; warnings: string[] } {
  const warnings: string[] = [];
  let earned = 0;
  const checks = 10;

  if (resume.name && resume.name.trim()) earned += 1;
  else warnings.push("Missing name — parsers key the whole record off it.");

  if (resume.email && /\S+@\S+\.\S+/.test(resume.email)) earned += 1;
  else warnings.push("Missing or malformed email address.");

  if (resume.phone && resume.phone.replace(/\D/g, "").length >= 10) earned += 1;
  else warnings.push("Missing or malformed phone number.");

  if (resume.location && resume.location.trim()) earned += 1;
  else warnings.push("Missing location — many ATS filter candidates by city/state.");

  const summaryWords = (resume.summary || "").trim().split(/\s+/).filter(Boolean).length;
  if (summaryWords >= 40) earned += 1;
  else warnings.push("Summary is short; aim for 45-70 words.");

  const experience = resume.experience || [];
  if (experience.length >= 2) earned += 1;
  else warnings.push("Fewer than two roles listed.");

  const badDates = experience.filter(
    (exp) =>
      !DATE_SHAPE.test((exp.startDate || "").trim()) ||
      !DATE_SHAPE.test((exp.endDate || "").trim())
  );
  if (badDates.length === 0) earned += 1;
  else
    warnings.push(
      `${badDates.length} role(s) have dates outside MM/YYYY — parsers may drop the employment record.`
    );

  const bulletCount = experience.reduce(
    (total, exp) => total + (exp.achievements?.length || 0),
    0
  );
  if (bulletCount >= 12) earned += 1;
  else warnings.push("Fewer than 12 achievement bullets total; thin on evidence.");

  const categories = Object.entries(resume.hardSkills || {});
  const totalSkills = categories.reduce(
    (total, [, list]) => total + (Array.isArray(list) ? list.length : 0),
    0
  );
  const thinCategories = categories.filter(
    ([, list]) => Array.isArray(list) && list.length < STUB_CATEGORY_SIZE
  );
  if (totalSkills >= MIN_TOTAL_HARD_SKILLS && thinCategories.length === 0) {
    earned += 1;
  } else if (totalSkills < MIN_TOTAL_HARD_SKILLS) {
    warnings.push(
      `Skills section has ${totalSkills} entries; aim for ${MIN_TOTAL_HARD_SKILLS}+ so it covers the stack, not just the posting's wording.`
    );
  } else {
    warnings.push(
      `${thinCategories.length} skill categor${
        thinCategories.length === 1 ? "y has" : "ies have"
      } fewer than ${STUB_CATEGORY_SIZE} entries (${thinCategories
        .map(([name]) => name)
        .join(", ")}) — merge or fill them out.`
    );
  }

  const weak = weakOpeners(resume);
  if (weak.length === 0) earned += 1;
  else
    warnings.push(
      `${weak.length} bullet(s) open with a weak verb (e.g. "${weak[0]
        .split(/\s+/)
        .slice(0, 4)
        .join(" ")}…") — rewrite to lead with the result you owned.`
    );

  return { score: Math.round((earned / checks) * 100), warnings };
}

/**
 * Scores the generated resume against the JD.
 *
 * Weighting mirrors how applicant tracking systems and recruiter screens
 * actually behave: a required keyword is worth far more than a preferred one,
 * and a keyword backed by a bullet outranks one that only appears in a skills
 * list, because the skills list is what every candidate stuffs.
 */
export function scoreResume(resume: ResumeLike, jd: JdAnalysis): AtsReport {
  const summary = resume.summary || "";
  const skills = skillsText(resume);
  const experience = experienceText(resume);

  const coverage: KeywordCoverage[] = jd.keywords.map((keyword) => {
    const inSummary = matches(keyword, summary);
    const inSkills = matches(keyword, skills);
    const inExperience = matches(keyword, experience);
    return {
      term: keyword.term,
      priority: keyword.priority,
      category: keyword.category,
      inSummary,
      inSkills,
      inExperience,
      covered: inSummary || inSkills || inExperience,
    };
  });

  let earned = 0;
  let possible = 0;

  for (const item of coverage) {
    const weight = item.priority === "required" ? 3 : 1;
    possible += weight;
    if (!item.covered) continue;
    // Full weight only when a bullet or the summary backs the claim.
    const evidenced = item.inExperience || item.inSummary;
    earned += evidenced ? weight : weight * 0.6;
  }

  const keywordScore = possible > 0 ? Math.round((earned / possible) * 100) : 0;
  const { score: hygieneScore, warnings } = hygiene(resume);

  const requiredItems = coverage.filter((c) => c.priority === "required");
  const preferredItems = coverage.filter((c) => c.priority === "preferred");

  return {
    score: Math.round(keywordScore * 0.8 + hygieneScore * 0.2),
    keywordScore,
    hygieneScore,
    requiredCovered: requiredItems.filter((c) => c.covered).length,
    requiredTotal: requiredItems.length,
    preferredCovered: preferredItems.filter((c) => c.covered).length,
    preferredTotal: preferredItems.length,
    missingRequired: requiredItems.filter((c) => !c.covered).map((c) => c.term),
    missingPreferred: preferredItems.filter((c) => !c.covered).map((c) => c.term),
    skillsOnly: coverage
      .filter((c) => c.covered && c.inSkills && !c.inExperience && !c.inSummary)
      .map((c) => c.term),
    coverage,
    warnings,
    jobTitle: jd.title,
  };
}
