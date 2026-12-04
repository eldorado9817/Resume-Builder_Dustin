import type { LlmClient, LlmResult } from "@/lib/pipeline/llm";
import { INTELLIGENCE_SYSTEM_PROMPT, REVIEW_SYSTEM_PROMPT, WRITER_SYSTEM_PROMPT } from "@/lib/pipeline/prompts";

type Step = "intelligence" | "writer" | "review";
type Reply = string | object | ((user: string) => string | object) | Error;

/** Scripted LLM: each step pops its next reply. Records every call. */
export function fakeLlm(script: Partial<Record<Step, Reply[]>>): LlmClient & { calls: Array<{ step: Step; user: string }> } {
  const queues: Record<Step, Reply[]> = {
    intelligence: [...(script.intelligence || [])],
    writer: [...(script.writer || [])],
    review: [...(script.review || [])],
  };
  const calls: Array<{ step: Step; user: string }> = [];
  return {
    provider: "openai",
    model: "fake-model",
    calls,
    async complete({ system, user }): Promise<LlmResult> {
      const step: Step =
        system === INTELLIGENCE_SYSTEM_PROMPT ? "intelligence" : system === WRITER_SYSTEM_PROMPT ? "writer" : system === REVIEW_SYSTEM_PROMPT ? "review" : (() => { throw new Error("unknown prompt"); })();
      calls.push({ step, user });
      const next = queues[step].length > 1 ? queues[step].shift()! : queues[step][0];
      if (next === undefined) throw new Error(`no scripted reply for ${step}`);
      const value = typeof next === "function" ? next(user) : next;
      if (value instanceof Error) throw value;
      const text = typeof value === "string" ? value : JSON.stringify(value);
      return {
        text,
        model: "fake-model",
        finishReason: "stop",
        usage: { inputTokens: Math.ceil((system.length + user.length) / 4), outputTokens: Math.ceil(text.length / 4), cacheReadTokens: 0, cacheWriteTokens: 0 },
      };
    },
  };
}

const rec = (over: Record<string, unknown>) => ({
  context: "",
  responsibilityIds: [],
  problem: "",
  implementation: "",
  technologies: [],
  decisions: "",
  ownership: "Owned the design and rollout",
  collaboration: "",
  outcome: "",
  measurementOpportunities: [],
  evidenceStatus: "hypothetical",
  evidenceBasis: "",
  scope: "individual",
  ...over,
});

