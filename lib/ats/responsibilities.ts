import { JdAnalysis, JdKeyword } from "./keywords";
import { SkillCategory } from "./lexicon";

/**
 * Pulls the duties and requirements out of a job description as plain lines.
 *
 * Keywords alone tell the model which words to use; these lines tell it what
 * work the role actually involves, so generated bullets describe the job being
 * applied for rather than generic engineering.
 */

const RESPONSIBILITY_HEADING =
  /(responsibilit|what you'?ll do|what you will do|duties|day[\s-]to[\s-]day|the role|in this role|your impact|you will|key accountabilit|what you'?ll be doing|about the job)/i;
const REQUIREMENT_HEADING =
  /(requirement|qualification|what you'?ll need|what we'?re looking for|must[\s-]?have|you have|you bring|skills|experience|preferred|nice[\s-]?to[\s-]?have|bonus)/i;
const OTHER_HEADING =
  /(benefit|perks|compensation|salary|about us|about the company|who we are|equal opportunity|eeo|how to apply|location|why join)/i;

type Section = "responsibilities" | "requirements" | "other" | "intro";

const BULLET_PREFIX = /^\s*(?:[-*•●▪◦·–—]|\d+[.)])\s*/;

function isHeading(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 70) return false;
  if (BULLET_PREFIX.test(trimmed)) return false;
  if (/:$/.test(trimmed)) return true;
  // Un-bulleted duty lines are often short and unpunctuated too; only a few
  // words reads as a heading.
  return !/[.!?]$/.test(trimmed) && trimmed.split(/\s+/).length <= 6;
}

function cleanLine(line: string): string {
  return line.replace(BULLET_PREFIX, "").replace(/\s+/g, " ").trim();
}

export interface JdDuties {
  responsibilities: string[];
  requirements: string[];
}

export function extractDuties(jd: string, limit = 14): JdDuties {
  const responsibilities: string[] = [];
  const requirements: string[] = [];
  let section: Section = "intro";

  for (const raw of jd.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;

    if (isHeading(line)) {
      if (OTHER_HEADING.test(line)) section = "other";
      else if (RESPONSIBILITY_HEADING.test(line)) section = "responsibilities";
      else if (REQUIREMENT_HEADING.test(line)) section = "requirements";
      continue;
    }

    const text = cleanLine(line);
    // Too short to describe work, or too long to be one duty.
    if (text.length < 20 || text.length > 300) continue;

    if (section === "responsibilities") responsibilities.push(text);
    else if (section === "requirements") requirements.push(text);
  }

  // Postings without headings: fall back to bulleted lines that start with a
  // verb-like word, which are almost always duties.
  if (responsibilities.length === 0) {
    for (const raw of jd.split(/\r?\n/)) {
      if (!BULLET_PREFIX.test(raw)) continue;
      const text = cleanLine(raw);
      if (text.length >= 20 && text.length <= 300 && /^[A-Z][a-z]+\b/.test(text)) {
        responsibilities.push(text);
      }
    }
  }

  const dedupe = (lines: string[]) => Array.from(new Set(lines)).slice(0, limit);
  return {
    responsibilities: dedupe(responsibilities),
    requirements: dedupe(requirements),
  };
}

/** Categories that read as fundamentals of a discipline rather than its specialisms. */
const FOUNDATIONAL_CATEGORIES: ReadonlySet<SkillCategory> = new Set([
  "Languages",
  "Backend",
  "Frontend",
  "Data",
  "Testing & Quality",
  "Practices",
  "Tools",
]);

/**
 * Splits the JD keywords between roles.
 *
 * The most recent role carries every key skill. Older roles carry the
 * foundational subset — core languages, data stores, testing and practices —
 * so the career reads as a progression towards the target job rather than the
 * same job three times.
 */
export function splitSkillsByRole(analysis: JdAnalysis): {
  recent: string[];
  foundational: string[];
} {
  const byImportance = (a: JdKeyword, b: JdKeyword) => {
    if (a.priority !== b.priority) return a.priority === "required" ? -1 : 1;
    return b.occurrences - a.occurrences;
  };

  const ordered = [...analysis.keywords].sort(byImportance);
  const recent = ordered.map((k) => k.term);
  const foundational = ordered
    .filter((k) => FOUNDATIONAL_CATEGORIES.has(k.category as SkillCategory))
    .slice(0, 10)
    .map((k) => k.term);

  return { recent, foundational };
}
