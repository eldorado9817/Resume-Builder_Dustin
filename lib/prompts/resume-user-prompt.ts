import { JdAnalysis, JdKeyword } from "@/lib/ats/keywords";
import { AtsReport } from "@/lib/ats/coverage";
import { industryVocabularyBlock } from "./industry-vocabulary";
import {
  buildRelatedSkillGroups,
  renderRelatedSkillGroups,
} from "@/lib/ats/related-skills";
import { BULLET_LIMITS } from "@/lib/ats/config";
import { extractDuties, splitSkillsByRole } from "@/lib/ats/responsibilities";

/** Groups keywords by category so the model can mirror them into Skills headings. */
function groupByCategory(keywords: JdKeyword[]): string {
  const groups = new Map<string, string[]>();
  for (const keyword of keywords) {
    const list = groups.get(keyword.category) || [];
    list.push(keyword.term);
    groups.set(keyword.category, list);
  }
  return Array.from(groups.entries())
    .map(([category, terms]) => `  ${category}: ${terms.join(", ")}`)
    .join("\n");
}

/**
 * Renders the deterministic keyword brief.
 *
 * The extraction is done in code rather than by the model so that a separate
 * pass can verify the output against the same list. If the model both chose the
 * keywords and claimed to have used them, nothing independent would check it.
 */
export function buildKeywordBrief(
  analysis: JdAnalysis,
  targetJobRole: string | null = analysis.title
): string {
  const required = analysis.required;
  const preferred = analysis.preferred;

  const lines: string[] = ["KEYWORD BRIEF (extracted from the job description)"];

  if (targetJobRole) {
    lines.push(
      `Target job role: ${targetJobRole}`,
      "Use this exact role title for the most recent experience entry."
    );
  }

  lines.push(
    "",
    `REQUIRED — every one of these must appear in the resume, spelled exactly as written here, and each should be used inside an achievement bullet wherever the candidate's history can honestly carry it (${required.length} terms):`,
    required.length ? groupByCategory(required) : "  (none detected)"
  );

  if (preferred.length) {
    lines.push(
      "",
      `PREFERRED — include as many as the candidate's real experience supports (${preferred.length} terms):`,
      groupByCategory(preferred)
    );
  }

  return lines.join("\n");
}

export interface ProfileCompany {
  title?: string;
  company?: string;
  startDate?: string;
  endDate?: string;
  description?: string;
}

/** Lists the profile's employers with the skills each role should carry. */
function buildRolePlan(
  companies: ProfileCompany[],
  targetJobRole: string,
  recentSkills: string[],
  foundationalSkills: string[]
): string {
  if (companies.length === 0) return "";

  const lines = ["ROLE PLAN (most recent first — write bullets for each role from its company description plus the skills listed)"];
  companies.forEach((company, index) => {
    const isRecent = index === 0;
    const title = isRecent && targetJobRole ? targetJobRole : company.title || "";
    lines.push(
      "",
      `${index + 1}. ${company.company || "(unnamed company)"} | ${company.startDate || ""} - ${company.endDate || ""}`,
      `   Title to use: ${title}${isRecent ? " (target job role)" : " (keep original title)"}`,
      `   Company description: ${company.description?.trim() || "(none given — infer the product from the company name only if well known; otherwise keep the domain generic)"}`,
      isRecent
        ? `   Skills to evidence (most important first, one or two per bullet): ${recentSkills.join(", ") || "(see brief)"}; plus the key responsibilities.`
        : `   Skills to draw from (pick a subset that differs from the other former role; do not repeat the most recent role's stack in the same order): ${foundationalSkills.join(", ") || "core skills of the discipline"}; and the basic, core responsibilities of the role.`,
      `   Bullets: ${BULLET_LIMITS[index] ?? BULLET_LIMITS[BULLET_LIMITS.length - 1]}`
    );
  });
  return lines.join("\n");
}

function buildDutiesBlock(responsibilities: string[], requirements: string[]): string {
  const lines: string[] = [];
  if (responsibilities.length) {
    lines.push(
      "KEY RESPONSIBILITIES (from the job description; reflect the important ones in the most recent role's bullets as concrete work, never by copying these lines):",
      ...responsibilities.map((line) => `  - ${line}`)
    );
  }
  if (requirements.length) {
    if (lines.length) lines.push("");
    lines.push(
      "KEY REQUIREMENTS (from the job description; demonstrate these through the work described, never restate them as claims):",
      ...requirements.map((line) => `  - ${line}`)
    );
  }
  return lines.join("\n");
}

