/**
 * Deterministic stage between AI call 1 and AI call 2:
 * validate → deduplicate → rank → coverage-aware select → blueprint.
 *
 * The experience pool lives only in memory for the request. Only statistics
 * and per-record selection reasons leave this module.
 */
import type { CandidateFacts, Employer } from "./candidate";
import { SENIORITY_ORDER } from "./candidate";
import type { ExperienceRecord, JdIntelligenceResponse, Requirement } from "./schemas";
import { bulletLimitFor, DUPLICATE_SIMILARITY, MAX_POOL_PER_EMPLOYER, MAX_POOL_RECORDS } from "./config";
import { contentTokens, extractNumbers, jaccard } from "./text";
import { LEADERSHIP_CLAIM, specializedTermsIn, techAvailabilityViolation } from "./policy";

export interface RecordDecision {
  recordId: string;
  employerId: string;
  context: string;
  evidenceStatus: ExperienceRecord["evidenceStatus"];
  score: number;
  selected: boolean;
  reason: string;
}

export interface PoolStats {
  proposed: number;
  valid: number;
  rejected: number;
  duplicates: number;
  selected: number;
  byEvidence: Record<"confirmed" | "inferred" | "hypothetical", number>;
  perEmployer: Array<{ employerId: string; proposed: number; selected: number }>;
}

export interface BlueprintEmployer {
  employerId: string;
  company: string;
  officialTitle: string;
  dates: string;
  level: string;
  bulletBudget: number;
  technicalFocus: string[];
  records: ExperienceRecord[];
  responsibilityMap: Record<string, string[]>;
}

export interface Blueprint {
  target: { title: string; seniority: string; discipline: string; secondary: string[]; domain: string };
  identity: { officialTitle: string; yearsPhrase: string; level: string };
  employers: BlueprintEmployer[];
  confirmedMetrics: Array<{ id: string; employerId: string; value: string; context: string }>;
  supportedTechnologies: string[];
  unsupportedJdTechnologies: string[];
  achievementPlan: string;
  summaryDirection: string;
  priorityRequirements: string[];
}

export interface SelectionResult {
  selected: ExperienceRecord[];
  decisions: RecordDecision[];
  stats: PoolStats;
  blueprint: Blueprint;
  /** Requirement ids the planner could not cover with any valid record. */
  uncoveredRequirementIds: string[];
}

const IMPORTANCE_WEIGHT: Record<Requirement["importance"], number> = {
  critical: 1,
  high: 0.7,
  medium: 0.4,
  low: 0.2,
};

const EVIDENCE_WEIGHT = { confirmed: 1, inferred: 0.75, hypothetical: 0.5 } as const;

const IMPACT_WORDS =
  /\b(latency|throughput|uptime|availability|outage|incident|error|failure|cost|revenue|conversion|retention|adoption|customers?|patients?|clinics?|merchants?|users?|on-?call|deploy|release|onboarding|compliance|audit|accuracy|duplicate|backlog|manual|time|faster|slower|reliab|scal)\w*/gi;

const TECHNICAL_MECHANISM =
  /\b(idempot|queue|retry|backoff|cache|index|partition|shard|schema|migration|contract|webhook|event|stream|batch|worker|consumer|producer|replica|failover|circuit|rate limit|feature flag|canary|rollback|pipeline|terraform module|helm|operator|trace|metric|slo|alert|rbac|token|encryption|validation|pagination|transaction|lock|concurren|async|websocket|graphql|resolver|api gateway|lambda|container|orchestrat|evaluation|embedding|prompt|model|classifier|dedup|reconcil|backfill|snapshot|ttl)\w*/gi;

export function evidenceCorpus(candidate: CandidateFacts): string {
  return [
    ...candidate.employers.flatMap((e) => [e.description, ...e.highlights, ...e.technologies, e.title]),
    ...candidate.profileSkills,
    ...candidate.certifications,
    ...candidate.education.map((e) => `${e.degree} ${e.school}`),
  ].join("\n");
}

function recordText(r: ExperienceRecord): string {
  return [r.context, r.problem, r.implementation, r.decisions, r.ownership, r.outcome, r.technologies.join(" ")].join(" ");
}

function levelIndex(level: string): number {
  const i = SENIORITY_ORDER.indexOf(level as any);
  return i === -1 ? 2 : i;
}

interface Scored {
  record: ExperienceRecord;
  score: number;
  dims: Record<string, number>;
  flags: string[];
}

