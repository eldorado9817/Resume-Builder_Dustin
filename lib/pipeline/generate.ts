/**
 * The resume generation pipeline. Every provider and template goes through
 * this one function.
 *
 *   local   JD preparation (normalize, strip metadata, preliminary signals)
 *   AI #1   JD intelligence + temporary experience pool
 *   local   validate / dedupe / rank / coverage-aware selection / blueprint
 *   AI #2   writing: bullets → skills → summary, with record references
 *   local   ground-truth overlay, normalization, deterministic validation
 *   AI #3   independent review + targeted patches (mandatory in maximum mode)
 *   local   patch acceptance, final enforcement, coverage, scoring
 *   local   PDF render with page fitting + extracted-text validation
 *
 * The temporary experience pool exists only inside this call.
 */
import { buildCandidateFacts, CandidateFacts, ProfileData } from "./candidate";
import { prepareJd, PreparedJd } from "./jd-prep";
import {
  callStructured,
  CallRecord,
  StructuredOutputError,
  createLlmClient,
  LlmClient,
  ApiProvider,
} from "./llm";
import { INTELLIGENCE_SYSTEM_PROMPT, REVIEW_SYSTEM_PROMPT, WRITER_SYSTEM_PROMPT } from "./prompts";
import {
  ExperienceRecord,
  IntelligenceSchema,
  JdIntelligenceResponse,
  Requirement,
  ReviewResponse,
  ReviewSchema,
  WriterResponse,
  WriterSchema,
} from "./schemas";
import { evidenceCorpus, selectExperience, SelectionResult, yearsPhrase } from "./select";
import {
  allBullets,
  cloneDocument,
  emptyDocument,
  evidenceFor,
  LegacyResume,
  ResumeBullet,
  ResumeDocument,
  toLegacyResume,
} from "./resume";
import {
  issueCounts,
  validateBullet,
  validateDocument,
  validateSummary,
  ValidationContext,
  ValidationIssue,
} from "./validate";
import {
  buildCoverageMatrix,
  CoverageEntry,
  evaluateGates,
  GateStatus,
  keywordAlignment,
  KeywordAlignment,
  ScoreBreakdown,
  scoreResume,
} from "./scoring";
import { bulletLimitFor, GENERATOR_VERSION, GenerationMode, MAX_SKILL_CATEGORIES, MAX_SKILLS_PER_CATEGORY, MAX_TOKENS } from "./config";
import { ensureTerminalPeriod, extractNumbers, jaccard, normalizeProse, splitSentences, wordCount } from "./text";
import { renderResumePdf, PdfValidation } from "./pdf";
import { technologiesIn } from "./tech";
import { SENIORITY_ORDER } from "./candidate";
import { specializedTermsIn } from "./policy";

export interface GenerateInput {
  jd: string;
  profile: ProfileData | null | undefined;
  provider: ApiProvider;
  mode: GenerationMode;
  jobRole?: string;
  companyName?: string;
  template?: string;
  /** Injected in tests; defaults to the real provider client. */
  llm?: LlmClient;
  renderPdf?: boolean;
  now?: Date;
}

export interface RepairOperation {
  target: "bullet" | "summary" | "skills";
  id: string | null;
  action: "patched" | "removed" | "rejected-patch" | "skill-removed" | "summary-fallback" | "reverted";
  before?: string;
  after?: string;
  reason: string;
}

export interface BulletEvaluation {
  bulletId: string;
  employer: string;
  text: string;
  evidence: ResumeBullet["evidence"];
  origin: ResumeBullet["origin"];
  responsibilityIds: string[];
  scores: Record<string, number> | null;
  verdict: string | null;
  problems: string[];
  deterministicIssues: string[];
}

export interface GenerationReport {
  generatorVersion: string;
  mode: GenerationMode;
  provider: ApiProvider;
  model: string;
  generatedAt: string;
  readiness: {
    status: "ready" | "review-required" | "blocked";
    reasons: string[];
  };
  jd: {
    role: string;
    discipline: string;
    secondaryDisciplines: string[];
    domain: string;
    seniority: string;
    seniorityNote: string | null;
    yearsRequired: number | null;
    businessContext: string;
    businessObjectives: string[];
    removedMetadataLines: number;
  };
  candidate: { yearsOfExperience: number; exactYears: number; yearsPhrase: string; level: string; confirmedMetrics: number };
  requirements: Array<Pick<Requirement, "id" | "text" | "type" | "importance" | "priority" | "category" | "gate" | "signals">>;
  coverage: CoverageEntry[];
  gates: GateStatus[];
  qualificationGaps: Array<{ requirementId: string; text: string; importance: string; reason: string }>;
  pool: SelectionResult["stats"] & { decisions: SelectionResult["decisions"] };
  bullets: BulletEvaluation[];
  reviewState: {
    pendingConfirmation: Array<{ bulletId: string; employer: string; text: string; evidence: string; basis: string }>;
    measurementOpportunities: Array<{ bulletId: string | null; recordId: string; employer: string; opportunity: string }>;
  };
  metrics: {
    confirmedAvailable: Array<{ id: string; value: string; context: string }>;
    used: Array<{ bulletId: string; raw: string; metricId: string | null; valid: boolean }>;
  };
  keywords: KeywordAlignment;
  scores: { firstPass: ScoreBreakdown; final: ScoreBreakdown };
  repairs: RepairOperation[];
  review: { performed: boolean; reason: string; summary: ReviewResponse["summary"] | null; narrative: ReviewResponse["narrative"] | null; skills: ReviewResponse["skills"] | null };
  issues: { firstPass: ReturnType<typeof issueCounts>; final: ValidationIssue[] };
  pdf: PdfValidation | null;
  ai: {
    calls: CallRecord[];
    callCount: number;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    costUsd: number | null;
    latencyMs: number;
  };
  timings: Record<string, number>;
}

