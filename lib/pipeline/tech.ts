/**
 * Case-aware detection of named technologies (products, languages, platforms)
 * in prose. Concepts such as "microservices" or "observability" are not
 * products and are deliberately excluded: they cannot be "unsupported tools".
 *
 * Short or ambiguous names ("Go", "Spark", "Express", "Helm", "Epic") match
 * only in their capitalized form, so "go live" or "an epic" never counts.
 */
import { LEXICON } from "@/lib/ats/lexicon";

const CONCEPTS = new Set(
  [
    "REST APIs", "Microservices", "Event-Driven Architecture", "Distributed Systems", "API Design",
    "System Design", "Serverless", "Message Queues", "WebSockets", "OAuth", "JWT", "SAML", "OpenID Connect",
    "Responsive Design", "Accessibility", "Web Performance", "Micro Frontends", "CI/CD",
    "Infrastructure as Code", "Observability", "Site Reliability Engineering", "High Availability",
    "Scalability", "Disaster Recovery", "Load Balancing", "CDN", "ETL", "Data Modeling", "Data Warehousing",
    "Query Optimization", "Database Design", "Caching", "AI", "Machine Learning", "Deep Learning",
    "Feature Engineering", "Model Training", "NLP", "Computer Vision", "GPU Computing",
    "Inference Optimization", "Prompt Engineering", "MLOps", "SQL", "HTML", "CSS", "Bash", "Git",
    "Unit Testing", "Integration Testing", "End-to-End Testing", "TDD", "Code Review", "Performance Testing",
  ].map((s) => s.toLowerCase())
);

const SKIP_CATEGORIES = new Set(["Practices", "Security & Compliance", "Domain"]);
/** Domain standards that are specific, checkable claims. */
const DOMAIN_PRODUCTS = new Set(["fhir", "hl7", "epic", "cerner"]);

/** Aliases too generic to imply the product. */
const GENERIC_ALIASES = new Set([
  "js", "ts", "node", "containers", "containerization", "containerisation", "shell", "rest", "spring",
  "spring framework", "rails", "lambda", "torch", "gpu", "cuda", "elk", "inventory", "claims", "payments",
  "es6", "ecmascript", "mychart", "monitoring", "telemetry", "instrumentation", "unix", "cache",
]);

const CASE_SENSITIVE = new Set([
  "Go", "Rust", "Swift", "Spark", "Express", "Flask", "Celery", "Helm", "Oracle", "Epic", "Ruby",
  "Scala", "Perl", "Kotlin", "Elixir", "Vite", "Redux", "Angular", "React", "Java", "Svelte", "Laravel",
  "Snowflake", "Airflow", "Cassandra", "Redis", "S3", "EC2", "Jest", "Cypress", "Playwright",
]);

interface TechMatcher {
  canonical: string;
  regex: RegExp;
}

function escape(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

let matchers: TechMatcher[] | null = null;

function buildMatchers(): TechMatcher[] {
  const out: TechMatcher[] = [];
  for (const entry of LEXICON) {
    const canonicalKey = entry.canonical.toLowerCase();
    if (CONCEPTS.has(canonicalKey)) continue;
    if (SKIP_CATEGORIES.has(entry.category) && !DOMAIN_PRODUCTS.has(canonicalKey)) continue;
    const forms = [entry.canonical, ...entry.aliases.filter((a) => !GENERIC_ALIASES.has(a.toLowerCase()))];
    const parts = forms
      .filter((f) => f.length >= 2)
      .sort((a, b) => b.length - a.length)
      .map((f) => escape(f).replace(/\\ /g, "[\\s-]?"));
    if (!parts.length) continue;
    const caseSensitive = CASE_SENSITIVE.has(entry.canonical) || entry.canonical.length <= 3;
    out.push({
      canonical: entry.canonical,
      regex: new RegExp(`(?<![A-Za-z0-9])(?:${parts.join("|")})(?![A-Za-z0-9])`, caseSensitive ? "" : "i"),
    });
  }
  return out;
}

/** Canonical names of the products/languages mentioned in the text. */
export function technologiesIn(text: string): Set<string> {
  matchers ||= buildMatchers();
  const found = new Set<string>();
  const source = String(text || "");
  for (const m of matchers) {
    if (m.regex.test(source)) found.add(m.canonical);
  }
  // "Node.js" contains "Node" and ".js" — never also report JavaScript for it.
  if (found.has("Node.js") && !/\bJavaScript\b/i.test(source)) found.delete("JavaScript");
  if (found.has("AWS Lambda")) found.add("AWS");
  return found;
}

/** Capitalized concept phrases used mid-sentence — a keyword-insertion tell. */
export function capitalizedConceptsMidSentence(text: string): string[] {
  const out: string[] = [];
  const conceptCanonicals = LEXICON.filter(
    (e) => CONCEPTS.has(e.canonical.toLowerCase()) || e.category === "Practices"
  )
    .map((e) => e.canonical)
    // Acronyms and single short words are written in capitals legitimately.
    .filter((c) => /\s/.test(c) && /[A-Z].*\s+[A-Z]/.test(c));
  for (const concept of conceptCanonicals) {
    const re = new RegExp(`(?<=\\S\\s+)${escape(concept)}\\b`);
    if (re.test(text)) out.push(concept);
  }
  return out;
}