/** Assembles the full user message: brief, duties, role plan, JD, profile. */
export function buildAnalyzeUserPrompt(params: {
  jd: string;
  resumeContent: string;
  analysis: JdAnalysis;
  targetJobRole?: string;
  targetCompany?: string;
  companies?: ProfileCompany[];
}): string {
  const {
    jd,
    resumeContent,
    analysis,
    targetJobRole = "",
    targetCompany = "",
    companies = [],
  } = params;
  const vocabulary = industryVocabularyBlock(analysis.domain);
  const skillPalette = renderRelatedSkillGroups(buildRelatedSkillGroups(analysis));
  const duties = extractDuties(jd);
  const { recent, foundational } = splitSkillsByRole(analysis);

  return [
    "GENERATION REQUIREMENT: Build every experience bullet from the job description's key skills and responsibilities, written as specific work done on each employer's product as described in its company description. The most recent role takes the target job title and carries the most important skills and responsibilities; former roles carry different subsets of the foundational skills. Write the summary last, from the experience bullets you generated.",
    targetCompany
      ? `TARGET EMPLOYER: ${targetCompany}. This is the company being applied to. Never mention it, its products or its mission anywhere in the resume.`
      : "",
    buildKeywordBrief(analysis, targetJobRole || analysis.title),
    buildDutiesBlock(duties.responsibilities, duties.requirements),
    buildRolePlan(companies, targetJobRole || analysis.title || "", recent, foundational),
    skillPalette,
    vocabulary,
    `BULLET BUDGET: ${BULLET_LIMITS.join(" / ")} bullets for the 1st / 2nd / 3rd most recent role. Bullets beyond the budget are discarded, so put the strongest first.`,
    "JOB DESCRIPTION\n" + jd,
    "CANDIDATE PROFILE (ground truth for contact details, employers, dates, education):\n" +
      resumeContent,
  ]
    .filter(Boolean)
    .join("\n\n----------------------------------------\n\n");
}

/**
 * Builds the targeted second pass used when required keywords are still
 * missing after the first generation.
 *
 * It asks for a revision of the resume the model just produced rather than a
 * fresh generation, so the work that already scored well is preserved and only
 * the gaps move.
 */
export function buildGapFillPrompt(params: {
  resumeJson: string;
  report: AtsReport;
  analysis: JdAnalysis;
  jd: string;
  targetJobRole?: string;
}): string {
  const { resumeJson, report, analysis, jd, targetJobRole } = params;

  const missing = [...report.missingRequired, ...report.missingPreferred.slice(0, 8)];
  const skillsOnly = report.skillsOnly.filter((term) =>
    analysis.required.some((k) => k.term === term)
  );

  const instructions: string[] = [
    "You previously produced the resume JSON below. It is close, but it does not yet cover the job description's keywords. Revise it.",
    "Keep the summary and experience tailored to this job. Work missing keywords into the most recent role first, framed as work on that company's product; foundational keywords may also go into former roles.",
    "",
    `MISSING — these appear nowhere in the resume and must be worked in (${missing.length}):`,
    missing.map((term) => `  - ${term}`).join("\n") || "  (none)",
  ];

  if (skillsOnly.length) {
    instructions.push(
      "",
      "LISTED BUT NOT EVIDENCED — these appear only in the Skills section. Rewrite an existing bullet so each one is actually used in the work described:",
      skillsOnly.map((term) => `  - ${term}`).join("\n")
    );
  }

  if (report.warnings.length) {
    instructions.push("", "ALSO FIX:", report.warnings.map((w) => `  - ${w}`).join("\n"));
  }

  instructions.push(
    "",
    "HOW TO REVISE",
    ...(targetJobRole
      ? [`- Set the most recent experience entry's title to exactly "${targetJobRole}".`]
      : []),
    "- Rewrite existing bullets to absorb the missing keywords; do not append new bullets beyond the bullet budget, and do not lengthen the resume.",
    "- After revising the bullets, rewrite the summary from the job description and the revised experience so it reflects any newly evidenced keywords and contains nothing the experience does not.",
    "- Prefer putting a keyword in an achievement bullet over adding it to the Skills list. Add it to Skills as well once it is evidenced.",
    "- Keep every name, employer, title, date, school and degree exactly as they are.",
    "- Preserve relevant bullets that already work, but update generic or weakly targeted summary and experience text where needed to make the resume specific to this job.",
    "- Do not reuse a metric value that already appears elsewhere, and do not drop the metrics that are already there.",
    "- Keep the writing rules from the system prompt: keywords in natural sentence case, no repeated sentence templates, no technology pairs repeated across bullets, American spelling, and no mention of the company being applied to or the job posting.",
    "- Return the complete revised resume as one JSON object in the same schema. No markdown, no commentary.",
    "",
    "----------------------------------------",
    "",
    "JOB DESCRIPTION\n" + jd,
    "",
    "----------------------------------------",
    "",
    "CURRENT RESUME JSON\n" + resumeJson
  );

  return instructions.join("\n");
}