export interface GenerateOutput {
  resume: LegacyResume;
  document: ResumeDocument;
  report: GenerationReport;
  pdfBase64?: string;
  pdfError?: string;
}

function compactRecord(r: ExperienceRecord) {
  return {
    id: r.id,
    employerId: r.employerId,
    context: r.context,
    responsibilityIds: r.responsibilityIds,
    problem: r.problem,
    implementation: r.implementation,
    technologies: r.technologies,
    decisions: r.decisions,
    ownership: r.ownership,
    collaboration: r.collaboration,
    outcome: r.outcome,
  };
}

function buildIntelligencePrompt(prepared: PreparedJd, candidate: CandidateFacts): string {
  return JSON.stringify({
    jobDescription: prepared.text.slice(0, 14000),
    preliminarySignals: {
      requiredKeywords: prepared.analysis.required.map((k) => k.term).slice(0, 30),
      preferredKeywords: prepared.analysis.preferred.map((k) => k.term).slice(0, 20),
      detectedEligibilityGates: prepared.gates.map((g) => g.text),
      yearsRequiredDetected: prepared.yearsRequired,
    },
    candidate: {
      yearsOfExperience: candidate.yearsOfExperience,
      currentLevel: candidate.level,
      employers: candidate.employers.map((e) => ({
        id: e.id,
        officialTitle: e.title,
        company: e.company,
        startDate: e.startDate,
        endDate: e.endDate,
        level: e.level,
        description: e.description,
        confirmedHighlights: e.highlights,
        confirmedTechnologies: e.technologies,
      })),
      confirmedSkills: candidate.profileSkills,
      certifications: candidate.certifications,
      education: candidate.education.map((e) => e.degree),
    },
  });
}

function intelligenceCheck(candidate: CandidateFacts) {
  return (value: JdIntelligenceResponse): string | null => {
    const ids = new Set(candidate.employers.map((e) => e.id));
    const unknown = value.pool.filter((r) => !ids.has(r.employerId)).map((r) => r.employerId);
    if (unknown.length) return `pool uses unknown employerId(s) ${[...new Set(unknown)].join(", ")}; use ${[...ids].join(", ")}`;
    const missing = [...ids].filter((id) => !value.pool.some((r) => r.employerId === id));
    if (missing.length) return `no experience records for employer(s) ${missing.join(", ")}`;
    return null;
  };
}

/** Normalizes requirement ids and merges deterministic eligibility gates. */
function reconcileIntelligence(intel: JdIntelligenceResponse, prepared: PreparedJd): { intel: JdIntelligenceResponse; seniorityNote: string | null } {
  const seen = new Set<string>();
  const remap = new Map<string, string>();
  intel.requirements.forEach((r, i) => {
    const original = r.id;
    if (!r.id || seen.has(r.id)) r.id = `R${i + 1}x`;
    seen.add(r.id);
    if (original && original !== r.id) remap.set(original, r.id);
    if (r.category === "eligibility") r.gate = true;
  });

  for (const gate of prepared.gates) {
    const exists = intel.requirements.some((r) => r.gate && (jaccard(r.text, gate.text) > 0.2 || r.text.toLowerCase().includes(gate.kind)));
    if (!exists) {
      intel.requirements.push({
        id: gate.id,
        text: gate.text,
        type: "qualification",
        importance: "high",
        priority: "required",
        category: "eligibility",
        signals: [gate.kind === "govcloud" ? "GovCloud" : gate.kind === "fedramp" ? "FedRAMP" : gate.kind === "citizenship" ? "citizen" : gate.kind === "clearance" ? "clearance" : gate.kind],
        alternativeGroup: null,
        gate: true,
      });
    }
  }

  let seniorityNote: string | null = null;
  if (prepared.seniorityHint) {
    const ai = SENIORITY_ORDER.indexOf(intel.role.seniority);
    const hint = SENIORITY_ORDER.indexOf(prepared.seniorityHint as any);
    if (hint !== -1 && Math.abs(ai - hint) >= 2) {
      seniorityNote = `AI classified seniority as "${intel.role.seniority}" but the posting says "${prepared.seniorityHint}"; using the posting.`;
      intel.role.seniority = prepared.seniorityHint as any;
    }
  }
  if (!intel.role.yearsRequired && prepared.yearsRequired) intel.role.yearsRequired = prepared.yearsRequired;
  return { intel, seniorityNote };
}

