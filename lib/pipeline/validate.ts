/**
 * Deterministic structural and factual validation of a resume document.
 *
 * The model is told the rules; this module checks them. Issues carry a
 * severity: critical issues may never reach an application-ready resume,
 * major issues lower quality scores and are sent to the reviewer, minor ones
 * are reported.
 */
import type { CandidateFacts } from "./candidate";
import type { ExperienceRecord, Requirement } from "./schemas";
import type { ResumeBullet, ResumeDocument } from "./resume";
import { allBullets } from "./resume";
import { BULLET_WORDS, DUPLICATE_SIMILARITY, MAX_SKILL_CATEGORIES, MAX_SKILLS_PER_CATEGORY, SUMMARY_WORDS } from "./config";
import {
  extractNumbers,
  findDraftingMarker,
  jaccard,
  ngrams,
  splitSentences,
  wordCount,
  NumericClaim,
} from "./text";
import { BUZZWORDS, LEADERSHIP_CLAIM, WEAK_OPENERS, specializedTermsIn, techAvailabilityViolation } from "./policy";
import { capitalizedConceptsMidSentence, technologiesIn } from "./tech";
import { SENIORITY_ORDER } from "./candidate";

export type Severity = "critical" | "major" | "minor";

export interface ValidationIssue {
  code: string;
  severity: Severity;
  target: "bullet" | "summary" | "skills" | "employment" | "document";
  id?: string;
  message: string;
}

export interface ValidationContext {
  candidate: CandidateFacts;
  records: Map<string, ExperienceRecord>;
  requirements: Requirement[];
  /** JD responsibility and requirement lines, for copy detection. */
  jdLines: string[];
  targetCompany: string;
  targetTitle: string;
  corpus: string;
}

const BROKEN_TECH_NAME = /\b(?:Node|Next|Nest|Vue|React|Express|Three|Socket)\s*\.\s+js\b|\b(?:Node|Next)\s+\.js\b|\bASP\s*\.\s+NET\b|(?<![A-Za-z.])\.\s+NET\b|(?<![A-Za-z.])js\b(?![.\w])/;
const DANGLING_END = /\b(?:and|or|with|for|to|of|in|on|by|the|a|an|using|via|across|from|into|while|which|that)\s*[.!?]?$/i;
const CONSEQUENCE_CLAUSE = /,\s+(?:so|so that|enabling|allowing|making|giving|helping|ensuring|reducing|cutting|improving|letting)\b[^,]*$/i;
const FIRST_PERSON = /\b(?:I|me|my|mine|we|our|us)\b/;
const GENERIC_SKILLS =
  /^(communication|teamwork|team player|problem[- ]solving|leadership|collaboration|time management|attention to detail|critical thinking|adaptability|work ethic|self[- ]starter|fast learner|multitasking|interpersonal skills|creativity|organization|hard[- ]working|cross[- ]functional collaboration|stakeholder management|ownership|mentoring)$/i;

function opener(text: string): string {
  return (text.trim().split(/\s+/)[0] || "").toLowerCase().replace(/[^a-z-]/g, "");
}

function metricMatches(claim: NumericClaim, confirmed: CandidateFacts["confirmedMetrics"]): boolean {
  return confirmed.some(
    (m) => Math.abs(m.value - claim.value) < 1e-9 && (m.unit === claim.unit || !m.unit || !claim.unit || m.unit.replace("+", "") === claim.unit.replace("+", ""))
  );
}

function allowedTechnologies(ctx: ValidationContext, employerId: string, recordIds: string[]): Set<string> {
  const employer = ctx.candidate.employers.find((e) => e.id === employerId);
  const pieces = [
    ...(employer?.technologies || []),
    ...(employer?.highlights || []),
    ...ctx.candidate.profileSkills,
    ...recordIds.flatMap((id) => {
      const r = ctx.records.get(id);
      return r ? [r.technologies.join(", "), r.implementation, r.context, r.decisions] : [];
    }),
  ];
  return technologiesIn(pieces.join(" ; "));
}

