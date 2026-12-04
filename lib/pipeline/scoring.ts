/**
 * Responsibility-to-bullet coverage and multidimensional quality scoring.
 *
 * All scores are internal estimates of fit and content quality. They are not
 * an applicant tracking system's score and must never be presented as one.
 */
import type { CandidateFacts } from "./candidate";
import { SENIORITY_ORDER } from "./candidate";
import type { JdIntelligenceResponse, Requirement, ReviewResponse } from "./schemas";
import { BULLET_DIMENSIONS } from "./schemas";
import type { ResumeDocument } from "./resume";
import { allBullets } from "./resume";
import type { ValidationIssue } from "./validate";
import { SCORE_WEIGHTS } from "./config";
import type { JdKeyword } from "@/lib/ats/keywords";
import { buildTermMatcher, normalizeForMatch } from "@/lib/ats/keywords";
import { contentTokens, jaccard } from "./text";
import type { EligibilityGate } from "./jd-prep";

export type CoverageStatus = "full" | "partial" | "missing" | "unsupported";

export interface CoverageEntry {
  requirementId: string;
  text: string;
  type: Requirement["type"];
  importance: Requirement["importance"];
  priority: Requirement["priority"];
  category: Requirement["category"];
  gate: boolean;
  status: CoverageStatus;
  bulletIds: string[];
  /** Every demonstrating bullet rests on unconfirmed (inferred/hypothetical) evidence. */
  pendingConfirmation: boolean;
  /** Its signal terms appear only in Skills, not in any bullet. */
  skillsOnly: boolean;
  deterministicStatus: CoverageStatus;
  reviewerStatus: CoverageStatus | null;
  rationale: string;
}

/** Light suffix stripping so "queries"/"query" and "indexes"/"index" match. */
function stem(word: string): string {
  return word.replace(/(?:ies)$/, "y").replace(/(?:ing|ed|es|s)$/, "");
}

const STATUS_RANK: Record<CoverageStatus, number> = { unsupported: 0, missing: 1, partial: 2, full: 3 };
const IMPORTANCE_WEIGHT = { critical: 1, high: 0.7, medium: 0.4, low: 0.2 } as const;

function signalFound(signal: string, text: string): boolean {
  const s = signal.toLowerCase().trim();
  if (!s) return false;
  const t = text.toLowerCase();
  if (t.includes(s)) return true;
  // Multi-word signals: most content words present.
  const words = contentTokens(s);
  if (words.length >= 2) {
    const hits = words.filter((w) => t.includes(w.replace(/s$/, ""))).length;
    return hits / words.length >= 0.67;
  }
  return false;
}