function buildWriterPrompt(
  intel: JdIntelligenceResponse,
  selection: SelectionResult,
  candidate: CandidateFacts,
  targetCompany: string
): string {
  const bp = selection.blueprint;
  return JSON.stringify({
    target: bp.target,
    identity: bp.identity,
    requirements: intel.requirements
      .filter((r) => !r.gate)
      .map((r) => ({ id: r.id, text: r.text, importance: r.importance, priority: r.priority })),
    employers: bp.employers.map((e) => ({
      employerId: e.employerId,
      company: e.company,
      officialTitle: e.officialTitle,
      dates: e.dates,
      level: e.level,
      bulletBudget: e.bulletBudget,
      technicalFocus: e.technicalFocus,
      responsibilityMap: e.responsibilityMap,
      records: e.records.map(compactRecord),
    })),
    confirmedMetrics: bp.confirmedMetrics,
    achievementPlan: bp.achievementPlan,
    summaryDirection: bp.summaryDirection,
    supportedTechnologies: bp.supportedTechnologies,
    candidateConfirmedSkills: candidate.profileSkills,
    doNotMention: [targetCompany].filter(Boolean),
  });
}

function buildReviewPrompt(
  doc: ResumeDocument,
  intel: JdIntelligenceResponse,
  selection: SelectionResult,
  candidate: CandidateFacts,
  issues: ValidationIssue[],
  targetCompany: string
): string {
  return JSON.stringify({
    target: selection.blueprint.target,
    identity: selection.blueprint.identity,
    requirements: intel.requirements.map((r) => ({
      id: r.id,
      text: r.text,
      importance: r.importance,
      priority: r.priority,
      signals: r.signals,
      gate: r.gate,
    })),
    resume: {
      summary: doc.summary.text,
      roles: doc.roles.map((r) => ({
        employerId: r.employerId,
        company: r.company,
        officialTitle: r.title,
        dates: `${r.startDate} - ${r.endDate}`,
        bullets: r.bullets.map((b) => ({ bulletId: b.id, text: b.text, recordIds: b.recordIds, responsibilityIds: b.responsibilityIds })),
      })),
      skills: doc.skills,
    },
    records: selection.selected.map(compactRecord),
    confirmedMetrics: selection.blueprint.confirmedMetrics,
    candidateConfirmedSkills: candidate.profileSkills,
    deterministicFindings: issues
      .filter((i) => i.severity !== "minor")
      .map((i) => ({ target: i.target, id: i.id ?? null, code: i.code, message: i.message })),
    doNotMention: [targetCompany].filter(Boolean),
  });
}

const YEARS_PATTERN = /\b\d{1,2}\+?\s*(?:years|yrs)\b(\s+of)?/i;

function cleanSkills(doc: ResumeDocument, ctx: ValidationContext, repairs: RepairOperation[], extraRemove: string[] = []) {
  const bulletText = allBullets(doc).map((b) => b.text).join(" ");
  const support = [
    bulletText,
    ...[...ctx.records.values()].flatMap((r) => [r.technologies.join(", "), r.implementation]),
    ...ctx.candidate.employers.flatMap((e) => [...e.technologies, ...e.highlights]),
    ...ctx.candidate.profileSkills,
  ].join(" ; ");
  const supportLower = support.toLowerCase();
  const supportTech = technologiesIn(support);
  const remove = new Set(extraRemove.map((s) => s.toLowerCase()));
  const seen = new Set<string>();
  const next: ResumeDocument["skills"] = [];

  for (const group of doc.skills) {
    const items: string[] = [];
    for (const raw of group.items) {
      const item = normalizeProse(raw).replace(/[.;]$/, "");
      const key = item.toLowerCase();
      if (!item || seen.has(key)) continue;
      let reason: string | null = null;
      const probe = { ...doc, skills: [{ category: group.category, items: [item] }] };
      const problems = validateSkillsOnly(probe, ctx);
      if (remove.has(key) && !bulletText.toLowerCase().includes(key)) reason = "reviewer: irrelevant or unsupported";
      else if (problems) reason = problems;
      else {
        const techs = technologiesIn(item);
        const ok = techs.size
          ? [...techs].every((t) => supportTech.has(t))
          : supportLower.includes(key) || key.split(/[\s/&,-]+/).filter((w) => w.length > 3).some((w) => supportLower.includes(w));
        if (!ok) reason = "not supported by experience or profile";
      }
      if (reason) {
        repairs.push({ target: "skills", id: item, action: "skill-removed", reason });
        continue;
      }
      seen.add(key);
      items.push(item);
    }
    if (items.length) next.push({ category: normalizeProse(group.category), items: items.slice(0, MAX_SKILLS_PER_CATEGORY) });
  }
  doc.skills = next.slice(0, MAX_SKILL_CATEGORIES);
}