export const INTEL = {
  role: {
    title: "Senior Software Engineer",
    primaryDiscipline: "full-stack",
    secondaryDisciplines: ["AI product engineering"],
    seniority: "senior",
    domain: "marketing analytics SaaS",
    businessContext: "AI-native creative analytics platform for performance marketers.",
    yearsRequired: 7,
  },
  businessObjectives: ["Ship AI-powered features customers use", "Keep the platform fast and reliable"],
  requirements: [
    { id: "R1", text: "Scope, design and ship features end to end and own the outcome", type: "responsibility", importance: "critical", priority: "required", category: "ownership", signals: ["end to end", "rebuilt", "owned"], alternativeGroup: null, gate: false },
    { id: "R2", text: "Build AI-powered features and the APIs that support them", type: "responsibility", importance: "critical", priority: "required", category: "ai", signals: ["LLM", "summarizer"], alternativeGroup: null, gate: false },
    { id: "R3", text: "Keep systems fast and reliable: integrations, data at scale, performance", type: "responsibility", importance: "high", priority: "required", category: "performance", signals: ["latency", "cache", "index", "duplicates"], alternativeGroup: null, gate: false },
    { id: "R4", text: "Strong TypeScript and Node.js proficiency", type: "qualification", importance: "high", priority: "required", category: "technical", signals: ["TypeScript", "Node.js"], alternativeGroup: null, gate: false },
    { id: "R5", text: "GraphQL API experience", type: "qualification", importance: "medium", priority: "preferred", category: "technical", signals: ["GraphQL"], alternativeGroup: null, gate: false },
    { id: "R6", text: "Active US security clearance", type: "qualification", importance: "high", priority: "required", category: "eligibility", signals: ["clearance"], alternativeGroup: null, gate: true },
  ],
  pool: [
    rec({ id: "X1", employerId: "E1", context: "Appointment reminder delivery", responsibilityIds: ["R1", "R4", "R3"], problem: "Retried EHR callbacks sent patients duplicate appointment reminders", implementation: "Rebuilt the reminder dispatch worker with idempotent consumers keyed on appointment version and a dead-letter queue for malformed events", technologies: ["TypeScript", "Node.js", "PostgreSQL"], decisions: "Chose idempotency keys over distributed locks to keep the worker stateless", outcome: "Retries stopped producing duplicate reminders", measurementOpportunities: ["Duplicate reminder rate before and after"], scope: "team" }),
    rec({ id: "X2", employerId: "E1", context: "Digital intake summaries for clinic staff", responsibilityIds: ["R2"], problem: "Staff read long digital intake forms before visits", implementation: "LLM summarizer service behind a typed API with staff approval before anything reaches the chart", technologies: ["TypeScript", "LLMs"], decisions: "Kept a human approval step instead of auto-filing", outcome: "Staff review drafts instead of raw intake answers", evidenceStatus: "inferred", evidenceBasis: "intake is a product area in the description", measurementOpportunities: ["Minutes of staff review per intake"] }),
    rec({ id: "X3", employerId: "E1", context: "Waitlist matching queries", responsibilityIds: ["R3", "R5"], problem: "Waitlist lookups slowed scheduling screens", implementation: "Composite PostgreSQL indexes and batched GraphQL resolver lookups", technologies: ["PostgreSQL", "GraphQL"], decisions: "Batched resolvers rather than caching stale availability", outcome: "Waitlist screens load without per-patient queries", measurementOpportunities: ["p95 waitlist query latency"] }),
    rec({ id: "X4", employerId: "E1", context: "Appointment reminder delivery", responsibilityIds: ["R1"], problem: "Retried EHR callbacks sent patients duplicate appointment reminders", implementation: "Rebuilt the reminder dispatch worker with idempotent consumers keyed on appointment version and a dead-letter queue", technologies: ["TypeScript", "Node.js", "PostgreSQL"] }),
    rec({ id: "X5", employerId: "E1", context: "Infrastructure migration", responsibilityIds: ["R3"], problem: "Regulated workloads needed isolation", implementation: "SECRET-POOL-TEXT migrated scheduling services into AWS GovCloud with FedRAMP controls", technologies: ["AWS"] }),
    rec({ id: "X6", employerId: "E2", context: "Order ingestion from Shopify", responsibilityIds: ["R4", "R3"], problem: "Failed order webhooks left tax calculations incomplete", implementation: "Webhook ingestion service that verified signatures and replayed failed order events idempotently", technologies: ["TypeScript", "Node.js"], decisions: "Replay from a durable log instead of asking merchants to resync", outcome: "Missed orders were recovered automatically" }),
    rec({ id: "X7", employerId: "E2", context: "Product tax classification", responsibilityIds: ["R2"], problem: "Products lacked tax categories", implementation: "LLM classifier with RAG over tax rules", technologies: ["LLMs", "Python"] }),
    rec({ id: "X8", employerId: "E2", context: "Tax rate lookups", responsibilityIds: ["R3"], problem: "Repeated jurisdiction lookups slowed tax calculation", implementation: "Redis cache for jurisdiction tax rates with explicit invalidation on rate updates; outcome cut latency 45%", technologies: ["Redis", "TypeScript"], outcome: "Cut latency 45%" }),
    rec({ id: "X9", employerId: "E3", context: "Therapy booking flow", responsibilityIds: ["R1"], problem: "Patients lost form input on validation errors", implementation: "Field-level validation in React booking forms with shared validation schema", technologies: ["React", "JavaScript"] }),
    rec({ id: "X10", employerId: "E3", context: "Clinician availability endpoint", responsibilityIds: ["R4"], problem: "Availability searches returned confusing errors", implementation: "Validated date ranges in an Express endpoint", technologies: ["JavaScript", "Express"], evidenceStatus: "confirmed", evidenceBasis: "candidate said so" }),
  ],
  gaps: [{ requirementId: "R6", reason: "No clearance in candidate data" }],
};

export const WRITER = {
  experience: [
    {
      employerId: "E1",
      bullets: [
        { text: "Rebuilt the reminder dispatch worker in Node.js around idempotent consumers and a dead-letter queue, so retried EHR callbacks no longer sent patients duplicate reminders.", recordIds: ["X1"], responsibilityIds: ["R1", "R4", "R3"], metricIds: [] },
        { text: "Shipped an LLM intake summarizer behind a typed TypeScript API that drafts visit context from digital intake answers, cutting staff review time by 37% across clinics.", recordIds: ["X2"], responsibilityIds: ["R2"], metricIds: [] },
        { text: "Reduced waitlist query latency [add metric] by adding composite PostgreSQL indexes and batching GraphQL resolver lookups for eligible patients on scheduling screens.", recordIds: ["X3"], responsibilityIds: ["R3", "R5"], metricIds: [] },
        { text: "Moved scheduling handlers to Node. js workers with typed TypeScript contracts so intake validation errors surface before submission and.", recordIds: ["X1"], responsibilityIds: ["R4"], metricIds: [] },
      ],
    },
    {
      employerId: "E2",
      bullets: [
        { text: "Built a Shopify webhook ingestion service in TypeScript on Node.js that verified signatures and replayed failed order events into tax calculations without duplicates.", recordIds: ["X6"], responsibilityIds: ["R4", "R3"], metricIds: [] },
        { text: "Added a Redis cache for jurisdiction tax rates with explicit invalidation on rate updates, removing repeated lookups from the checkout tax calculation path.", recordIds: ["X8"], responsibilityIds: ["R3"], metricIds: [] },
      ],
    },
    {
      employerId: "E3",
      bullets: [
        { text: "Fixed booking form validation in React so patients saw field-level errors instead of a failed submission when choosing therapy appointment times.", recordIds: ["X9"], responsibilityIds: ["R1"], metricIds: [] },
        { text: "Led the booking platform roadmap and mentored junior engineers on React patterns for therapist scheduling flows across the product.", recordIds: ["X9"], responsibilityIds: ["R1"], metricIds: [] },
      ],
    },
  ],
  skills: [
    { category: "Languages", items: ["TypeScript", "JavaScript", "Rust"] },
    { category: "Backend & Data", items: ["Node.js", "GraphQL", "PostgreSQL", "Redis"] },
    { category: "Compliance", items: ["FedRAMP"] },
    { category: "Soft Skills", items: ["Communication"] },
  ],
  summary: {
    text: "Senior software engineer with 10 years of experience building patient engagement and commerce platforms in TypeScript and Node.js. Owns features end to end, from idempotent reminder delivery to PostgreSQL query performance, and ships AI-assisted intake tools that clinic staff review before use.",
    recordIds: ["X1", "X2", "X3"],
  },
};

