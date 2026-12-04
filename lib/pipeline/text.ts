/**
 * Text utilities that are safe for technical prose.
 *
 * The previous generator split sentences with `[^.!?]+[.!?]+`, which cut
 * "Node.js", "Next.js", "ASP.NET", "99.9%" and "e.g." in half and then
 * dropped or re-punctuated the fragments. Everything here protects dotted
 * tokens before looking for sentence boundaries.
 */

/** Dotted tokens that must never be treated as a sentence boundary. */
const DOTTED_TOKEN =
  /\b(?:[A-Za-z][A-Za-z0-9]*\.(?:js|ts|NET|net|io|ai|py|rb|go|sh|md|json|yaml|yml|txt|com|org|dev|app)\b|\.NET\b|ASP\.NET\b|(?:e\.g|i\.e|etc|vs|approx|incl|U\.S|Inc|Ltd|Corp|Jr|Sr|Dr|Mr|Ms|No)\.)/g;

const DECIMAL = /\d\.\d/g;

const PLACEHOLDER_CHAR = "\u0000";

function protect(text: string): string {
  return text
    .replace(/(^|[\s(/])\.(NET|js)\b/g, (_m, pre, word) => `${pre}${PLACEHOLDER_CHAR}${word}`)
    .replace(DOTTED_TOKEN, (m) => m.replace(/\./g, PLACEHOLDER_CHAR))
    .replace(DECIMAL, (m) => m.replace(".", PLACEHOLDER_CHAR));
}

function restore(text: string): string {
  return text.replace(new RegExp(PLACEHOLDER_CHAR, "g"), ".");
}

/** Splits prose into sentences without breaking Node.js, 99.9%, e.g., etc. */
export function splitSentences(text: string): string[] {
  const protectedText = protect(String(text || "").replace(/\s+/g, " ").trim());
  if (!protectedText) return [];
  // Split only at terminal punctuation followed by whitespace, so no text can
  // ever be dropped (the old match-based splitter lost everything before an
  // unprotected dot).
  return protectedText
    .split(/(?<=[.!?])\s+/)
    .map((part) => restore(part).trim())
    .filter(Boolean);
}

/** Adds a final period unless the text already ends in terminal punctuation. */
export function ensureTerminalPeriod(text: string): string {
  const trimmed = String(text || "").trim();
  if (!trimmed) return trimmed;
  if (/[.!?]$/.test(trimmed)) {
    // "Node.js." is fine; but "Node.js" alone ends in "s" so it gets a period
    // below. A bare trailing ".js"/".NET" is a token, not punctuation.
    return trimmed;
  }
  return `${trimmed}.`;
}

export function wordCount(text: string): number {
  return String(text || "").trim().split(/\s+/).filter(Boolean).length;
}

/** British spellings models drift into; resumes here target US employers. */
const US_SPELLINGS: Array<[RegExp, string]> = [
  [
    /\b(optimi|standardi|moderni|synchroni|prioriti|utili|organi|centrali|customi|normali|minimi|maximi|stabili|initiali|containeri|authori|recogni|summari|visuali|categori|operationali|productioni|parallelli|serialli|tokeni|virtuali|finali)s(e|ed|es|ing|ation|ations|er|ers)\b/gi,
    "$1z$2",
  ],
  [/\bbehaviour(s?)\b/gi, "behavior$1"],
  [/\bcolour(s?)\b/gi, "color$1"],
  [/\bneighbour(s?)\b/gi, "neighbor$1"],
  [/\bcatalogue(s?)\b/gi, "catalog$1"],
  [/\bmodelling\b/gi, "modeling"],
  [/\blabelled\b/gi, "labeled"],
  [/\bcancelled\b/gi, "canceled"],
  [/\bcentre(s?)\b/gi, "center$1"],
  [/\banalys(e|ed|es|ing)\b/gi, "analyz$1"],
  [/\bdefence\b/gi, "defense"],
  [/\blicence(s?)\b/gi, "license$1"],
];

export function toUsSpelling(text: string): string {
  return US_SPELLINGS.reduce(
    (out, [pattern, replacement]) =>
      out.replace(pattern, (match, ...groups) => {
        const replaced = replacement.replace(/\$(\d)/g, (_, n) => groups[Number(n) - 1] ?? "");
        return match[0] === match[0].toUpperCase()
          ? replaced[0].toUpperCase() + replaced.slice(1)
          : replaced;
      }),
    text
  );
}

/**
 * Normalizes punctuation and spacing without touching meaning.
 * Never removes content; drafting notes are detected and reported elsewhere,
 * because silently stripping "[verify]" would keep the unsupported claim.
 */
export function normalizeProse(text: string): string {
  return toUsSpelling(
    String(text || "")
      .replace(/[‘’]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/ /g, " ")
      // "Node. js" / "Next .js" / "ASP. NET" — repair split technology names.
      .replace(/\b([A-Za-z]+)\s*\.\s+(js|ts|NET)\b/g, "$1.$2")
      .replace(/\b([A-Za-z]+)\s+\.(js|ts|NET)\b/g, "$1.$2")
      .replace(/\s{2,}/g, " ")
      .replace(/\s+([,;:])/g, "$1")
      .replace(/\s+\.(?=\s|$)/g, ".")
      .trim()
  );
}

/** Text that must never reach an application-ready resume. */
export const DRAFTING_MARKERS: RegExp[] = [
  /\[[^\]]*\]/, // [verify], [add metric], [X]
  /\{\{?[^}]*\}?\}/, // {{metric}}
  /<[^>]{1,40}>/, // <metric>
  /\b(?:TODO|TBD|FIXME|XXX|lorem ipsum)\b/i,
  /\b(?:add|insert|include) (?:a |the )?(?:metric|number|figure|percentage)\b/i,
  /\b(?:placeholder|verify this|to be confirmed|needs? confirmation)\b/i,
  /\bX{1,3}%|\bN%|\b[XN]\+? (?:years|users|customers|requests)\b/,
  /\(\s*(?:e\.g\.|example|optional)[^)]*\)/i,
  /\b(?:the|this) (?:job description|posting|JD)\b/i,
  /\bthis (?:draft|resume|profile|version)\b/i,
  /\b(?:the|this) (?:candidate|user)(?:'s)?\b/i,
  /\b(?:requires?|needs?|pending|awaiting|subject to)\s+(?:candidate\s+|user\s+)?(?:verification|confirmation|review)\b/i,
  /\bconfirm (?:the|this|whether|if|that)\b/i,
  /\b(?:proposed|suggested|hypothetical) (?:experience|claims?|bullets?|achievements?)\b/i,
  /\bthe profile (?:did|does) not\b/i,
  /\b(?:ATS|keyword)s? (?:match|optimization|coverage)\b/i,
  /\bas an AI\b/i,
];