function validateSkillsOnly(doc: ResumeDocument, ctx: ValidationContext): string | null {
  const generic = /^(communication|teamwork|team player|problem[- ]solving|leadership|collaboration|time management|attention to detail|critical thinking|adaptability|self[- ]starter|fast learner|cross[- ]functional collaboration|stakeholder management|ownership)$/i;
  const item = doc.skills[0]?.items[0] || "";
  if (generic.test(item)) return "generic filler";
  const specialized = validateSummaryLikeSpecialized(item, ctx);
  return specialized;
}

function validateSummaryLikeSpecialized(text: string, ctx: ValidationContext): string | null {
  const unsupported = specializedTermsIn(text).filter((t) => !specializedTermsIn(ctx.corpus).includes(t));
  return unsupported.length ? `specialized qualification without evidence (${unsupported.join(", ")})` : null;
}

function buildDocument(
  writer: WriterResponse,
  candidate: CandidateFacts,
  selection: SelectionResult,
  requirementIds: Set<string>,
  ctx: ValidationContext,
  repairs: RepairOperation[]
): ResumeDocument {
  const doc = emptyDocument(candidate);
  const records = new Map(selection.selected.map((r) => [r.id, r]));
  doc.roles.forEach((role, index) => {
    const generated = writer.experience.find((e) => e.employerId === role.employerId);
    const budget = Math.max(1, Math.min(bulletLimitFor(index), selection.blueprint.employers[index]?.bulletBudget || bulletLimitFor(index)));
    const written = (generated?.bullets || []).filter((b) => b.text.trim());
    written.slice(budget).forEach((b, i) =>
      repairs.push({
        target: "bullet",
        id: `${role.employerId}-B${budget + i + 1}`,
        action: "removed",
        before: b.text,
        reason: `over the bullet budget of ${budget} for ${role.company}`,
      })
    );
    role.bullets = written
      .slice(0, budget)
      .map((b, i) => {
        const recordIds = b.recordIds.filter((id) => records.get(id)?.employerId === role.employerId);
        return {
          id: `${role.employerId}-B${i + 1}`,
          text: ensureTerminalPeriod(normalizeProse(b.text)),
          recordIds,
          responsibilityIds: b.responsibilityIds.filter((id) => requirementIds.has(id)),
          metricIds: b.metricIds,
          evidence: evidenceFor(recordIds, records),
          origin: "writer" as const,
        };
      });
  });
  doc.summary = {
    text: normalizeProse(writer.summary.text).replace(YEARS_PATTERN, (_m, of) => `${yearsPhrase(candidate)}${of || ""}`),
    recordIds: writer.summary.recordIds,
    origin: "writer",
  };
  doc.skills = writer.skills.map((s) => ({ category: s.category, items: s.items }));
  cleanSkills(doc, ctx, repairs);
  return doc;
}

function majorCount(issues: ValidationIssue[]) {
  return issues.filter((i) => i.severity === "major").length;
}
function criticalCount(issues: ValidationIssue[]) {
  return issues.filter((i) => i.severity === "critical").length;
}