/** Validates one record; returns a rejection reason or null, and mutates soft fixes. */
function validateRecord(
  record: ExperienceRecord,
  employer: Employer | undefined,
  candidate: CandidateFacts,
  requirementIds: Set<string>,
  corpus: string,
  flags: string[]
): string | null {
  if (!employer) return `unknown employer "${record.employerId}"`;
  if (!record.problem && !record.implementation) return "empty record";

  const text = recordText(record);

  const era = techAvailabilityViolation(text, employer.end);
  if (era) return `${era} was not available during ${employer.company} (${employer.startDate}–${employer.endDate})`;

  const unsupported = specializedTermsIn(text).filter((label) => !specializedTermsIn(corpus).includes(label));
  if (unsupported.length) return `specialized qualification not in candidate data: ${unsupported.join(", ")}`;

  // Evidence status may only be lowered, never raised, by the checks below.
  if (record.evidenceStatus === "confirmed") {
    const supported =
      employer.highlights.some((h) => jaccard(h, text) >= 0.12 || (record.evidenceBasis && h.toLowerCase().includes(record.evidenceBasis.toLowerCase().slice(0, 40)))) ||
      (employer.technologies.length > 0 &&
        record.technologies.length > 0 &&
        record.technologies.every((t) => employer.technologies.some((et) => et.toLowerCase() === t.toLowerCase())));
    if (!supported) {
      record.evidenceStatus = "inferred";
      flags.push("claimed confirmed without a matching candidate fact; downgraded");
    }
  }
  if (record.evidenceStatus === "inferred") {
    const descTokens = new Set(contentTokens(employer.description));
    const overlap = contentTokens(`${record.context} ${record.problem}`).filter((t) => descTokens.has(t));
    if (new Set(overlap).size < 2) {
      record.evidenceStatus = "hypothetical";
      flags.push("not grounded in the employer description; downgraded to hypothetical");
    }
  }

  // Records must not carry invented figures; the writer may only use confirmed metrics.
  const figures = extractNumbers(`${record.outcome} ${record.problem} ${record.implementation}`);
  if (figures.length) {
    record.outcome = record.outcome.replace(/\s*\(?[~≈]?\$?\d[\d,.]*\s?(?:%|ms|x|k|m|b)?\)?/gi, "").trim();
    flags.push("figures removed from planning record");
  }

  // Seniority: leadership scope needs a senior-or-above title.
  if (levelIndex(employer.level) < levelIndex("senior")) {
    if (record.scope === "org" || record.scope === "cross_team") {
      record.scope = "team";
      flags.push("scope reduced to match official title");
    }
    if (LEADERSHIP_CLAIM.test(record.ownership)) {
      record.ownership = "Implemented and shipped the change within the team";
      flags.push("leadership claim removed for a non-senior title");
    }
  }

  record.responsibilityIds = record.responsibilityIds.filter((id) => requirementIds.has(id));
  void candidate;
  return null;
}

function scoreRecord(
  record: ExperienceRecord,
  employer: Employer,
  employerIndex: number,
  requirements: Map<string, Requirement>,
  targetLevel: string,
  domainTokens: Set<string>
): Scored {
  const reqs = record.responsibilityIds.map((id) => requirements.get(id)).filter(Boolean) as Requirement[];
  const relevance = Math.min(1, reqs.reduce((sum, r) => sum + IMPORTANCE_WEIGHT[r.importance], 0) / 1.4);
  const requiredCoverage = reqs.some((r) => r.priority === "required") ? 1 : reqs.length ? 0.5 : 0;

  const implementation = `${record.implementation} ${record.decisions}`;
  const mechanisms = new Set((implementation.match(TECHNICAL_MECHANISM) || []).map((m) => m.toLowerCase())).size;
  const depth = Math.min(1, mechanisms / 4 + Math.min(0.3, contentTokens(implementation).length / 80));
  const complexity = Math.min(
    1,
    (record.decisions.length > 40 ? 0.4 : 0.1) +
      (({ individual: 0.2, team: 0.35, cross_team: 0.5, org: 0.6 } as Record<string, number>)[record.scope] ?? 0.2)
  );
  const achievement = Math.min(
    1,
    (record.outcome.length > 30 ? 0.5 : record.outcome ? 0.25 : 0) + Math.min(0.5, record.measurementOpportunities.length * 0.2)
  );
  const impact = Math.min(1, new Set((`${record.outcome} ${record.problem}`.match(IMPACT_WORDS) || []).map((m) => m.toLowerCase())).size / 3);
  const tokens = contentTokens(`${record.context} ${record.problem}`);
  const domain = tokens.length ? Math.min(1, tokens.filter((t) => domainTokens.has(t)).length / 3) : 0;
  const evidence = EVIDENCE_WEIGHT[record.evidenceStatus];

  const gap = levelIndex(targetLevel) - levelIndex(employer.level);
  const scopeLevel = ({ individual: 1, team: 2, cross_team: 3, org: 4 } as Record<string, number>)[record.scope] ?? 1;
  // Senior targets want broader scope in the latest role; junior targets do not.
  const wantedScope = employerIndex === 0 ? (levelIndex(targetLevel) >= 3 ? 3 : 2) : 2;
  const seniority = Math.max(0, 1 - Math.abs(scopeLevel - wantedScope) * 0.25 - Math.max(0, -gap) * 0.05);

  const dims = { relevance, requiredCoverage, depth, complexity, achievement, impact, domain, evidence, seniority };
  const score =
    relevance * 0.24 +
    requiredCoverage * 0.12 +
    depth * 0.14 +
    complexity * 0.08 +
    achievement * 0.1 +
    impact * 0.07 +
    domain * 0.05 +
    evidence * 0.12 +
    seniority * 0.08;
  return { record, score: Math.round(score * 1000) / 1000, dims, flags: [] };
}