export function validateBullet(
  bullet: ResumeBullet,
  employerId: string,
  ctx: ValidationContext
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const add = (code: string, severity: Severity, message: string) =>
    issues.push({ code, severity, target: "bullet", id: bullet.id, message });
  const text = bullet.text;
  const employer = ctx.candidate.employers.find((e) => e.id === employerId);

  const marker = findDraftingMarker(text);
  if (marker) add("drafting-note", "critical", `contains drafting text "${marker}"`);

  if (ctx.targetCompany.length >= 3 && new RegExp(`\\b${ctx.targetCompany.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(text)) {
    add("target-company", "critical", `mentions the company being applied to (${ctx.targetCompany})`);
  }

  const corpusSpecialized = specializedTermsIn(ctx.corpus);
  const unsupportedSpecial = specializedTermsIn(text).filter((t) => !corpusSpecialized.includes(t));
  if (unsupportedSpecial.length) {
    add("unsupported-qualification", "critical", `claims ${unsupportedSpecial.join(", ")} without candidate evidence`);
  }

  if (employer) {
    const era = techAvailabilityViolation(text, employer.end);
    if (era) add("anachronism", "critical", `${era} did not exist during this role (${employer.startDate}–${employer.endDate})`);
  }

  for (const claim of extractNumbers(text)) {
    if (!metricMatches(claim, ctx.candidate.confirmedMetrics.filter((m) => !employer || m.employerId === employer.id))) {
      add("unsupported-metric", "critical", `figure "${claim.raw}" is not a confirmed candidate metric`);
    }
  }
  const unknownMetricIds = bullet.metricIds.filter((id) => !ctx.candidate.confirmedMetrics.some((m) => m.id === id));
  if (unknownMetricIds.length) add("unknown-metric-id", "major", `references unknown metric ids ${unknownMetricIds.join(", ")}`);

  const validRecords = bullet.recordIds.filter((id) => ctx.records.get(id)?.employerId === employerId);
  if (!validRecords.length) {
    add("no-supporting-record", "major", "is not linked to a selected experience record for this employer");
  } else {
    const allowed = allowedTechnologies(ctx, employerId, validRecords);
    const unsupportedTech = [...technologiesIn(text)].filter((t) => !allowed.has(t));
    if (unsupportedTech.length) add("unsupported-technology", "major", `names ${unsupportedTech.join(", ")}, which its record does not support`);
  }

  if (employer && SENIORITY_ORDER.indexOf(employer.level) < SENIORITY_ORDER.indexOf("senior") && LEADERSHIP_CLAIM.test(text)) {
    add("seniority-inflation", "major", `leadership claim under the official title "${employer.title}"`);
  }

  // Sentence form.
  if (BROKEN_TECH_NAME.test(text)) add("broken-sentence", "critical", "contains a broken technology name (e.g. \"Node. js\")");
  if (DANGLING_END.test(text.trim())) add("broken-sentence", "critical", "ends mid-phrase");
  if (!/^[A-Z]/.test(text.trim())) add("sentence-start", "major", "does not start with a capitalized verb");
  if ((text.match(/\(/g) || []).length !== (text.match(/\)/g) || []).length) add("unbalanced", "major", "has unbalanced parentheses");
  if (splitSentences(text).length > 1) add("multi-sentence", "minor", "is more than one sentence");
  if (/\.\.|,,|\s[,.;]/.test(text)) add("punctuation", "minor", "has doubled or misplaced punctuation");
  if (FIRST_PERSON.test(text)) add("first-person", "major", "uses first person");

  const words = wordCount(text);
  if (words < BULLET_WORDS.hardMin || words > BULLET_WORDS.hardMax) add("length", "major", `${words} words (target ${BULLET_WORDS.min}-${BULLET_WORDS.max})`);
  else if (words < BULLET_WORDS.min - 2 || words > BULLET_WORDS.max + 3) add("length", "minor", `${words} words (target ${BULLET_WORDS.min}-${BULLET_WORDS.max})`);

  if (WEAK_OPENERS.test(text.trim())) add("weak-opener", "major", `opens with a weak verb ("${opener(text)}")`);
  const buzz = text.match(BUZZWORDS);
  if (buzz) add("buzzword", "minor", `uses filler: ${[...new Set(buzz.map((b) => b.toLowerCase()))].join(", ")}`);

  const concepts = capitalizedConceptsMidSentence(text);
  if (concepts.length) add("keyword-insertion", "major", `capitalized keyword phrase mid-sentence: ${concepts.join(", ")}`);
  if (technologiesIn(text).size > 4) add("tool-list", "major", `names ${technologiesIn(text).size} technologies in one bullet`);

  // JD copied into the past tense.
  const bulletGrams5 = ngrams(text, 5);
  const bulletGrams4 = ngrams(text, 4);
  for (const line of ctx.jdLines) {
    const lineGrams5 = ngrams(line, 5);
    const lineGrams4 = ngrams(line, 4);
    let shared5 = 0;
    let shared4 = 0;
    bulletGrams5.forEach((g) => (lineGrams5.has(g) ? (shared5 += 1) : null));
    bulletGrams4.forEach((g) => (lineGrams4.has(g) ? (shared4 += 1) : null));
    // Short JD lines: reusing 40% of the line's phrasing is a copy.
    const proportional = lineGrams4.size > 0 && shared4 >= 2 && shared4 / lineGrams4.size >= 0.4;
    if (shared5 >= 2 || proportional || jaccard(line, text) >= 0.6) {
      add("jd-copy", "major", `restates the JD line "${line.slice(0, 80)}${line.length > 80 ? "…" : ""}"`);
      break;
    }
  }
  return issues;
}

export function validateDocument(doc: ResumeDocument, ctx: ValidationContext): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  // Employment ground truth.
  ctx.candidate.employers.forEach((e) => {
    const role = doc.roles.find((r) => r.employerId === e.id);
    if (!role) {
      issues.push({ code: "missing-role", severity: "critical", target: "employment", id: e.id, message: `${e.company} is missing` });
      return;
    }
    for (const [field, expected] of [
      ["title", e.title],
      ["company", e.company],
      ["startDate", e.startDate],
      ["endDate", e.endDate],
      ["location", e.location],
    ] as const) {
      if ((role as any)[field] !== expected) {
        issues.push({
          code: "employment-changed",
          severity: "critical",
          target: "employment",
          id: e.id,
          message: `${field} changed from "${expected}" to "${(role as any)[field]}"`,
        });
      }
    }
  });

  // Bullets.
  for (const role of doc.roles) {
    for (const bullet of role.bullets) issues.push(...validateBullet(bullet, role.employerId, ctx));
    const consequence = role.bullets.filter((b) => CONSEQUENCE_CLAUSE.test(b.text.replace(/\.$/, ""))).length;
    if (consequence > 2) {
      issues.push({ code: "templated-structure", severity: "minor", target: "bullet", id: role.employerId, message: `${consequence} bullets in ${role.company} end in the same trailing-consequence clause` });
    }
  }

  const bullets = allBullets(doc);
  for (let i = 0; i < bullets.length; i++) {
    for (let j = i + 1; j < bullets.length; j++) {
      if (jaccard(bullets[i].text, bullets[j].text) >= DUPLICATE_SIMILARITY - 0.1) {
        issues.push({ code: "duplicate", severity: "major", target: "bullet", id: bullets[j].id, message: `repeats ${bullets[i].id}` });
      }
    }
  }
  const openers = new Map<string, string[]>();
  bullets.forEach((b) => openers.set(opener(b.text), [...(openers.get(opener(b.text)) || []), b.id]));
  openers.forEach((ids, verb) => {
    if (verb && ids.length > 2) {
      issues.push({ code: "repeated-opener", severity: "minor", target: "bullet", id: ids[2], message: `"${verb}" opens ${ids.length} bullets` });
    }
  });
  // Same technology sequence across different employers.
  const sequences = new Map<string, string>();
  for (const role of doc.roles) {
    for (const b of role.bullets) {
      const techs = [...technologiesIn(b.text)].sort();
      if (techs.length < 2) continue;
      const key = techs.join("|");
      const prior = sequences.get(key);
      if (prior && prior !== role.employerId) {
        issues.push({ code: "repeated-stack", severity: "minor", target: "bullet", id: b.id, message: `repeats the technology set ${techs.join(" + ")} from another employer` });
      }
      sequences.set(key, role.employerId);
    }
  }

  issues.push(...validateSummary(doc, ctx));
  issues.push(...validateSkills(doc, ctx));
  return issues;
}

export function validateSummary(doc: ResumeDocument, ctx: ValidationContext): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const add = (code: string, severity: Severity, message: string) => issues.push({ code, severity, target: "summary", message });
  const text = doc.summary.text;
  if (!text.trim()) {
    add("missing-summary", "major", "summary is empty");
    return issues;
  }
  const marker = findDraftingMarker(text);
  if (marker) add("drafting-note", "critical", `contains drafting text "${marker}"`);
  if (ctx.targetCompany.length >= 3 && text.toLowerCase().includes(ctx.targetCompany.toLowerCase())) {
    add("target-company", "critical", "mentions the company being applied to");
  }
  const words = wordCount(text);
  if (words < SUMMARY_WORDS.hardMin || words > SUMMARY_WORDS.hardMax) add("length", "major", `${words} words (target ${SUMMARY_WORDS.min}-${SUMMARY_WORDS.max})`);
  else if (words < SUMMARY_WORDS.min || words > SUMMARY_WORDS.max) add("length", "minor", `${words} words (target ${SUMMARY_WORDS.min}-${SUMMARY_WORDS.max})`);
  const sentences = splitSentences(text);
  if (sentences.length < 2 || sentences.length > 3) add("sentence-count", "minor", `${sentences.length} sentences (target 2-3)`);
  if (BROKEN_TECH_NAME.test(text)) add("broken-sentence", "critical", "contains a broken technology name");
  if (sentences.some((s) => DANGLING_END.test(s.trim()))) add("broken-sentence", "critical", "a sentence ends mid-phrase");
  if (FIRST_PERSON.test(text)) add("first-person", "major", "uses first person");

  const years = [...text.matchAll(/\b(\d{1,2})\+?\s*(?:years|yrs)\b/gi)].map((m) => Number(m[1]));
  if (!years.length) add("years-missing", "major", "does not state years of experience");
  for (const y of years) {
    if (y !== ctx.candidate.yearsOfExperience) {
      add("wrong-years", "critical", `states ${y} years; the profile supports ${ctx.candidate.yearsOfExperience}`);
    }
  }

  const officialTitles = ctx.candidate.employers.map((e) => e.title.toLowerCase());
  const target = ctx.targetTitle.trim().toLowerCase();
  if (target && text.toLowerCase().includes(target) && !officialTitles.some((t) => t.includes(target) || target.includes(t))) {
    add("adopted-target-title", "major", `uses the target title "${ctx.targetTitle}", which the candidate has not held`);
  }
  // Title phrases only: "clinic staff" or "lead time" are not seniority claims.
  const ROLE_NOUN = "(?:[a-z/&-]+\\s+){0,2}(?:engineer|developer|architect|scientist|manager)";
  for (const [level, pattern] of [
    ["staff", `\\bstaff\\s+${ROLE_NOUN}\\b`],
    ["principal", `\\bprincipal\\s+${ROLE_NOUN}\\b`],
    ["lead", `\\blead\\s+${ROLE_NOUN}\\b|\\btech(?:nical)? lead\\b`],
    ["director", `\\bdirector\\b`],
    ["head of", `\\bhead of\\b`],
  ] as const) {
    if (new RegExp(pattern, "i").test(text) && !officialTitles.some((t) => t.includes(level))) {
      add("seniority-inflation", "major", `claims "${level}" level, which no official title supports`);
    }
  }

  const corpusSpecialized = specializedTermsIn(ctx.corpus);
  const special = specializedTermsIn(text).filter((t) => !corpusSpecialized.includes(t));
  if (special.length) add("unsupported-qualification", "critical", `claims ${special.join(", ")} without candidate evidence`);

  const bulletText = allBullets(doc).map((b) => b.text).join(" ");
  for (const claim of extractNumbers(text.replace(/\b\d{1,2}\+?\s*(?:years|yrs)\b/gi, " "))) {
    const inBullets = extractNumbers(bulletText).some((b) => b.value === claim.value);
    if (!inBullets || !metricMatches(claim, ctx.candidate.confirmedMetrics)) {
      add("unsupported-metric", "critical", `figure "${claim.raw}" is not a confirmed metric shown in the experience`);
    }
  }

  const skillText = doc.skills.flatMap((s) => s.items).join(", ");
  const supported = technologiesIn(`${bulletText} ; ${skillText}`);
  const unsupportedTech = [...technologiesIn(text)].filter((t) => !supported.has(t));
  if (unsupportedTech.length) add("summary-inconsistent", "major", `names ${unsupportedTech.join(", ")}, which the experience and skills do not show`);
  if (technologiesIn(text).size > 5) add("tool-list", "minor", `names ${technologiesIn(text).size} technologies`);
  if (capitalizedConceptsMidSentence(text).length) add("keyword-insertion", "major", `capitalized keyword phrases: ${capitalizedConceptsMidSentence(text).join(", ")}`);
  return issues;
}

export function validateSkills(doc: ResumeDocument, ctx: ValidationContext): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const add = (code: string, severity: Severity, message: string, id?: string) => issues.push({ code, severity, target: "skills", id, message });
  if (doc.skills.length > MAX_SKILL_CATEGORIES) add("too-many-categories", "minor", `${doc.skills.length} categories`);
  const support = supportedSkillText(doc, ctx).toLowerCase();
  const supportTech = technologiesIn(supportedSkillText(doc, ctx));
  const seen = new Set<string>();
  for (const group of doc.skills) {
    if (group.items.length > MAX_SKILLS_PER_CATEGORY) add("long-category", "minor", `${group.category} has ${group.items.length} items`);
    for (const item of group.items) {
      const key = item.toLowerCase();
      if (seen.has(key)) add("duplicate-skill", "minor", `${item} is listed twice`, item);
      seen.add(key);
      if (GENERIC_SKILLS.test(item.trim())) add("generic-skill", "minor", `${item} is filler in a technical skills list`, item);
      if (specializedTermsIn(item).some((t) => !specializedTermsIn(ctx.corpus).includes(t))) {
        add("unsupported-qualification", "critical", `${item} is a specialized qualification without evidence`, item);
        continue;
      }
      const techs = technologiesIn(item);
      const supported = techs.size
        ? [...techs].every((t) => supportTech.has(t))
        : support.includes(key) || key.split(/[\s/&,-]+/).filter((w) => w.length > 3).some((w) => support.includes(w));
      if (!supported) add("unsupported-skill", "major", `${item} is not supported by the experience or the profile`, item);
    }
  }
  return issues;
}

/** Text a skill must be traceable to: bullets, selected records, confirmed profile facts. */
export function supportedSkillText(doc: ResumeDocument, ctx: ValidationContext): string {
  return [
    ...allBullets(doc).map((b) => b.text),
    ...[...ctx.records.values()].flatMap((r) => [r.technologies.join(", "), r.implementation]),
    ...ctx.candidate.employers.flatMap((e) => [...e.technologies, ...e.highlights]),
    ...ctx.candidate.profileSkills,
  ].join(" ; ");
}

export function issueCounts(issues: ValidationIssue[]): Record<Severity, number> {
  return {
    critical: issues.filter((i) => i.severity === "critical").length,
    major: issues.filter((i) => i.severity === "major").length,
    minor: issues.filter((i) => i.severity === "minor").length,
  };
}