export function findDraftingMarker(text: string): string | null {
  for (const pattern of DRAFTING_MARKERS) {
    const match = String(text || "").match(pattern);
    if (match) return match[0];
  }
  return null;
}

/** Lowercased content words, for similarity checks. */
const STOPWORDS = new Set(
  "a an the and or of to for in on at by with from into via using across over under that which this these those as is are was were be been it its their our we they so such than then more most less fewer per each all any both while when where who whom whose".split(
    " "
  )
);

export function contentTokens(text: string): string[] {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9+#./ -]+/g, " ")
    .split(/[\s/-]+/)
    .map((t) => t.replace(/^[.]+|[.]+$/g, ""))
    .filter((t) => t.length > 2 && !STOPWORDS.has(t));
}

/** Jaccard similarity of content-token sets. */
export function jaccard(a: string, b: string): number {
  const sa = new Set(contentTokens(a));
  const sb = new Set(contentTokens(b));
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  sa.forEach((t) => {
    if (sb.has(t)) inter += 1;
  });
  return inter / (sa.size + sb.size - inter);
}

/** Word n-grams, used to detect JD lines copied into bullets. */
export function ngrams(text: string, n: number): Set<string> {
  const words = String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9+#. ]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  const out = new Set<string>();
  for (let i = 0; i + n <= words.length; i++) out.add(words.slice(i, i + n).join(" "));
  return out;
}

/** Numbers that read as measurements: 23%, 3M, 1,200, 40ms, 2x, $1.2M, 99.9%. */
const NUMBER_TOKEN =
  /(?:\$\s?)?\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\s?(?:[kKmMbB]\b|%|ms\b|s\b|x\b)?|(?:\$\s?)?\b\d+(?:\.\d+)?\s?(?:%|[kKmMbB]\b|ms\b|s\b|x\b|\+)?/g;

export interface NumericClaim {
  raw: string;
  value: number;
  unit: string;
}

/** Extracts numeric claims, ignoring years like 2019 and version numbers. */
export function extractNumbers(text: string): NumericClaim[] {
  const out: NumericClaim[] = [];
  const source = String(text || "")
    // Version numbers and tech names with digits are not claims.
    .replace(/\b24\/7\b/g, " ")
    .replace(/\b(?:OAuth|HTTP|HTTP\/|TLS|SAML|WCAG|Python|Java|ES|IPv|Vue|Angular|React|Next\.js|Node\.js|PHP|C\+\+|PostgreSQL|MySQL|Redis|Kafka|iOS|Android|Ubuntu|Windows|S3|EC2|K8s|L[1-7]|P[0-9]|IL|SOC|ISO|PCI|GPT|H\.)\s?\d+(?:\.\d+)*/gi, " ")
    .replace(/\bv?\d+\.\d+\.\d+\b/g, " ");
  for (const match of source.matchAll(NUMBER_TOKEN)) {
    const raw = match[0].trim();
    const digits = raw.replace(/[^0-9.]/g, "");
    if (!digits) continue;
    const value = Number(digits.replace(/,/g, ""));
    if (!Number.isFinite(value)) continue;
    const unit = raw.replace(/[$\d.,\s]/g, "").toLowerCase() + (raw.includes("$") ? "$" : "");
    // A four-digit year is a date, not a metric.
    if (!unit && value >= 1990 && value <= 2100 && /^\d{4}$/.test(digits)) continue;
    // Bare small integers ("two", "3 services") are counts; keep them since
    // invented counts are also claims, but skip 0 and 1.
    if (!unit && value <= 1) continue;
    out.push({ raw, value, unit });
  }
  return out;
}

export function normalizeForCompare(text: string): string {
  return String(text || "")
    .toLowerCase()
    .replace(/[‐-―−]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/ﬁ/g, "fi")
    .replace(/ﬂ/g, "fl")
    .replace(/\s+/g, "")
    .replace(/[^a-z0-9%$+#]/g, "");
}