function techSignature(r: ExperienceRecord): string {
  return r.technologies
    .slice(0, 3)
    .map((t) => t.toLowerCase())
    .sort()
    .join("|");
}

function similarity(a: ExperienceRecord, b: ExperienceRecord): number {
  const text = jaccard(`${a.context} ${a.problem} ${a.implementation}`, `${b.context} ${b.problem} ${b.implementation}`);
  const sameTech = techSignature(a) && techSignature(a) === techSignature(b) ? 0.15 : 0;
  return text + sameTech;
}

export function yearsPhrase(candidate: CandidateFacts): string {
  const years = candidate.yearsOfExperience;
  if (years <= 0) return "less than one year";
  const plus = candidate.exactYears - years >= 0.25;
  return `${years}${plus ? "+" : ""} year${years === 1 && !plus ? "" : "s"}`;
}

export function selectExperience(
  intel: JdIntelligenceResponse,
  candidate: CandidateFacts,
  jdTechnologies: string[],
  targetCompany: string
): SelectionResult {
  const requirements = new Map(intel.requirements.map((r) => [r.id, r]));
  const requirementIds = new Set(requirements.keys());
  const employers = new Map(candidate.employers.map((e, i) => [e.id, { employer: e, index: i }]));
  const corpus = evidenceCorpus(candidate);
  const domainTokens = new Set(contentTokens(`${intel.role.domain} ${intel.role.businessContext} ${intel.businessObjectives.join(" ")}`));

  const decisions: RecordDecision[] = [];
  const valid: Scored[] = [];
  const seenIds = new Set<string>();
  const perEmployerCount = new Map<string, number>();

  const pool = intel.pool.slice(0, MAX_POOL_RECORDS * 2);
  for (const original of pool) {
    const record: ExperienceRecord = { ...original, technologies: [...original.technologies] };
    if (!record.id || seenIds.has(record.id)) record.id = `X${seenIds.size + 1}_${decisions.length}`;
    seenIds.add(record.id);
    const entry = employers.get(record.employerId);
    const flags: string[] = [];
    const rejection = validateRecord(record, entry?.employer, candidate, requirementIds, corpus, flags);
    const base = {
      recordId: record.id,
      employerId: record.employerId,
      context: record.context.slice(0, 120),
      evidenceStatus: record.evidenceStatus,
    };
    if (rejection) {
      decisions.push({ ...base, score: 0, selected: false, reason: `rejected: ${rejection}` });
      continue;
    }
    const count = (perEmployerCount.get(record.employerId) || 0) + 1;
    perEmployerCount.set(record.employerId, count);
    if (count > (MAX_POOL_PER_EMPLOYER[entry!.index] ?? 5)) {
      decisions.push({ ...base, score: 0, selected: false, reason: "rejected: pool limit for this employer" });
      continue;
    }
    const scored = scoreRecord(record, entry!.employer, entry!.index, requirements, intel.role.seniority, domainTokens);
    scored.flags = flags;
    valid.push(scored);
  }

  // Deduplicate: keep the higher-scoring of any near-identical pair.
  valid.sort((a, b) => b.score - a.score);
  const unique: Scored[] = [];
  let duplicates = 0;
  for (const candidateRecord of valid) {
    const dup = unique.find((kept) => similarity(kept.record, candidateRecord.record) >= DUPLICATE_SIMILARITY);
    if (dup) {
      duplicates += 1;
      decisions.push({
        recordId: candidateRecord.record.id,
        employerId: candidateRecord.record.employerId,
        context: candidateRecord.record.context.slice(0, 120),
        evidenceStatus: candidateRecord.record.evidenceStatus,
        score: candidateRecord.score,
        selected: false,
        reason: `rejected: duplicate of ${dup.record.id}`,
      });
      continue;
    }
    unique.push(candidateRecord);
  }

  // Coverage-aware greedy selection under per-employer budgets.
  const budgets = new Map(candidate.employers.map((e, i) => [e.id, bulletLimitFor(i)]));
  const chosen: Scored[] = [];
  const coveredWeight = new Map<string, number>(); // requirement id -> best coverage so far (0..1)
  const usedTechSignatures = new Map<string, number>();
  const remaining = new Set(unique);

  const recencyFactor = (employerId: string) => [1, 0.75, 0.55][employers.get(employerId)?.index ?? 2] ?? 0.5;

  const marginalGain = (s: Scored): number => {
    let coverageGain = 0;
    for (const id of s.record.responsibilityIds) {
      const req = requirements.get(id);
      if (!req || req.gate) continue;
      const already = coveredWeight.get(id) || 0;
      // Latest-employer evidence counts most for critical work.
      const strength = recencyFactor(s.record.employerId) * EVIDENCE_WEIGHT[s.record.evidenceStatus];
      coverageGain += IMPORTANCE_WEIGHT[req.importance] * Math.max(0, strength - already);
    }
    const redundancy = chosen.reduce((max, c) => Math.max(max, similarity(c.record, s.record)), 0);
    const techRepeat = (usedTechSignatures.get(techSignature(s.record)) || 0) * 0.08;
    return s.score * 0.45 + Math.min(1.5, coverageGain) * 0.55 - redundancy * 0.4 - techRepeat;
  };

  const take = (s: Scored) => {
    chosen.push(s);
    remaining.delete(s);
    budgets.set(s.record.employerId, (budgets.get(s.record.employerId) || 0) - 1);
    usedTechSignatures.set(techSignature(s.record), (usedTechSignatures.get(techSignature(s.record)) || 0) + 1);
    for (const id of s.record.responsibilityIds) {
      const strength = recencyFactor(s.record.employerId) * EVIDENCE_WEIGHT[s.record.evidenceStatus];
      coveredWeight.set(id, Math.max(coveredWeight.get(id) || 0, strength));
    }
  };

  // Seed: every employer gets its two best records so no role is empty.
  for (const e of candidate.employers) {
    const best = [...remaining].filter((s) => s.record.employerId === e.id).sort((a, b) => b.score - a.score).slice(0, 2);
    best.forEach((s) => (budgets.get(e.id)! > 0 ? take(s) : null));
  }

  const MIN_SCORE = 0.3;
  while (remaining.size) {
    let best: Scored | null = null;
    let bestGain = -Infinity;
    remaining.forEach((s) => {
      if ((budgets.get(s.record.employerId) || 0) <= 0) return;
      const gain = marginalGain(s);
      if (gain > bestGain) {
        bestGain = gain;
        best = s;
      }
    });
    if (!best || bestGain < 0.12 || (best as Scored).score < MIN_SCORE) break;
    take(best);
  }

  const chosenIds = new Set(chosen.map((c) => c.record.id));
  for (const s of unique) {
    decisions.push({
      recordId: s.record.id,
      employerId: s.record.employerId,
      context: s.record.context.slice(0, 120),
      evidenceStatus: s.record.evidenceStatus,
      score: s.score,
      selected: chosenIds.has(s.record.id),
      reason: chosenIds.has(s.record.id)
        ? `selected (score ${s.score}; covers ${s.record.responsibilityIds.join(", ") || "no listed requirement"})${s.flags.length ? `; ${s.flags.join("; ")}` : ""}`
        : (budgets.get(s.record.employerId) || 0) <= 0
          ? `not selected: employer budget filled by higher-value records (score ${s.score})`
          : `not selected: low marginal value or overlaps selected work (score ${s.score})`,
    });
  }

  // Order records inside each employer: highest-importance coverage first.
  const importanceOf = (r: ExperienceRecord) =>
    Math.max(0, ...r.responsibilityIds.map((id) => IMPORTANCE_WEIGHT[requirements.get(id)?.importance ?? "low"]));
  const selected = chosen
    .map((c) => c.record)
    .sort(
      (a, b) =>
        (employers.get(a.employerId)?.index ?? 9) - (employers.get(b.employerId)?.index ?? 9) ||
        importanceOf(b) - importanceOf(a)
    );

  const coveredIds = new Set(selected.flatMap((r) => r.responsibilityIds));
  const uncoveredRequirementIds = intel.requirements
    .filter((r) => (r.importance === "critical" || r.importance === "high") && !coveredIds.has(r.id))
    .map((r) => r.id);

  const byEvidence = { confirmed: 0, inferred: 0, hypothetical: 0 };
  selected.forEach((r) => (byEvidence[r.evidenceStatus] += 1));

  const stats: PoolStats = {
    proposed: intel.pool.length,
    valid: valid.length,
    rejected: decisions.filter((d) => d.reason.startsWith("rejected:") && !d.reason.includes("duplicate")).length,
    duplicates,
    selected: selected.length,
    byEvidence,
    perEmployer: candidate.employers.map((e) => ({
      employerId: e.id,
      proposed: intel.pool.filter((r) => r.employerId === e.id).length,
      selected: selected.filter((r) => r.employerId === e.id).length,
    })),
  };

  const blueprint = buildBlueprint(intel, candidate, selected, jdTechnologies, targetCompany);
  return { selected, decisions, stats, blueprint, uncoveredRequirementIds };
}

