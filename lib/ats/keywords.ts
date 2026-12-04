import { LEXICON, NOISE_PHRASES, SkillCategory } from "./lexicon";

export type KeywordPriority = "required" | "preferred";

export interface JdKeyword {
  /** Display form, used verbatim in the Skills section. */
  term: string;
  /** Every surface form that counts as a match for this keyword. */
  aliases: string[];
  priority: KeywordPriority;
  category: SkillCategory;
  /** How often the JD mentions it — a crude but effective importance signal. */
  occurrences: number;
}

export interface JdAnalysis {
  /** The title the JD advertises, used for title mirroring. */
  title: string | null;
  /** healthcare | fintech | ecommerce | null — drives the industry vocabulary. */
  domain: DomainTag | null;
  keywords: JdKeyword[];
  required: JdKeyword[];
  preferred: JdKeyword[];
}

export type DomainTag = "healthcare" | "fintech" | "ecommerce";

/** Normalise text for matching: lowercase, collapse separators, keep + # . / -. */
export function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .replace(/[‘’“”]/g, "'")
    .replace(/[^a-z0-9+#./\- ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Escape a surface form for use inside a RegExp. */
function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Builds a matcher that only fires on token boundaries, so "Go" does not match
 * "Google" and "R" does not match "React". Leading/trailing boundaries use a
 * lookaround on non-word characters rather than \b, because \b misbehaves for
 * terms that start or end with symbols (".NET", "C++", "CI/CD").
 */
export function buildTermMatcher(aliases: string[]): RegExp {
  const parts = aliases
    .map((alias) => normalizeForMatch(alias))
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map(escapeRegex);
  if (parts.length === 0) return /$a^/;
  return new RegExp(`(?<![a-z0-9])(?:${parts.join("|")})(?![a-z0-9])`, "g");
}

const SECTION_PREFERRED =
  /(preferred|nice[\s-]?to[\s-]?have|bonus|plus(?:es)?|desired|good to have|advantageous|we'?d love|extra credit)/i;
const SECTION_REQUIRED =
  /(requirement|required|must[\s-]?have|qualification|what you'?ll need|what we'?re looking for|minimum|basic qualification|you have|responsibilit)/i;

/**
 * Splits a JD into segments tagged required vs preferred.
 *
 * A heading flips the mode for everything beneath it until the next heading.
 * Text before any heading is treated as required, since the opening of a JD is
 * usually the role summary and carries the core stack.
 */
function segmentByPriority(jd: string): Array<{ text: string; priority: KeywordPriority }> {
  const lines = jd.split(/\r?\n/);
  const segments: Array<{ text: string; priority: KeywordPriority }> = [];
  let mode: KeywordPriority = "required";
  let buffer: string[] = [];

  const flush = () => {
    if (buffer.length) {
      segments.push({ text: buffer.join("\n"), priority: mode });
      buffer = [];
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();
    // A heading is a short line — bullets that merely contain "preferred"
    // ("5+ years preferred") must not flip the whole section.
    const isHeadingLike = trimmed.length > 0 && trimmed.length <= 80;
    if (isHeadingLike && SECTION_PREFERRED.test(trimmed)) {
      flush();
      mode = "preferred";
      buffer.push(trimmed);
      continue;
    }
    if (isHeadingLike && SECTION_REQUIRED.test(trimmed)) {
      flush();
      mode = "required";
      buffer.push(trimmed);
      continue;
    }
    buffer.push(line);
  }
  flush();
  return segments;
}

const TITLE_PATTERNS: RegExp[] = [
  /^(?:job\s*)?title\s*[:\-]\s*(.+)$/im,
  /^position\s*[:\-]\s*(.+)$/im,
  /^role\s*[:\-]\s*(.+)$/im,
  /\bhiring (?:a|an)\s+([A-Z][^.,\n]{3,60})/,
  /\blooking for (?:a|an)\s+([A-Z][^.,\n]{3,60})/,
];

const TITLE_CORE =
  /\b(?:senior|staff|principal|lead|sr\.?|junior|jr\.?)?\s*(?:software|backend|back-end|frontend|front-end|full[\s-]?stack|platform|data|cloud|devops|site reliability|machine learning|ml|ai|security|mobile|systems?)?\s*(?:engineer|developer|architect|scientist|analyst|manager)\b/i;

/** Best-effort extraction of the advertised job title. */
export function extractJobTitle(jd: string): string | null {
  for (const pattern of TITLE_PATTERNS) {
    const match = jd.match(pattern);
    const value = match?.[1]?.trim();
    if (value && value.length <= 80) {
      const cleaned = value.replace(/[.;:]+$/, "").trim();
      if (cleaned) return cleaned;
    }
  }
  // Fall back to the first line that reads like a title.
  for (const line of jd.split(/\r?\n/).slice(0, 25)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.length > 70) continue;
    const match = trimmed.match(TITLE_CORE);
    if (match && match[0].trim().length > 5) {
      return trimmed.replace(/[.;:]+$/, "").trim();
    }
  }
  return null;
}

const DOMAIN_SIGNALS: Record<DomainTag, RegExp> = {
  healthcare:
    /\b(healthcare|health care|clinical|patient|ehr|emr|fhir|hl7|hipaa|provider|payer|telehealth|medical|hospital|care team|life sciences)\b/gi,
  fintech:
    /\b(fintech|payments?|banking|ledger|transaction|pci|kyc|aml|lending|trading|financial|wallet|settlement|underwriting)\b/gi,
  ecommerce:
    /\b(e-?commerce|retail|checkout|cart|catalog|merchandis|storefront|order management|fulfillment|marketplace|shopper)\b/gi,
};

/**
 * Picks the industry whose vocabulary the JD leans on most, if any.
 *
 * Deliberately conservative. Mislabelling the domain injects a whole industry's
 * vocabulary into the resume, which dilutes the keywords that actually matter
 * and reads as off-topic — worse than having no industry slant at all. So a
 * domain must clear both a volume bar and a variety bar: a communications firm
 * that says "medical" three times is not a healthcare employer, whereas a JD
 * that says healthcare, patient, HIPAA and clinical is.
 */
export function detectDomain(jd: string): DomainTag | null {
  let best: DomainTag | null = null;
  let bestCount = 0;

  for (const [domain, pattern] of Object.entries(DOMAIN_SIGNALS) as Array<
    [DomainTag, RegExp]
  >) {
    const hits = jd.match(pattern) || [];
    const distinct = new Set(hits.map((hit) => hit.toLowerCase()));
    if (hits.length < 4 || distinct.size < 2) continue;
    if (hits.length > bestCount) {
      bestCount = hits.length;
      best = domain;
    }
  }

  return best;
}

/**
 * Finds capitalised or symbol-bearing terms the lexicon does not know about —
 * niche tools ("Temporal", "Snowplow"), in-house platforms, new frameworks.
 * These are exactly the keywords a hand-maintained list always misses.
 */
function extractUnknownTerms(
  segments: Array<{ text: string; priority: KeywordPriority }>,
  known: Set<string>,
  excluded: Set<string>
): JdKeyword[] {
  const counts = new Map<string, { count: number; priority: KeywordPriority }>();

  for (const segment of segments) {
    // Proper-noun-ish tokens: TitleCase, ALLCAPS, or containing . / + #
    const candidates =
      segment.text.match(
        /\b[A-Z][a-zA-Z0-9]*(?:[.+#][a-zA-Z0-9]+)*\b|\b[A-Z]{2,6}\b|\b[a-zA-Z]+(?:\.[a-z]{2,4})\b/g
      ) || [];

    for (const raw of candidates) {
      const term = raw.trim();
      const lower = term.toLowerCase();
      if (term.length < 2 || term.length > 30) continue;
      if (known.has(lower)) continue;
      if (excluded.has(lower)) continue;
      if (NOISE_PHRASES.has(lower)) continue;
      if (GENERIC_WORDS.has(lower)) continue;
      // Require at least one signal that this is a technology, not prose:
      // ALLCAPS acronym, or an internal symbol, or a digit.
      const looksTechnical =
        /^[A-Z]{2,6}$/.test(term) || /[.+#]/.test(term) || /\d/.test(term);
      if (!looksTechnical) continue;

      const existing = counts.get(term);
      if (existing) {
        existing.count += 1;
        if (segment.priority === "required") existing.priority = "required";
      } else {
        counts.set(term, { count: 1, priority: segment.priority });
      }
    }
  }

  return Array.from(counts.entries())
    .filter(([, value]) => value.count >= 2) // one mention is usually noise
    .map(([term, value]) => ({
      term,
      aliases: [term],
      priority: value.priority,
      category: "Tools" as SkillCategory,
      occurrences: value.count,
    }));
}

/** Common English and HR words that survive the capitalisation filter. */
const GENERIC_WORDS = new Set(
  [
    "we", "you", "our", "the", "this", "that", "and", "for", "with", "from",
    "job", "role", "team", "teams", "work", "working", "year", "years",
    "company", "candidate", "candidates", "experience", "skills", "ability",
    "please", "apply", "benefits", "salary", "location", "remote", "hybrid",
    "onsite", "about", "what", "who", "how", "why", "will", "must", "should",
    "monday", "tuesday", "wednesday", "thursday", "friday", "january",
    "february", "march", "april", "may", "june", "july", "august",
    "september", "october", "november", "december", "usa", "us", "eu", "uk",
    "id", "hr", "ceo", "cto", "vp", "llc", "inc", "ltd", "eoe", "pto", "401k",
    "pr", "faq", "url", "pdf", "ok", "n/a", "etc",
  ].map((s) => s.toLowerCase())
);

/**
 * Splits every surface form of a matched lexicon entry into its word parts.
 *
 * Without this, the generic extractor re-reports fragments of terms already
 * counted — "CD" out of "CI/CD", "API" out of "API Design" — inflating the
 * keyword list with duplicates the model is then told are separate
 * requirements.
 */
function consumedWordParts(aliases: string[]): string[] {
  return aliases
    .flatMap((alias) => alias.toLowerCase().split(/[^a-z0-9]+/))
    .filter((part) => part.length >= 2);
}

/**
 * Extracts the ATS-relevant keywords from a job description.
 *
 * Deterministic on purpose: the model is asked to *use* these keywords, and a
 * separate pass verifies it did. Leaving extraction to the model as well would
 * mean nothing independent ever checks the result.
 */
export function analyzeJobDescription(
  jd: string,
  options: { excludeTerms?: string[] } = {}
): JdAnalysis {
  const segments = segmentByPriority(jd);
  const found = new Map<string, JdKeyword>();
  const knownSurfaceForms = new Set<string>();

  // The employer's own name is not a skill. It is usually the most repeated
  // capitalised token in a JD, so without this it reliably lands in the
  // required list.
  const excluded = new Set<string>();
  for (const term of options.excludeTerms || []) {
    for (const part of term.toLowerCase().split(/[^a-z0-9]+/)) {
      if (part.length >= 2) excluded.add(part);
    }
  }

  for (const entry of LEXICON) {
    const aliases = [entry.canonical, ...entry.aliases];
    aliases.forEach((alias) => knownSurfaceForms.add(alias.toLowerCase()));

    const matcher = buildTermMatcher(aliases);
    let occurrences = 0;
    let priority: KeywordPriority = "preferred";
    let seenAnywhere = false;

    for (const segment of segments) {
      const haystack = normalizeForMatch(segment.text);
      const hits = haystack.match(matcher);
      if (!hits || hits.length === 0) continue;
      seenAnywhere = true;
      occurrences += hits.length;
      if (segment.priority === "required") priority = "required";
    }

    if (seenAnywhere) {
      found.set(entry.canonical, {
        term: entry.canonical,
        aliases,
        priority,
        category: entry.category,
        occurrences,
      });
      // Claim this entry's word parts so the generic pass below does not
      // re-report them as separate keywords.
      consumedWordParts(aliases).forEach((part) => knownSurfaceForms.add(part));
    }
  }

  for (const unknown of extractUnknownTerms(segments, knownSurfaceForms, excluded)) {
    if (!found.has(unknown.term)) found.set(unknown.term, unknown);
  }

  const keywords = Array.from(found.values()).sort((a, b) => {
    if (a.priority !== b.priority) return a.priority === "required" ? -1 : 1;
    return b.occurrences - a.occurrences;
  });

  return {
    title: extractJobTitle(jd),
    domain: detectDomain(jd),
    keywords,
    required: keywords.filter((k) => k.priority === "required"),
    preferred: keywords.filter((k) => k.priority === "preferred"),
  };
}
