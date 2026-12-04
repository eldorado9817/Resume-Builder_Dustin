/**
 * Local JD preparation: normalize, strip job-board/recruiting metadata, and
 * collect deterministic signals (preliminary keywords, duty lines, eligibility
 * gates, years required) that later stages check the AI's reading against.
 */
import { analyzeJobDescription, JdAnalysis } from "@/lib/ats/keywords";
import { extractDuties } from "@/lib/ats/responsibilities";

/** Whole lines that are job-board UI or recruiting boilerplate. */
const METADATA_LINE: RegExp[] = [
  /^\d{1,3}%$/,
  /^(?:strong|good|fair|weak|great)\s+match$/i,
  /^(?:experience level|skill|skills match|industry exp\.?|match score)$/i,
  /insider connection/i,
  /email credits?/i,
  /discover valuable connections/i,
  /get \d+x more responses/i,
  /^beyond your network$/i,
  /^from your (?:previous company|school)$/i,
  /^find any email$/i,
  /^represents the skills you have$/i,
  /find out how your skills align/i,
  /click on the tags to select/i,
  /^(?:company[-_\s]*)?logo$/i,
  /^(?:apply|apply now|save|share|easy apply|report this job)$/i,
  /^\d+\s*(?:minutes?|hours?|days?|weeks?|months?)\s+ago$/i,
  /^(?:be an early applicant|less than \d+ applicants|\d+\s+applicants?)$/i,
  /^posted (?:by agency|\d+)/i,
  /^upgrade to/i,
  /^(?:ai tools|check|turbo)$/i,
  /^[▶️🔗👩‍💻⁠​\s]*(?:brief overview|explore our|browse our)\b/iu,
  /^date:\s/i,
];

/** Section headings whose bodies carry no engineering requirements. */
const BOILERPLATE_HEADING =
  /^(?:benefits|perks|perks (?:&|and) benefits|what we offer|compensation|salary|pay range|equal (?:employment )?opportunity|eeo|eeo statement|how to apply|our values|privacy notice|accommodations?|why join us\??|life at)\b/i;

const SECTION_HEADING_LIKE = /^[A-Z][^.!?]{0,70}:?$/;

export interface EligibilityGate {
  id: string;
  kind: "clearance" | "citizenship" | "govcloud" | "fedramp" | "license" | "degree" | "location" | "other";
  text: string;
}

export interface PreparedJd {
  /** Normalized text with metadata removed; sent to AI call 1. */
  text: string;
  removedLines: string[];
  analysis: JdAnalysis;
  duties: { responsibilities: string[]; requirements: string[] };
  gates: EligibilityGate[];
  /** "7+ years" etc. — the largest years-of-experience requirement found. */
  yearsRequired: number | null;
  /** Deterministic seniority hint from the text, used to sanity-check AI call 1. */
  seniorityHint: string | null;
}

const GATE_PATTERNS: Array<{ kind: EligibilityGate["kind"]; pattern: RegExp }> = [
  { kind: "clearance", pattern: /[^.\n]*\b(?:security clearance|secret clearance|top secret|ts\/sci|public trust|polygraph|clearance required|ability to obtain (?:a )?clearance)\b[^.\n]*/i },
  { kind: "citizenship", pattern: /[^.\n]*\b(?:u\.?s\.? citizen(?:ship)?|green card|permanent resident|us person|itar|export control)\b[^.\n]*/i },
  { kind: "govcloud", pattern: /[^.\n]*\b(?:govcloud|il[2456]\b|impact level [2456])[^.\n]*/i },
  { kind: "fedramp", pattern: /[^.\n]*\b(?:fedramp|cmmc|nist 800-53|nist 800-171|stig|ato\b|authority to operate)[^.\n]*/i },
  { kind: "license", pattern: /[^.\n]*\b(?:must hold|active)\b[^.\n]*\b(?:license|licensure|certification)\b[^.\n]*/i },
];

export function prepareJd(raw: string, options: { excludeTerms?: string[] } = {}): PreparedJd {
  const removedLines: string[] = [];
  const kept: string[] = [];
  let skipping = false;

  const lines = String(raw || "")
    .replace(/\r\n?/g, "\n")
    .replace(/[  ​⁠]/g, " ")
    .split("\n");

  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+/g, " ").trim();
    if (!line) {
      if (kept.length && kept[kept.length - 1] !== "") kept.push("");
      continue;
    }
    const bare = line.replace(/^[^\p{L}\p{N}]+/u, "").trim();

    if (SECTION_HEADING_LIKE.test(bare) && bare.length <= 60) {
      if (BOILERPLATE_HEADING.test(bare)) {
        skipping = true;
        removedLines.push(line);
        continue;
      }
      // Any other heading ends a skipped boilerplate section.
      if (skipping && /\b(responsibilit|requirement|qualification|you'?ll|you will|about the role|what you|skills|experience)\b/i.test(bare)) {
        skipping = false;
      }
    }
    if (skipping) {
      removedLines.push(line);
      continue;
    }
    if (METADATA_LINE.some((p) => p.test(bare)) || bare.length === 0) {
      removedLines.push(line);
      continue;
    }
    kept.push(line.replace(/^[,\s]+/, "").replace(/\s+\.$/, "."));
  }

  const text = kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const analysis = analyzeJobDescription(text, { excludeTerms: options.excludeTerms });
  const duties = extractDuties(text, 20);

  const gates: EligibilityGate[] = [];
  for (const { kind, pattern } of GATE_PATTERNS) {
    const match = text.match(pattern);
    if (match) gates.push({ id: `G${gates.length + 1}`, kind, text: match[0].trim().slice(0, 240) });
  }

  let yearsRequired: number | null = null;
  for (const m of text.matchAll(/\b(\d{1,2})\s*\+?\s*(?:or more\s+)?years?\b(?:\s+of)?(?:\s+\w+){0,4}\s+(?:experience|building|developing|in\b)/gi)) {
    const n = Number(m[1]);
    if (n > 0 && n < 30) yearsRequired = Math.max(yearsRequired ?? 0, n);
  }

  const head = text.split("\n").slice(0, 12).join(" ").toLowerCase();
  const levelText = `${head} ${text.toLowerCase().match(/\b(entry level|entry-level|new grad|junior|mid-level|senior|staff|principal|lead)\b/)?.[0] ?? ""}`;
  const seniorityHint =
    /\bprincipal\b/.test(levelText) ? "principal"
    : /\bstaff\b/.test(levelText) ? "staff"
    : /\b(senior|sr\.?|lead)\b/.test(levelText) ? "senior"
    : /\b(entry level|entry-level|new grad|junior|jr\.?|graduate)\b/.test(levelText) ? "entry"
    : null;

  return { text, removedLines, analysis, duties, gates, yearsRequired, seniorityHint };
}