export function buildCoverageMatrix(
  doc: ResumeDocument,
  requirements: Requirement[],
  corpus: string,
  plannerGaps: Set<string>,
  review: ReviewResponse | null,
  candidateYears: number | null = null
): CoverageEntry[] {
  const bullets = allBullets(doc);
  const skillText = doc.skills.flatMap((s) => s.items).join(", ");
  const reviewerById = new Map((review?.coverage || []).map((c) => [c.requirementId, c]));

  return requirements.map((req) => {
    const claimed = bullets.filter((b) => b.responsibilityIds.includes(req.id));
    const signals = req.signals.length ? req.signals : contentTokens(req.text).slice(0, 4);
    let status: CoverageStatus;
    let rationale: string;
    let bulletIds: string[] = [];

    const NUMBER_WORDS: Record<string, string> = { one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10", eleven: "11", twelve: "12", fifteen: "15" };
    const yearsText = req.text.toLowerCase().replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen)\b/g, (w) => NUMBER_WORDS[w]);
    const yearsMatch = yearsText.match(/\b(\d{1,2})\s*\+?\s*(?:or more\s+)?years?\b/i);
    if (req.gate && yearsMatch && candidateYears !== null) {
      // Years are compared numerically, never by text match.
      const needed = Number(yearsMatch[1]);
      const specialized = /\b(sre|site reliability|production engineering|cloud operations|platform|devops|security|machine learning|ml|data engineering|management|leadership|government|regulated)\b/i.test(req.text);
      if (candidateYears < needed) {
        status = "unsupported";
        rationale = `profile shows ${candidateYears} years; ${needed} required`;
      } else if (specialized) {
        status = "partial";
        rationale = `${candidateYears} years overall, but the profile does not show them in this specialization`;
      } else {
        status = "full";
        rationale = `profile shows ${candidateYears} years (${needed} required)`;
      }
    } else if (req.gate) {
      const met = signals.some((s) => signalFound(s, corpus));
      status = met ? "full" : "unsupported";
      rationale = met ? "candidate data shows this qualification" : "eligibility/specialized qualification not shown in candidate data";
      bulletIds = met ? claimed.map((b) => b.id) : [];
    } else if (claimed.length) {
      const substantive = claimed.filter(
        (b) => signals.some((s) => signalFound(s, b.text)) || jaccard(req.text, b.text) >= 0.12
      );
      bulletIds = claimed.map((b) => b.id);
      if (substantive.length) {
        status = "full";
        rationale = `demonstrated by ${substantive.map((b) => b.id).join(", ")}`;
      } else {
        status = "partial";
        rationale = "bullets are mapped to it but do not show its key aspects";
      }
    } else {
      const incidental = bullets.filter((b) => signals.filter((s) => signalFound(s, b.text)).length >= Math.max(1, Math.ceil(signals.length / 2)));
      if (incidental.length) {
        status = "partial";
        bulletIds = incidental.map((b) => b.id);
        rationale = "related work appears but is not aimed at this requirement";
      } else if (plannerGaps.has(req.id)) {
        status = "unsupported";
        rationale = "no credible candidate experience supports it";
      } else {
        status = "missing";
        rationale = "not demonstrated in the resume";
      }
    }

    const deterministicStatus = status;
    const reviewer = reviewerById.get(req.id);
    const reviewerStatus = (reviewer?.status as CoverageStatus | undefined) ?? null;
    // A mapped bullet that the independent reviewer judged as full evidence,
    // and that shares at least some of the requirement's vocabulary, counts as
    // full even when the long signal phrases are not quoted verbatim.
    if (reviewerStatus === "full" && status === "partial" && claimed.length && !req.gate) {
      const reqWords = new Set([...contentTokens(req.text), ...signals.flatMap((s) => contentTokens(s))].map(stem));
      const overlap = claimed.some((b) => new Set(contentTokens(b.text).map(stem).filter((w) => reqWords.has(w))).size >= 2);
      if (overlap) {
        status = "full";
        rationale = reviewer?.rationale || "independent review judged it demonstrated";
      }
    }
    if (reviewerStatus && !req.gate) {
      // The reviewer catches keyword-only "coverage"; the deterministic check
      // catches over-generous reviewers. The lower of the two wins.
      if (STATUS_RANK[reviewerStatus] < STATUS_RANK[status]) {
        status = reviewerStatus === "unsupported" && status !== "full" ? "unsupported" : reviewerStatus;
        rationale = reviewer?.rationale || rationale;
      } else if (reviewerStatus === "unsupported" && status === "missing") {
        status = "unsupported";
        rationale = reviewer?.rationale || rationale;
      }
    }

    const demonstrating = bullets.filter((b) => bulletIds.includes(b.id));
    const skillsOnly = status === "missing" && signals.some((s) => signalFound(s, skillText));

    return {
      requirementId: req.id,
      text: req.text,
      type: req.type,
      importance: req.importance,
      priority: req.priority,
      category: req.category,
      gate: req.gate,
      status,
      bulletIds,
      pendingConfirmation: demonstrating.length > 0 && demonstrating.every((b) => b.evidence !== "confirmed"),
      skillsOnly,
      deterministicStatus,
      reviewerStatus,
      rationale,
    };
  });
}

