/**
 * Generator configuration. Weights and limits are deliberately in one place so
 * they can be tuned without touching pipeline logic.
 */

export const GENERATOR_VERSION = "3.0.0";

export type GenerationMode = "maximum" | "standard";

export function resolveMode(requested: unknown): GenerationMode {
  const value = String(requested || process.env.RESUME_GENERATION_MODE || "maximum").toLowerCase();
  return value === "standard" ? "standard" : "maximum";
}

/** Maximum bullets per employer, most recent first. Flexible limits, not quotas. */
export const BULLET_LIMITS = [7, 6, 4] as const;
export const DEFAULT_BULLET_LIMIT = 4;
export function bulletLimitFor(index: number): number {
  return BULLET_LIMITS[index] ?? DEFAULT_BULLET_LIMIT;
}

export const BULLET_WORDS = { min: 18, max: 32, hardMin: 10, hardMax: 42 } as const;
export const SUMMARY_WORDS = { min: 40, max: 65, hardMin: 30, hardMax: 80 } as const;
export const MAX_ROLES = 3;
export const MAX_SKILL_CATEGORIES = 6;
export const MAX_SKILLS_PER_CATEGORY = 10;
export const MAX_POOL_RECORDS = 24;
export const MAX_POOL_PER_EMPLOYER = [9, 8, 6] as const;

/** Output token ceilings per call (reasoning models spend part of this thinking). */
export const MAX_TOKENS = {
  intelligence: 14000,
  writer: 9000,
  review: 10000,
} as const;

/**
 * Multidimensional score weights (sum to 1). These are internal estimates of
 * fit and quality, not an applicant tracking system's score.
 */
export const SCORE_WEIGHTS = {
  requiredCoverage: 0.25,
  responsibilityAlignment: 0.2,
  evidenceConsistency: 0.15,
  depthAndAchievement: 0.15,
  seniority: 0.1,
  preferredCoverage: 0.05,
  writing: 0.05,
  atsStructure: 0.05,
} as const;

/** Similarity above which two experience records or bullets count as duplicates. */
export const DUPLICATE_SIMILARITY = 0.55;