function applyReview(
  doc: ResumeDocument,
  review: ReviewResponse,
  selection: SelectionResult,
  requirementIds: Set<string>,
  ctx: ValidationContext,
  repairs: RepairOperation[],
  candidate: CandidateFacts
): ResumeDocument {
  const next = cloneDocument(doc);
  const records = new Map(selection.selected.map((r) => [r.id, r]));
  const patched = new Set<string>();

  for (const patch of review.patches.slice(0, 10)) {
    if (patch.target === "summary") {
      const before = next.summary.text;
      const text = ensureTerminalPeriod(normalizeProse(patch.text)).replace(YEARS_PATTERN, (_m, of) => `${yearsPhrase(candidate)}${of || ""}`);
      const trial = cloneDocument(next);
      trial.summary = { text, recordIds: patch.recordIds, origin: "review-patch" };
      const oldIssues = validateSummary(next, ctx);
      const newIssues = validateSummary(trial, ctx);
      if (criticalCount(newIssues) === 0 && majorCount(newIssues) <= majorCount(oldIssues) && wordCount(text) >= 30) {
        next.summary = trial.summary;
        repairs.push({ target: "summary", id: null, action: "patched", before, after: text, reason: patch.reason });
      } else {
        repairs.push({ target: "summary", id: null, action: "rejected-patch", before, after: text, reason: `patch rejected: ${newIssues.map((i) => i.message).join("; ") || "lower quality"}` });
      }
      continue;
    }

    const role = next.roles.find((r) => r.bullets.some((b) => b.id === patch.bulletId));
    const bullet = role?.bullets.find((b) => b.id === patch.bulletId);
    if (!role || !bullet) {
      repairs.push({ target: "bullet", id: patch.bulletId, action: "rejected-patch", after: patch.text, reason: "patch references an unknown bullet" });
      continue;
    }
    const recordIds = patch.recordIds.filter((id) => records.get(id)?.employerId === role.employerId);
    const candidateBullet: ResumeBullet = {
      ...bullet,
      text: ensureTerminalPeriod(normalizeProse(patch.text)),
      recordIds: recordIds.length ? recordIds : bullet.recordIds,
      responsibilityIds: patch.responsibilityIds.filter((id) => requirementIds.has(id)).length
        ? patch.responsibilityIds.filter((id) => requirementIds.has(id))
        : bullet.responsibilityIds,
      evidence: evidenceFor(recordIds.length ? recordIds : bullet.recordIds, records),
      origin: "review-patch",
    };
    const oldIssues = validateBullet(bullet, role.employerId, ctx);
    const newIssues = validateBullet(candidateBullet, role.employerId, ctx);
    const duplicateOf = allBullets(next).find((b) => b.id !== bullet.id && jaccard(b.text, candidateBullet.text) >= 0.45);
    const newNumbers = extractNumbers(candidateBullet.text).filter((n) => !extractNumbers(bullet.text).some((o) => o.value === n.value));
    const rejection =
      criticalCount(newIssues) > 0
        ? newIssues.filter((i) => i.severity === "critical").map((i) => i.message).join("; ")
        : majorCount(newIssues) > majorCount(oldIssues)
          ? `introduces new problems: ${newIssues.filter((i) => i.severity === "major").map((i) => i.message).join("; ")}`
          : duplicateOf
            ? `duplicates ${duplicateOf.id}`
            : newNumbers.length && !candidateBullet.metricIds.length
              ? `adds figures (${newNumbers.map((n) => n.raw).join(", ")}) that are not confirmed metrics`
              : null;
    if (rejection) {
      repairs.push({ target: "bullet", id: bullet.id, action: "rejected-patch", before: bullet.text, after: candidateBullet.text, reason: rejection });
      continue;
    }
    role.bullets = role.bullets.map((b) => (b.id === bullet.id ? candidateBullet : b));
    patched.add(bullet.id);
    repairs.push({ target: "bullet", id: bullet.id, action: "patched", before: bullet.text, after: candidateBullet.text, reason: patch.reason || "reviewer repair" });
  }

  // Removals the reviewer asked for, when the role keeps enough content.
  for (const evaluation of review.bullets) {
    if (evaluation.verdict !== "remove" || patched.has(evaluation.bulletId)) continue;
    const role = next.roles.find((r) => r.bullets.some((b) => b.id === evaluation.bulletId));
    if (!role || role.bullets.length <= 2) continue;
    const bullet = role.bullets.find((b) => b.id === evaluation.bulletId)!;
    role.bullets = role.bullets.filter((b) => b.id !== evaluation.bulletId);
    repairs.push({ target: "bullet", id: bullet.id, action: "removed", before: bullet.text, reason: evaluation.problems.join("; ") || "reviewer: cannot be repaired honestly" });
  }

  cleanSkills(next, ctx, repairs, review.skills.remove);
  return next;
}

/** Last line of defense: nothing critical reaches the exported resume. */
function enforceFinal(doc: ResumeDocument, ctx: ValidationContext, repairs: RepairOperation[], candidate: CandidateFacts, intel: JdIntelligenceResponse) {
  for (const role of doc.roles) {
    const kept: ResumeBullet[] = [];
    for (const bullet of role.bullets) {
      const critical = validateBullet(bullet, role.employerId, ctx).filter((i) => i.severity === "critical");
      if (critical.length) {
        repairs.push({ target: "bullet", id: bullet.id, action: "removed", before: bullet.text, reason: `final gate: ${critical.map((i) => i.message).join("; ")}` });
        continue;
      }
      kept.push(bullet);
    }
    role.bullets = kept;
  }

  const summaryCritical = validateSummary(doc, ctx).filter((i) => i.severity === "critical");
  if (summaryCritical.length) {
    const before = doc.summary.text;
    const probe = (sentence: string) =>
      validateSummary({ ...doc, summary: { ...doc.summary, text: `${sentence} ${sentence}` } }, ctx).some(
        (i) => i.severity === "critical" && i.code !== "wrong-years"
      );
    const sentences = splitSentences(doc.summary.text).filter((s) => !probe(s));
    let text = sentences.join(" ");
    if (wordCount(text) < 25 || !YEARS_PATTERN.test(text)) {
      const identity = `${candidate.employers[0]?.title || "Software engineer"} with ${yearsPhrase(candidate)} of experience in ${intel.role.primaryDiscipline || "software"} engineering.`;
      text = [identity, ...sentences.filter((s) => !YEARS_PATTERN.test(s))].join(" ");
      doc.summary.origin = "fallback";
    }
    doc.summary.text = text;
    repairs.push({ target: "summary", id: null, action: "summary-fallback", before, after: text, reason: summaryCritical.map((i) => i.message).join("; ") });
  }
  cleanSkills(doc, ctx, repairs);
}