export interface KeywordAlignment {
  score: number;
  requiredDemonstrated: number;
  requiredListedOnly: number;
  requiredMissing: string[];
  preferredCovered: number;
  preferredTotal: number;
  requiredTotal: number;
  skillsOnly: string[];
  terms: Array<{ term: string; priority: string; inExperience: boolean; inSkills: boolean; inSummary: boolean }>;
}

/** Keyword alignment: a keyword in a bullet counts fully, Skills-only half, repeats never add. */
export function keywordAlignment(doc: ResumeDocument, keywords: JdKeyword[]): KeywordAlignment {
  const exp = normalizeForMatch(allBullets(doc).map((b) => b.text).join("\n"));
  const skills = normalizeForMatch(doc.skills.flatMap((s) => s.items).join(", "));
  const summary = normalizeForMatch(doc.summary.text);
  let earned = 0;
  let possible = 0;
  const terms = keywords.map((k) => {
    const m = buildTermMatcher(k.aliases);
    const inExperience = new RegExp(m.source).test(exp);
    const inSkills = new RegExp(m.source).test(skills);
    const inSummary = new RegExp(m.source).test(summary);
    const weight = k.priority === "required" ? 3 : 1;
    possible += weight;
    earned += inExperience ? weight : inSkills || inSummary ? weight * 0.5 : 0;
    return { term: k.term, priority: k.priority, inExperience, inSkills, inSummary };
  });
  const required = terms.filter((t) => t.priority === "required");
  const preferred = terms.filter((t) => t.priority === "preferred");
  return {
    score: possible ? Math.round((earned / possible) * 100) : 0,
    requiredDemonstrated: required.filter((t) => t.inExperience).length,
    requiredListedOnly: required.filter((t) => !t.inExperience && (t.inSkills || t.inSummary)).length,
    requiredMissing: required.filter((t) => !t.inExperience && !t.inSkills && !t.inSummary).map((t) => t.term),
    requiredTotal: required.length,
    preferredCovered: preferred.filter((t) => t.inExperience || t.inSkills || t.inSummary).length,
    preferredTotal: preferred.length,
    skillsOnly: terms.filter((t) => t.inSkills && !t.inExperience).map((t) => t.term),
    terms,
  };
}

export interface GateStatus {
  id: string;
  text: string;
  source: "jd-intelligence" | "deterministic";
  status: "met" | "unmet";
}

export function evaluateGates(
  requirements: Requirement[],
  detected: EligibilityGate[],
  coverage: CoverageEntry[]
): GateStatus[] {
  const out: GateStatus[] = requirements
    .filter((r) => r.gate && r.priority === "required")
    .map((r) => ({
      id: r.id,
      text: r.text,
      source: "jd-intelligence" as const,
      status: coverage.find((c) => c.requirementId === r.id)?.status === "full" ? ("met" as const) : ("unmet" as const),
    }));
  for (const g of detected) {
    const alreadyCovered = out.some((o) => jaccard(o.text, g.text) > 0.25 || o.text.toLowerCase().includes(g.kind));
    if (!alreadyCovered) out.push({ id: g.id, text: g.text, source: "deterministic", status: "unmet" });
  }
  return out;
}

export interface ScoreBreakdown {
  label: string;
  overall: number;
  dimensions: {
    requiredCoverage: number;
    responsibilityAlignment: number;
    evidenceConsistency: number;
    depthAndAchievement: number;
    seniority: number;
    preferredCoverage: number;
    writing: number;
    atsStructure: number;
  };
  separate: {
    keywordAlignment: number;
    responsibilityCoverage: number;
    candidateQualificationFit: number;
    technicalDepth: number;
    achievementQuality: number;
    writingQuality: number;
    seniority: number;
    pdfParseability: number | null;
  };
  weights: typeof SCORE_WEIGHTS;
  basis: "reviewer+deterministic" | "deterministic";
}

