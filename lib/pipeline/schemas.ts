/**
 * Runtime schemas for the three AI calls.
 *
 * Schemas are tolerant of small drift (an unknown enum value falls back to a
 * safe default, a string where a list was expected becomes a one-item list)
 * but strict about structure: a response that cannot be coerced fails
 * validation and is retried once with the validation error.
 */
import { z } from "zod";

const str = (max = 600) =>
  z.preprocess((v) => (v === null || v === undefined ? "" : String(v)), z.string()).transform((s) => s.trim().slice(0, max));

const strList = (maxItems = 20, maxLen = 200) =>
  z
    .preprocess((v) => {
      if (v === null || v === undefined) return [];
      if (typeof v === "string") return v ? [v] : [];
      return v;
    }, z.array(z.preprocess((x) => (x === null || x === undefined ? "" : String(x)), z.string())))
    .transform((list) => list.map((s) => s.trim().slice(0, maxLen)).filter(Boolean).slice(0, maxItems));

function enumWithDefault<T extends [string, ...string[]]>(values: T, fallback: T[number]) {
  return z.preprocess(
    (v) => (typeof v === "string" ? v.trim().toLowerCase().replace(/[\s-]+/g, "_") : v),
    z.enum(values).catch(fallback as any)
  ) as unknown as z.ZodType<T[number]>;
}

export const SENIORITY = ["intern", "entry", "mid", "senior", "staff", "principal", "manager", "director"] as const;
export const IMPORTANCE = ["critical", "high", "medium", "low"] as const;
export const REQ_CATEGORY = [
  "technical",
  "architecture",
  "ownership",
  "leadership",
  "performance",
  "reliability",
  "security",
  "data",
  "ai",
  "domain",
  "process",
  "communication",
  "eligibility",
  "experience",
  "education",
] as const;
export const EVIDENCE = ["confirmed", "inferred", "hypothetical"] as const;

export const RequirementSchema = z.object({
  id: str(12),
  text: str(400),
  type: enumWithDefault(["responsibility", "qualification"], "qualification"),
  importance: enumWithDefault([...IMPORTANCE], "medium"),
  priority: enumWithDefault(["required", "preferred"], "required"),
  category: enumWithDefault([...REQ_CATEGORY], "technical"),
  /** Concrete terms a bullet must actually mention to demonstrate this. */
  signals: strList(8, 60),
  alternativeGroup: z.preprocess((v) => (v ? String(v) : null), z.string().nullable()),
  /** Eligibility or specialized qualification the candidate either has or not. */
  gate: z.preprocess((v) => Boolean(v), z.boolean()),
});

export const ExperienceRecordSchema = z.object({
  id: str(12),
  employerId: str(6),
  context: str(300),
  responsibilityIds: strList(6, 12),
  problem: str(400),
  implementation: str(600),
  technologies: strList(8, 40),
  decisions: str(400),
  ownership: str(200),
  collaboration: str(200),
  outcome: str(300),
  measurementOpportunities: strList(4, 160),
  evidenceStatus: enumWithDefault([...EVIDENCE], "hypothetical"),
  evidenceBasis: str(300),
  scope: enumWithDefault(["individual", "team", "cross_team", "org"], "individual"),
});

export const IntelligenceSchema = z.object({
  role: z.object({
    title: str(120),
    primaryDiscipline: str(60),
    secondaryDisciplines: strList(4, 60),
    seniority: enumWithDefault([...SENIORITY], "mid"),
    domain: str(120),
    businessContext: str(500),
    yearsRequired: z.preprocess((v) => (v === null || v === undefined || v === "" ? null : Number(v)), z.number().nullable().catch(null)),
  }),
  businessObjectives: strList(6, 240),
  requirements: z.array(RequirementSchema).min(1).max(40),
  pool: z.array(ExperienceRecordSchema).min(1).max(40),
  gaps: z
    .array(z.object({ requirementId: str(12), reason: str(300) }))
    .catch([])
    .default([]),
});
export type JdIntelligenceResponse = z.infer<typeof IntelligenceSchema>;
export type Requirement = z.infer<typeof RequirementSchema>;
export type ExperienceRecord = z.infer<typeof ExperienceRecordSchema>;

export const WriterSchema = z.object({
  experience: z
    .array(
      z.object({
        employerId: str(6),
        bullets: z
          .array(
            z.object({
              text: str(400),
              recordIds: strList(3, 12),
              responsibilityIds: strList(6, 12),
              metricIds: strList(4, 8),
            })
          )
          .max(10),
      })
    )
    .min(1),
  skills: z
    .array(z.object({ category: str(80), items: strList(12, 60) }))
    .max(8)
    .catch([]),
  summary: z.object({ text: str(700), recordIds: strList(6, 12) }),
});
export type WriterResponse = z.infer<typeof WriterSchema>;

const score14 = z.preprocess((v) => Number(v), z.number().min(1).max(4).catch(2));

export const BULLET_DIMENSIONS = [
  "relevance",
  "specificity",
  "depth",
  "architecture",
  "ownership",
  "achievement",
  "seniority",
  "writing",
  "support",
  "redundancy",
] as const;
export type BulletDimension = (typeof BULLET_DIMENSIONS)[number];

export const ReviewSchema = z.object({
  bullets: z
    .array(
      z.object({
        bulletId: str(12),
        scores: z.object(
          Object.fromEntries(BULLET_DIMENSIONS.map((d) => [d, score14])) as Record<BulletDimension, typeof score14>
        ),
        verdict: enumWithDefault(["keep", "repair", "remove"], "keep"),
        problems: strList(5, 240),
      })
    )
    .catch([]),
  summary: z
    .object({ score: score14, verdict: enumWithDefault(["keep", "repair"], "keep"), problems: strList(4, 240) })
    .catch({ score: 2, verdict: "keep", problems: [] }),
  skills: z
    .object({ remove: strList(20, 50), problems: strList(4, 240) })
    .catch({ remove: [], problems: [] }),
  coverage: z
    .array(
      z.object({
        requirementId: str(12),
        status: enumWithDefault(["full", "partial", "missing", "unsupported"], "missing"),
        bulletIds: strList(6, 12),
        rationale: str(240),
      })
    )
    .catch([]),
  narrative: z
    .object({ coherent: z.preprocess((v) => v !== false, z.boolean()), problems: strList(5, 240) })
    .catch({ coherent: true, problems: [] }),
  patches: z
    .array(
      z.object({
        target: enumWithDefault(["bullet", "summary"], "bullet"),
        bulletId: z.preprocess((v) => (v ? String(v) : null), z.string().nullable()),
        text: str(700),
        recordIds: strList(3, 12),
        responsibilityIds: strList(6, 12),
        reason: str(240),
      })
    )
    .max(16)
    .catch([]),
});
export type ReviewResponse = z.infer<typeof ReviewSchema>;