function readiness(
  doc: ResumeDocument,
  issues: ValidationIssue[],
  gates: GateStatus[],
  pdf: PdfValidation | null,
  pdfError: string | undefined,
  renderPdf: boolean
): GenerationReport["readiness"] {
  const reasons: string[] = [];
  let status: GenerationReport["readiness"]["status"] = "ready";
  const critical = issues.filter((i) => i.severity === "critical");
  if (critical.length) {
    status = "blocked";
    reasons.push(`${critical.length} critical issue(s) remain`);
  }
  if (renderPdf && (pdfError || (pdf && !pdf.ok))) {
    status = "blocked";
    reasons.push(pdfError ? `PDF failed: ${pdfError}` : `PDF validation failed: ${pdf!.problems.join("; ")}`);
  }
  const pending = allBullets(doc).filter((b) => b.evidence !== "confirmed");
  if (pending.length) {
    if (status === "ready") status = "review-required";
    reasons.push(`${pending.length} bullet(s) describe suggested work that the candidate has not confirmed`);
  }
  const unmet = gates.filter((g) => g.status === "unmet");
  if (unmet.length) {
    if (status === "ready") status = "review-required";
    reasons.push(`eligibility gap(s): ${unmet.map((g) => g.text).join(" | ")}`);
  }
  const factual = issues.filter((i) => i.severity === "major" && /unsupported|no-supporting|seniority|inconsistent/.test(i.code));
  if (factual.length) {
    if (status === "ready") status = "review-required";
    reasons.push(`${factual.length} support/consistency finding(s) need a look`);
  }
  return { status, reasons };
}