function coverageScore(entries: CoverageEntry[], filter: (e: CoverageEntry) => boolean, recency?: Map<string, number>): number {
  const relevant = entries.filter(filter);
  if (!relevant.length) return 100;
  let earned = 0;
  let possible = 0;
  for (const e of relevant) {
    const w = IMPORTANCE_WEIGHT[e.importance];
    possible += w;
    const credit = e.status === "full" ? 1 : e.status === "partial" ? 0.45 : 0;
    const recencyFactor = recency && e.bulletIds.length ? Math.max(...e.bulletIds.map((id) => recency.get(id) ?? 0.7)) : 1;
    earned += w * credit * recencyFactor;
  }
  return Math.round((earned / possible) * 100);
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const to100 = (score14: number) => Math.round(((score14 - 1) / 3) * 100);

/** Heuristic bullet depth/achievement estimate when no reviewer scores exist. */
function heuristicBulletScores(text: string): { depth: number; achievement: number } {
  const mechanism = /\b(idempot|queue|retry|cache|index|partition|schema|migration|webhook|event|stream|worker|consumer|failover|circuit|feature flag|canary|rollback|pipeline|trace|slo|alert|rbac|encryption|validation|transaction|async|contract|reconcil|backfill|dedup)\w*/gi;
  const outcome = /\b(so that|so |which|cutting|reducing|preventing|eliminating|removing|letting|enabling|without|instead of|no longer|before|after)\b/i;
  const m = new Set((text.match(mechanism) || []).map((x) => x.toLowerCase())).size;
  const depth = Math.min(100, 25 + m * 22);
  const achievement = Math.min(100, (outcome.test(text) ? 55 : 25) + (/\d/.test(text) ? 25 : 0));
  return { depth, achievement };
}

export function scoreResume(params: {
  doc: ResumeDocument;
  coverage: CoverageEntry[];
  issues: ValidationIssue[];
  review: ReviewResponse | null;
  candidate: CandidateFacts;
  intel: JdIntelligenceResponse;
  keywords: KeywordAlignment;
  pdfScore: number | null;
}): ScoreBreakdown {
  const { doc, coverage, issues, review, candidate, intel, keywords, pdfScore } = params;
  const bullets = allBullets(doc);
  const recency = new Map<string, number>();
  doc.roles.forEach((r, i) => r.bullets.forEach((b) => recency.set(b.id, [1, 0.85, 0.7][i] ?? 0.6)));

  const requiredCoverage = coverageScore(coverage, (e) => e.priority === "required" && !e.gate);
  const responsibilityAlignment = coverageScore(coverage, (e) => e.type === "responsibility" && !e.gate, recency);
  const preferredCoverage = coverageScore(coverage, (e) => e.priority === "preferred" && !e.gate);

  const evidenceWeight = { confirmed: 1, inferred: 0.75, hypothetical: 0.5 } as const;
  const evidenceAvg = bullets.length ? avg(bullets.map((b) => evidenceWeight[b.evidence])) : 0;
  const factualIssues = issues.filter((i) =>
    ["unsupported-metric", "unsupported-qualification", "unsupported-technology", "anachronism", "no-supporting-record", "employment-changed", "summary-inconsistent", "wrong-years", "unsupported-skill"].includes(i.code)
  );
  const consistency = Math.max(0, 1 - factualIssues.reduce((s, i) => s + (i.severity === "critical" ? 0.25 : 0.08), 0));
  const supportScores = review?.bullets.map((b) => b.scores.support) || [];
  const evidenceConsistency = Math.round(
    100 * (0.5 * evidenceAvg + 0.3 * consistency + 0.2 * (supportScores.length ? (avg(supportScores) - 1) / 3 : consistency))
  );

  let technicalDepth: number;
  let achievementQuality: number;
  let writingQuality: number;
  let reviewerSeniority: number | null = null;
  const writingIssues = issues.filter((i) =>
    ["weak-opener", "buzzword", "keyword-insertion", "tool-list", "jd-copy", "duplicate", "repeated-opener", "templated-structure", "length", "multi-sentence", "punctuation", "first-person", "broken-sentence", "sentence-start", "repeated-stack"].includes(i.code)
  );
  const deterministicWriting = Math.max(
    0,
    100 - writingIssues.reduce((s, i) => s + (i.severity === "critical" ? 20 : i.severity === "major" ? 7 : 2), 0)
  );

  if (review && review.bullets.length) {
    const scored = review.bullets.filter((b) => bullets.some((x) => x.id === b.bulletId));
    technicalDepth = to100(avg(scored.map((b) => avg([b.scores.specificity, b.scores.depth, b.scores.architecture, b.scores.ownership]))));
    achievementQuality = to100(avg(scored.map((b) => b.scores.achievement)));
    writingQuality = Math.round(0.6 * to100(avg(scored.map((b) => avg([b.scores.writing, b.scores.redundancy])))) + 0.4 * deterministicWriting);
    reviewerSeniority = to100(avg(scored.map((b) => b.scores.seniority)));
  } else {
    const h = bullets.map((b) => heuristicBulletScores(b.text));
    technicalDepth = Math.round(avg(h.map((x) => x.depth)));
    achievementQuality = Math.round(avg(h.map((x) => x.achievement)));
    writingQuality = deterministicWriting;
  }
  const depthAndAchievement = Math.round(0.6 * technicalDepth + 0.4 * achievementQuality);

  const targetIdx = SENIORITY_ORDER.indexOf(intel.role.seniority as any);
  const candIdx = SENIORITY_ORDER.indexOf(candidate.level);
  const diff = candIdx - targetIdx;
  let levelFit = diff === 0 ? 100 : diff === 1 ? 85 : diff >= 2 ? 65 : diff === -1 ? 70 : 40;
  if (intel.role.yearsRequired && candidate.exactYears < intel.role.yearsRequired) {
    levelFit -= Math.min(30, Math.round((intel.role.yearsRequired - candidate.exactYears) * 8));
  }
  const inflation = issues.filter((i) => i.code === "seniority-inflation" || i.code === "adopted-target-title").length;
  let seniority = Math.max(0, levelFit - inflation * 10);
  if (reviewerSeniority !== null) seniority = Math.round(0.5 * seniority + 0.5 * reviewerSeniority);

  const structuralIssues = issues.filter((i) => i.target === "employment" || i.code === "drafting-note").length;
  const atsStructure = Math.max(0, Math.min(100, (pdfScore ?? 85) - structuralIssues * 20));

  const dimensions = {
    requiredCoverage,
    responsibilityAlignment,
    evidenceConsistency,
    depthAndAchievement,
    seniority,
    preferredCoverage,
    writing: writingQuality,
    atsStructure,
  };
  const overall = Math.round(
    (Object.keys(SCORE_WEIGHTS) as Array<keyof typeof SCORE_WEIGHTS>).reduce((s, k) => s + SCORE_WEIGHTS[k] * dimensions[k], 0)
  );

  const gateCoverage = coverage.filter((c) => c.gate && c.priority === "required");
  const gatesMet = gateCoverage.length ? gateCoverage.filter((c) => c.status === "full").length / gateCoverage.length : 1;
  const candidateQualificationFit = Math.round(
    (0.45 * requiredCoverage + 0.25 * levelFit + 0.3 * gatesMet * 100) * (0.6 + 0.4 * evidenceAvg)
  );

  return {
    label: "Internal quality estimate — not an applicant tracking system score",
    overall,
    dimensions,
    separate: {
      keywordAlignment: keywords.score,
      responsibilityCoverage: responsibilityAlignment,
      candidateQualificationFit,
      technicalDepth,
      achievementQuality,
      writingQuality,
      seniority,
      pdfParseability: pdfScore,
    },
    weights: SCORE_WEIGHTS,
    basis: review ? "reviewer+deterministic" : "deterministic",
  };
}

export { BULLET_DIMENSIONS };