const scores = (n: number) => ({ relevance: n, specificity: n, depth: n, architecture: n, ownership: n, achievement: n, seniority: n, writing: n, support: n, redundancy: n });

export const REVIEW = {
  bullets: [
    { bulletId: "E1-B1", scores: scores(4), verdict: "keep", problems: [] },
    { bulletId: "E1-B2", scores: { ...scores(3), support: 1 }, verdict: "repair", problems: ["37% is not a confirmed metric"] },
    { bulletId: "E1-B3", scores: { ...scores(2), writing: 1 }, verdict: "repair", problems: ["placeholder text"] },
    { bulletId: "E1-B4", scores: scores(1), verdict: "remove", problems: ["broken sentence"] },
    { bulletId: "E2-B1", scores: scores(3), verdict: "keep", problems: [] },
    { bulletId: "E2-B2", scores: scores(3), verdict: "keep", problems: [] },
    { bulletId: "E3-B1", scores: scores(3), verdict: "keep", problems: [] },
    { bulletId: "E3-B2", scores: { ...scores(2), seniority: 1 }, verdict: "repair", problems: ["leadership claim under a junior title"] },
  ],
  summary: { score: 3, verdict: "keep", problems: [] },
  skills: { remove: ["Rust"], problems: ["Rust is not supported"] },
  coverage: [
    { requirementId: "R1", status: "full", bulletIds: ["E1-B1"], rationale: "owned the reminder worker" },
    { requirementId: "R2", status: "full", bulletIds: ["E1-B2"], rationale: "LLM summarizer" },
    { requirementId: "R3", status: "full", bulletIds: ["E2-B2"], rationale: "cache" },
    { requirementId: "R4", status: "full", bulletIds: ["E1-B1"], rationale: "TS and Node" },
    { requirementId: "R5", status: "partial", bulletIds: [], rationale: "GraphQL only mentioned" },
    { requirementId: "R6", status: "unsupported", bulletIds: [], rationale: "no clearance" },
  ],
  narrative: { coherent: true, problems: [] },
  patches: [
    { target: "bullet", bulletId: "E1-B2", text: "Shipped an LLM intake summarizer behind a typed TypeScript API that drafts visit context from digital intake answers, with clinic staff approving every draft before use.", recordIds: ["X2"], responsibilityIds: ["R2"], reason: "remove unsupported metric" },
    { target: "bullet", bulletId: "E1-B3", text: "Reduced waitlist query latency by adding composite PostgreSQL indexes on AWS GovCloud and batching GraphQL resolver lookups for eligible patients.", recordIds: ["X3"], responsibilityIds: ["R3"], reason: "remove placeholder" },
    { target: "bullet", bulletId: "E2-B1", text: "Built a Shopify webhook ingestion service in TypeScript on Node.js that verified signatures and replayed failed order events, cutting failed imports by 52%.", recordIds: ["X6"], responsibilityIds: ["R4"], reason: "add achievement" },
    { target: "bullet", bulletId: "E3-B2", text: "Built shared React form validation for the therapist booking flow so every step reported field-level errors from one schema instead of duplicated checks.", recordIds: ["X9"], responsibilityIds: ["R1"], reason: "remove leadership claim" },
  ],
};

/** A writer reply with no deterministic findings, for standard-mode tests. */
export const CLEAN_WRITER = {
  experience: [
    { employerId: "E1", bullets: [WRITER.experience[0].bullets[0], { ...WRITER.experience[0].bullets[1], text: "Shipped an LLM intake summarizer behind a typed TypeScript API that drafts visit context from digital intake answers, with clinic staff approving every draft before use." }] },
    { employerId: "E2", bullets: WRITER.experience[1].bullets },
    { employerId: "E3", bullets: [WRITER.experience[2].bullets[0]] },
  ],
  skills: [
    { category: "Languages", items: ["TypeScript", "JavaScript"] },
    { category: "Backend & Data", items: ["Node.js", "PostgreSQL", "Redis"] },
  ],
  summary: {
    text: "Senior software engineer with 8+ years of experience building patient engagement and commerce platforms in TypeScript and Node.js. Owns features end to end, from idempotent reminder delivery to cached tax lookups, and ships AI-assisted intake tools that clinic staff review before use.",
    recordIds: ["X1", "X2"],
  },
};
