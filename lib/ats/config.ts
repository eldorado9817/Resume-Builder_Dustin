/**
 * Shared shape constraints for a generated resume.
 *
 * The prompt and the post-processing in the analyze route both read these, so
 * the model is told the exact budget it will be held to. Previously the model
 * wrote as many bullets as it liked and the route silently truncated the tail —
 * which meant the JD keywords that happened to land in the last bullets were
 * deleted after generation, with nothing to replace them.
 */

/** Roles kept on the resume, most recent first. */
export const MAX_ROLES = 3;

/** Bullets allowed per role, indexed most-recent-first. */
export const BULLET_LIMITS = [7, 5, 4] as const;

/** Bullets allowed for any role beyond the explicit limits above. */
export const DEFAULT_BULLET_LIMIT = 4;

export function bulletLimitFor(index: number): number {
  return BULLET_LIMITS[index] ?? DEFAULT_BULLET_LIMIT;
}

/**
 * Required-keyword coverage below this triggers a second targeted pass.
 * 0.9 rather than 1.0 because a JD sometimes lists a genuinely unownable
 * requirement (a specific in-house platform, a clearance) and an endless
 * retry loop on those wastes tokens for no gain.
 */
export const REQUIRED_COVERAGE_TARGET = 0.9;

/**
 * How many required keywords may sit in the Skills list without appearing in a
 * bullet before a second pass is worth its cost.
 *
 * A second pass is a full extra generation — real money and roughly another
 * minute of latency. Spending that to evidence a single keyword is a bad
 * trade, so the tolerance is set where the gain justifies the call.
 */
export const SKILLS_ONLY_TOLERANCE = 3;

/**
 * Minimum hard skills across all categories.
 *
 * A Skills section that only echoes the job description is thin: it matches the
 * terms one posting happened to use and misses the adjacent vocabulary that
 * recruiters and other screens search on. The palette in
 * `lib/ats/related-skills.ts` supplies credible neighbours to reach this depth.
 */
export const MIN_TOTAL_HARD_SKILLS = 28;

/** Guidance range per category, used in the prompt. */
export const MIN_SKILLS_PER_CATEGORY = 4;
export const MAX_SKILLS_PER_CATEGORY = 8;

/** Soft-skill phrases kept on the Core Competencies line. */
export const MAX_SOFT_SKILLS = 6;

/**
 * A category with fewer than this many entries is a stub and reads as padding.
 *
 * Kept below MIN_SKILLS_PER_CATEGORY on purpose: a genuinely peripheral area
 * (a JD that mentions AI twice) should stay short rather than be inflated with
 * skills the candidate cannot defend, so only a true stub is worth flagging.
 */
export const STUB_CATEGORY_SIZE = 3;
