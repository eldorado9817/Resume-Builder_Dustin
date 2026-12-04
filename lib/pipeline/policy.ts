/**
 * Evidence policy: what may be claimed, where, and when.
 */
import type { YearMonth } from "./candidate";

/**
 * Earliest month a technology was realistically usable in production work.
 * A role that ended before this date cannot claim it. Conservative on purpose.
 */
export const TECH_AVAILABLE_FROM: Array<{ pattern: RegExp; from: YearMonth; label: string }> = [
  { pattern: /\b(llms?|large language models?|gpt-?\d|chatgpt|openai api|claude|anthropic|gemini|prompt engineering|rag|retrieval[- ]augmented|ai agents?|agentic|langchain|llamaindex|vector (?:db|database|store|search)s?|pinecone|weaviate|pgvector|llm evaluation|evals?)\b/i, from: { year: 2022, month: 11 }, label: "LLM tooling" },
  { pattern: /\b(mcp|model context protocol)\b/i, from: { year: 2024, month: 11 }, label: "Model Context Protocol" },
  { pattern: /\bbun\b/i, from: { year: 2022, month: 7 }, label: "Bun" },
  { pattern: /\bdeno\b/i, from: { year: 2020, month: 5 }, label: "Deno" },
  { pattern: /\bgithub actions\b/i, from: { year: 2019, month: 11 }, label: "GitHub Actions" },
  { pattern: /\bopentelemetry\b/i, from: { year: 2019, month: 5 }, label: "OpenTelemetry" },
  { pattern: /\bbackstage\b/i, from: { year: 2020, month: 3 }, label: "Backstage" },
  { pattern: /\b(next\.js app router|server components|react server components)\b/i, from: { year: 2023, month: 5 }, label: "React Server Components" },
  { pattern: /\btailwind\b/i, from: { year: 2019, month: 5 }, label: "Tailwind CSS" },
  { pattern: /\bvite\b/i, from: { year: 2020, month: 4 }, label: "Vite" },
  { pattern: /\b(aws cdk|cdk)\b/i, from: { year: 2019, month: 7 }, label: "AWS CDK" },
  { pattern: /\bplaywright\b/i, from: { year: 2020, month: 1 }, label: "Playwright" },
  { pattern: /\bargo ?cd\b/i, from: { year: 2018, month: 6 }, label: "Argo CD" },
  { pattern: /\b(eventbridge|event bridge)\b/i, from: { year: 2019, month: 7 }, label: "Amazon EventBridge" },
  { pattern: /\bfastapi\b/i, from: { year: 2019, month: 1 }, label: "FastAPI" },
  { pattern: /\bremix\b/i, from: { year: 2021, month: 11 }, label: "Remix" },
  { pattern: /\b(tRPC)\b/i, from: { year: 2021, month: 1 }, label: "tRPC" },
];

export function techAvailabilityViolation(text: string, roleEnd: YearMonth): string | null {
  for (const entry of TECH_AVAILABLE_FROM) {
    if (!entry.pattern.test(text)) continue;
    const endIdx = roleEnd.year * 12 + roleEnd.month;
    const fromIdx = entry.from.year * 12 + entry.from.month;
    if (endIdx < fromIdx) return entry.label;
  }
  return null;
}

/**
 * Specialized or eligibility qualifications. These are never inferred: they may
 * appear in the resume only when the candidate's own data contains them.
 */
export const SPECIALIZED_TERMS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\bgovcloud\b/i, label: "AWS GovCloud" },
  { pattern: /\bfedramp\b/i, label: "FedRAMP" },
  { pattern: /\b(?:il[2456]|impact level [2456])\b/i, label: "DoD Impact Level" },
  { pattern: /\bstigs?\b/i, label: "STIG" },
  { pattern: /\bATO\b|\bauthority to operate\b/i, label: "ATO" },
  { pattern: /\bnist(?: sp)? ?800-?\d+|\bnist\b/i, label: "NIST controls" },
  { pattern: /\bcmmc\b/i, label: "CMMC" },
  { pattern: /\b(?:security clearance|secret clearance|top secret|ts\/sci|public trust|polygraph)\b/i, label: "security clearance" },
  { pattern: /\bitar\b/i, label: "ITAR" },
  { pattern: /\bsoc ?2 (?:type (?:i|ii|1|2) )?(?:audit|report|certification)/i, label: "SOC 2 audit" },
  { pattern: /\bhitrust\b/i, label: "HITRUST" },
  { pattern: /\bpci[- ]dss (?:audit|certification|level)/i, label: "PCI DSS audit" },
  { pattern: /\b(?:aws|azure|gcp|google cloud|kubernetes|cka|ckad|cissp|pmp|comptia)\b[^.]{0,30}\bcertifi(?:ed|cation)\b/i, label: "professional certification" },
  { pattern: /\b(?:master'?s|ph\.?d|doctorate)\b/i, label: "advanced degree" },
];

export function specializedTermsIn(text: string): string[] {
  return SPECIALIZED_TERMS.filter((t) => t.pattern.test(text)).map((t) => t.label);
}

/** Leadership claims that need a senior-or-above title. */
export const LEADERSHIP_CLAIM =
  /\b(led|lead|leading|mentored|mentoring|managed|managing|headed|directed|owned the (?:roadmap|strategy)|set (?:the )?(?:technical )?(?:direction|strategy|standards)|drove (?:the )?(?:strategy|roadmap|org)|hired|built and led|supervised|architected)\b/i;

/** Words that make bullets read as generated or padded. */
export const BUZZWORDS =
  /\b(leveraged|leveraging|utilized|utilizing|utilize|spearheaded|robust|seamless(?:ly)?|cutting[- ]edge|world[- ]class|best[- ]in[- ]class|synerg\w*|game[- ]chang\w*|state[- ]of[- ]the[- ]art|paradigm|holistic|dynamic|innovative solutions?|various|numerous|myriad|plethora)\b/gi;

export const WEAK_OPENERS =
  /^(helped|assisted|participated|supported|worked on|collaborated|contributed|responsible for|tasked with|involved in|was|were)\b/i;