export async function generateResume(input: GenerateInput): Promise<GenerateOutput> {
  const timings: Record<string, number> = {};
  const started = Date.now();
  let mark = started;
  const lap = (name: string) => {
    const now = Date.now();
    timings[name] = now - mark;
    mark = now;
  };

  const llm = input.llm ?? createLlmClient(input.provider);
  const calls: CallRecord[] = [];
  const repairs: RepairOperation[] = [];
  const candidate = buildCandidateFacts(input.profile, input.now);
  if (!candidate.employers.length) throw new Error("The profile has no employment history. Add at least one company on the Profile page.");

  const targetCompany = (input.companyName || "").trim();
  const prepared = prepareJd(input.jd, { excludeTerms: [targetCompany, input.jobRole || ""].filter(Boolean) });
  lap("jdPreparation");

  // AI call 1 — JD intelligence and the temporary experience pool.
  const rawIntel = await callStructured(llm, {
    label: "jd-intelligence",
    system: INTELLIGENCE_SYSTEM_PROMPT,
    user: buildIntelligencePrompt(prepared, candidate),
    schema: IntelligenceSchema,
    maxTokens: MAX_TOKENS.intelligence,
    log: calls,
    check: intelligenceCheck(candidate),
  });
  const { intel, seniorityNote } = reconcileIntelligence(rawIntel, prepared);
  if (input.jobRole?.trim()) intel.role.title = input.jobRole.trim();
  lap("aiIntelligence");

  const requirementIds = new Set(intel.requirements.map((r) => r.id));
  const jdTechnologies = [...technologiesIn(prepared.text)];
  const selection = selectExperience(intel, candidate, jdTechnologies, targetCompany);
  if (!selection.selected.length) throw new Error("No usable experience records were produced for this job. Try again or check the profile.");
  lap("selection");

  const ctx: ValidationContext = {
    candidate,
    records: new Map(selection.selected.map((r) => [r.id, r])),
    requirements: intel.requirements,
    jdLines: [...prepared.duties.responsibilities, ...prepared.duties.requirements, ...intel.requirements.map((r) => r.text)],
    targetCompany,
    targetTitle: intel.role.title,
    corpus: evidenceCorpus(candidate),
  };

  // AI call 2 — writing.
  const writer = await callStructured(llm, {
    label: "resume-writer",
    system: WRITER_SYSTEM_PROMPT,
    user: buildWriterPrompt(intel, selection, candidate, targetCompany),
    schema: WriterSchema,
    maxTokens: MAX_TOKENS.writer,
    log: calls,
    check: (w) => {
      const ids = new Set(candidate.employers.map((e) => e.id));
      const missing = [...ids].filter((id) => !w.experience.some((e) => e.employerId === id && e.bullets.length));
      return missing.length ? `no bullets for employer(s) ${missing.join(", ")}` : null;
    },
  });
  let doc = buildDocument(writer, candidate, selection, requirementIds, ctx, repairs);
  if (!allBullets(doc).length) {
    throw new StructuredOutputError("resume-writer", "the writer returned no experience bullets", JSON.stringify(writer).slice(0, 500));
  }
  lap("aiWriter");

  const firstIssues = validateDocument(doc, ctx);
  const plannerGaps = new Set([...intel.gaps.map((g) => g.requirementId), ...selection.uncoveredRequirementIds]);
  const firstCoverage = buildCoverageMatrix(doc, intel.requirements, ctx.corpus, plannerGaps, null, candidate.exactYears);
  const firstKeywords = keywordAlignment(doc, prepared.analysis.keywords);
  const firstScore = scoreResume({ doc, coverage: firstCoverage, issues: firstIssues, review: null, candidate, intel, keywords: firstKeywords, pdfScore: null });
  lap("validation");

  // AI call 3 — independent review and targeted repair.
  let review: ReviewResponse | null = null;
  const needsRepair = firstIssues.some((i) => i.severity !== "minor");
  const runReview = input.mode === "maximum" || needsRepair;
  let reviewReason = input.mode === "maximum" ? "mandatory in maximum-quality mode" : needsRepair ? "standard mode: deterministic findings need semantic repair" : "standard mode: no findings needed repair";
  if (runReview) {
    try {
      review = await callStructured(llm, {
        label: "expert-review",
        system: REVIEW_SYSTEM_PROMPT,
        user: buildReviewPrompt(doc, intel, selection, candidate, firstIssues, targetCompany),
        schema: ReviewSchema,
        maxTokens: MAX_TOKENS.review,
        log: calls,
      });
      const repaired = applyReview(doc, review, selection, requirementIds, ctx, repairs, candidate);
      const repairedIssues = validateDocument(repaired, ctx);
      // Accept the repaired document only if it does not add critical problems
      // and does not lose more than it fixes.
      if (criticalCount(repairedIssues) <= criticalCount(firstIssues) && majorCount(repairedIssues) <= majorCount(firstIssues) + 1) {
        doc = repaired;
      } else {
        repairs.push({ target: "bullet", id: null, action: "reverted", reason: "the repaired resume had more critical/major issues than the first pass; kept the first pass" });
      }
    } catch (error) {
      reviewReason = `review failed (${error instanceof Error ? error.message : String(error)}); first pass kept`;
      review = null;
    }
  }
  lap("aiReview");

  enforceFinal(doc, ctx, repairs, candidate, intel);
  const finalIssues = validateDocument(doc, ctx);
  lap("finalValidation");

  const resume = toLegacyResume(doc);
  let pdfBase64: string | undefined;
  let pdfError: string | undefined;
  let pdf: PdfValidation | null = null;
  const renderPdf = input.renderPdf !== false;
  if (renderPdf) {
    try {
      const rendered = await renderResumePdf(resume, input.template || "standard");
      pdfBase64 = rendered.pdfBase64;
      pdf = rendered.validation;
    } catch (error) {
      pdfError = error instanceof Error ? error.message : "PDF generation failed. Ensure Puppeteer/Chromium is installed.";
    }
  }
  lap("pdf");

  const coverage = buildCoverageMatrix(doc, intel.requirements, ctx.corpus, plannerGaps, review, candidate.exactYears);
  const keywords = keywordAlignment(doc, prepared.analysis.keywords);
  const finalScore = scoreResume({ doc, coverage, issues: finalIssues, review, candidate, intel, keywords, pdfScore: pdf ? pdf.score : null });
  const gates = evaluateGates(intel.requirements, prepared.gates, coverage);

  const reviewById = new Map((review?.bullets || []).map((b) => [b.bulletId, b]));
  const bulletEvaluations: BulletEvaluation[] = doc.roles.flatMap((role) =>
    role.bullets.map((b) => {
      const r = reviewById.get(b.id);
      return {
        bulletId: b.id,
        employer: role.company,
        text: b.text,
        evidence: b.evidence,
        origin: b.origin,
        responsibilityIds: b.responsibilityIds,
        // Reviewer scores describe the text it saw; patched bullets were re-validated deterministically.
        scores: r && b.origin === "writer" ? r.scores : null,
        verdict: r?.verdict ?? null,
        problems: r?.problems ?? [],
        deterministicIssues: finalIssues.filter((i) => i.id === b.id).map((i) => `${i.severity}: ${i.message}`),
      };
    })
  );

  const records = new Map(selection.selected.map((r) => [r.id, r]));
  const companyOf = (employerId: string) => candidate.employers.find((e) => e.id === employerId)?.company || employerId;
  const pendingConfirmation = doc.roles.flatMap((role) =>
    role.bullets
      .filter((b) => b.evidence !== "confirmed")
      .map((b) => ({
        bulletId: b.id,
        employer: role.company,
        text: b.text,
        evidence: b.evidence,
        basis: b.recordIds.map((id) => records.get(id)?.evidenceBasis || records.get(id)?.context || "").filter(Boolean).join(" / ") || "suggested scenario",
      }))
  );
  const measurementOpportunities = selection.selected.flatMap((r) =>
    r.measurementOpportunities.map((opportunity) => ({
      bulletId: allBullets(doc).find((b) => b.recordIds.includes(r.id))?.id ?? null,
      recordId: r.id,
      employer: companyOf(r.employerId),
      opportunity,
    }))
  ).filter((m) => m.bulletId);

  const metricsUsed = allBullets(doc).flatMap((b) =>
    extractNumbers(b.text).map((n) => {
      const match = candidate.confirmedMetrics.find((m) => m.value === n.value);
      return { bulletId: b.id, raw: n.raw, metricId: match?.id ?? null, valid: Boolean(match) };
    })
  );

  const qualificationGaps = [
    ...coverage
      .filter((c) => (c.status === "unsupported" || c.status === "missing") && (c.importance === "critical" || c.importance === "high" || c.gate))
      .map((c) => ({
        requirementId: c.requirementId,
        text: c.text,
        importance: c.importance,
        reason: intel.gaps.find((g) => g.requirementId === c.requirementId)?.reason || c.rationale,
      })),
  ];
  if (intel.role.yearsRequired && candidate.exactYears < intel.role.yearsRequired) {
    qualificationGaps.push({
      requirementId: "years",
      text: `${intel.role.yearsRequired}+ years of experience`,
      importance: "high",
      reason: `profile shows ${candidate.exactYears} years`,
    });
  }

  const totals = calls.reduce(
    (t, c) => ({
      input: t.input + c.usage.inputTokens,
      output: t.output + c.usage.outputTokens,
      cache: t.cache + c.usage.cacheReadTokens,
      cost: c.costUsd === null || t.cost === null ? null : t.cost + c.costUsd,
      latency: t.latency + c.latencyMs,
    }),
    { input: 0, output: 0, cache: 0, cost: 0 as number | null, latency: 0 }
  );
  timings.total = Date.now() - started;

  const report: GenerationReport = {
    generatorVersion: GENERATOR_VERSION,
    mode: input.mode,
    provider: llm.provider,
    model: calls[calls.length - 1]?.model || llm.model,
    generatedAt: new Date().toISOString(),
    readiness: readiness(doc, finalIssues, gates, pdf, pdfError, renderPdf),
    jd: {
      role: intel.role.title,
      discipline: intel.role.primaryDiscipline,
      secondaryDisciplines: intel.role.secondaryDisciplines,
      domain: intel.role.domain,
      seniority: intel.role.seniority,
      seniorityNote,
      yearsRequired: intel.role.yearsRequired,
      businessContext: intel.role.businessContext,
      businessObjectives: intel.businessObjectives,
      removedMetadataLines: prepared.removedLines.length,
    },
    candidate: {
      yearsOfExperience: candidate.yearsOfExperience,
      exactYears: candidate.exactYears,
      yearsPhrase: yearsPhrase(candidate),
      level: candidate.level,
      confirmedMetrics: candidate.confirmedMetrics.length,
    },
    requirements: intel.requirements.map(({ id, text, type, importance, priority, category, gate, signals }) => ({ id, text, type, importance, priority, category, gate, signals })),
    coverage,
    gates,
    qualificationGaps,
    pool: { ...selection.stats, decisions: selection.decisions },
    bullets: bulletEvaluations,
    reviewState: { pendingConfirmation, measurementOpportunities },
    metrics: {
      confirmedAvailable: candidate.confirmedMetrics.map((m) => ({ id: m.id, value: m.raw, context: m.context })),
      used: metricsUsed,
    },
    keywords,
    scores: { firstPass: firstScore, final: finalScore },
    repairs,
    review: {
      performed: Boolean(review),
      reason: reviewReason,
      summary: review?.summary ?? null,
      narrative: review?.narrative ?? null,
      skills: review?.skills ?? null,
    },
    issues: { firstPass: issueCounts(firstIssues), final: finalIssues },
    pdf,
    ai: {
      calls,
      callCount: calls.length,
      inputTokens: totals.input,
      outputTokens: totals.output,
      cacheReadTokens: totals.cache,
      costUsd: totals.cost === null ? null : Math.round(totals.cost * 10000) / 10000,
      latencyMs: totals.latency,
    },
    timings,
  };

  return { resume, document: doc, report, pdfBase64, pdfError };
}