function buildBlueprint(
  intel: JdIntelligenceResponse,
  candidate: CandidateFacts,
  selected: ExperienceRecord[],
  jdTechnologies: string[],
  targetCompany: string
): Blueprint {
  const supported = new Map<string, string>();
  const add = (t: string) => {
    const key = t.trim().toLowerCase();
    if (key && !supported.has(key)) supported.set(key, t.trim());
  };
  selected.forEach((r) => r.technologies.forEach(add));
  candidate.employers.forEach((e) => e.technologies.forEach(add));
  candidate.profileSkills.forEach(add);

  const employers: BlueprintEmployer[] = candidate.employers.map((e, i) => {
    const records = selected.filter((r) => r.employerId === e.id);
    const responsibilityMap: Record<string, string[]> = {};
    records.forEach((r) =>
      r.responsibilityIds.forEach((id) => {
        (responsibilityMap[id] ||= []).push(r.id);
      })
    );
    const techCounts = new Map<string, number>();
    records.forEach((r) => r.technologies.forEach((t) => techCounts.set(t, (techCounts.get(t) || 0) + 1)));
    return {
      employerId: e.id,
      company: e.company,
      officialTitle: e.title,
      dates: `${e.startDate} - ${e.endDate}`,
      level: e.level,
      bulletBudget: Math.min(bulletLimitFor(i), Math.max(records.length, Math.min(2, records.length))),
      technicalFocus: [...techCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([t]) => t),
      records,
      responsibilityMap,
    };
  });

  const unsupportedJdTechnologies = jdTechnologies.filter((t) => !supported.has(t.toLowerCase()));
  const critical = intel.requirements.filter((r) => r.importance === "critical" && !r.gate).map((r) => r.id);

  return {
    target: {
      title: intel.role.title,
      seniority: intel.role.seniority,
      discipline: intel.role.primaryDiscipline,
      secondary: intel.role.secondaryDisciplines,
      domain: intel.role.domain,
    },
    identity: {
      officialTitle: candidate.employers[0]?.title || "Software Engineer",
      yearsPhrase: yearsPhrase(candidate),
      level: candidate.level,
    },
    employers,
    confirmedMetrics: candidate.confirmedMetrics.map((m) => ({
      id: m.id,
      employerId: m.employerId,
      value: m.raw,
      context: m.context,
    })),
    supportedTechnologies: [...supported.values()],
    unsupportedJdTechnologies,
    achievementPlan: candidate.confirmedMetrics.length
      ? "Use the confirmed metrics where they fit their original context; describe all other outcomes concretely without numbers."
      : "No confirmed metrics exist. Describe outcomes concretely and qualitatively (what changed, what stopped failing, who benefited) and use system scale only where a record states it. Do not use any numbers.",
    summaryDirection: `Identity: ${candidate.employers[0]?.title || "software engineer"} with ${yearsPhrase(candidate)} of experience, aligned to ${intel.role.primaryDiscipline} work in ${intel.role.domain || "the target domain"}. Lead with strengths that the most recent role's bullets demonstrate for: ${critical.join(", ") || "the top requirements"}.${targetCompany ? ` Never mention ${targetCompany}.` : ""}`,
    priorityRequirements: critical,
  };
}
