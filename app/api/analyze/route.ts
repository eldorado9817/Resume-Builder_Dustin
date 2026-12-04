import { NextRequest, NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import fs from "fs/promises";
import path from "path";
import Mustache from "mustache";
import { RESUME_ANALYZE_STATIC_PROMPT } from "@/lib/prompts/resume-analyze-static";
import {
  buildAnalyzeUserPrompt,
  buildGapFillPrompt,
} from "@/lib/prompts/resume-user-prompt";
import { getAnthropicModel } from "@/lib/anthropic-model";
import { getChatProvider, isChatProvider, maxTokensParam } from "@/lib/openrouter";
import { analyzeJobDescription, JdAnalysis } from "@/lib/ats/keywords";
import { extractJobInfo } from "@/lib/job-intelligence";
import { saveResumePdf } from "@/lib/save-resume-file";
import { scoreResume, AtsReport } from "@/lib/ats/coverage";
import { selectBullets } from "@/lib/ats/select-bullets";
import {
  MAX_ROLES,
  bulletLimitFor,
  REQUIRED_COVERAGE_TARGET,
  SKILLS_ONLY_TOLERANCE,
  MAX_SKILLS_PER_CATEGORY,
  MAX_SOFT_SKILLS,
} from "@/lib/ats/config";

/** Non-streaming ceiling: a full resume with 21 metric-bearing bullets, a
 *  70-100 word summary and 4-7 skill categories does not fit in 4096. */
const MAX_OUTPUT_TOKENS = 16000;

function getPuppeteerLaunchOptions(puppeteer: any) {
  const launchOptions: any = {
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  };

  if (process.env.PUPPETEER_EXECUTABLE_PATH) {
    launchOptions.executablePath = process.env.PUPPETEER_EXECUTABLE_PATH;
    console.log("Using Puppeteer executable from PUPPETEER_EXECUTABLE_PATH");
  } else if (process.env.CHROME_PATH) {
    launchOptions.executablePath = process.env.CHROME_PATH;
    console.log("Using Puppeteer executable from CHROME_PATH");
  } else if (typeof puppeteer.executablePath === "function") {
    try {
      const defaultPath = puppeteer.executablePath();
      if (defaultPath) {
        launchOptions.executablePath = defaultPath;
        console.log(`Using Puppeteer default executable path: ${defaultPath}`);
      }
    } catch (error) {
      console.warn("Puppeteer default executable path not available", error);
    }
  }

  return launchOptions;
}

// Generation runs 60-120s, and a dropped socket mid-body surfaces as an opaque
// `TypeError: terminated`. Explicit retries keep a transient drop from costing
// a whole pass.
const anthropic = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY || "",
  timeout: 300_000,
  maxRetries: 3,
});

/** Carries an HTTP status from a provider call up to the request handler. */
class ProviderError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

type ApiProvider = "openrouter" | "openai" | "anthropic";

/**
 * Runs one completion against the selected provider.
 *
 * The system prompt is identical on every call, which is what makes the prompt
 * cache work — so per-job content (keyword brief, industry vocabulary, the JD
 * itself) is passed in `userPrompt`, after the cache breakpoint.
 */
async function callModel(
  userPrompt: string,
  apiProvider: ApiProvider
): Promise<string> {
  if (isChatProvider(apiProvider)) {
    const { client, model, label, keyVar, modelVar } = getChatProvider(apiProvider);
    console.log(`Using ${label} model: ${model}`);
    let response;
    try {
      response = await client.chat.completions.create({
        model,
        messages: [
          { role: "system", content: RESUME_ANALYZE_STATIC_PROMPT },
          { role: "user", content: userPrompt },
        ],
        ...maxTokensParam(apiProvider, MAX_OUTPUT_TOKENS),
        response_format: { type: "json_object" },
      });
    } catch (error: any) {
      const status = error?.status || error?.statusCode || 500;
      const message =
        error?.message || error?.error?.message || "Unknown error";
      console.error(`${label} model ${model} failed:`, status, message);

      if (status === 401) {
        throw new ProviderError(
          `${label} authentication failed. Check ${keyVar} in .env.local.`,
          401
        );
      }
      if (status === 403) {
        throw new ProviderError(
          `${label} access denied for model "${model}". Check your account access or set a different ${modelVar}. Error: ${message}`,
          403
        );
      }
      throw error;
    }

    const choice = response.choices[0];
    if (choice?.finish_reason === "length") {
      console.warn(`${label} response hit the token limit; JSON may be truncated.`);
    }
    return choice?.message?.content || "";
  }

  const model = getAnthropicModel();
  console.log(`Using Anthropic model: ${model}`);

  let message;
  try {
    message = await anthropic.messages.create({
      model,
      max_tokens: MAX_OUTPUT_TOKENS,
      system: [
        {
          type: "text",
          text: RESUME_ANALYZE_STATIC_PROMPT,
          cache_control: { type: "ephemeral", ttl: "1h" },
        },
      ],
      messages: [{ role: "user", content: userPrompt }],
    });
    console.log(
      `Anthropic cache stats - Input: ${message.usage?.input_tokens ?? 0}, ` +
        `Cache creation: ${(message.usage as any)?.cache_creation_input_tokens ?? 0}, ` +
        `Cache read: ${(message.usage as any)?.cache_read_input_tokens ?? 0}`
    );
  } catch (anthropicError: any) {
    const status = anthropicError?.status || anthropicError?.statusCode || 500;
    const errorMessage =
      anthropicError?.message || anthropicError?.error?.message || "Unknown error";
    console.error(`Anthropic model ${model} failed:`, status, errorMessage);

    if (status === 403) {
      throw new ProviderError(
        `Anthropic API access denied for model "${model}". Error: ${errorMessage}. Check your account access or update ANTHROPIC_MODEL in .env.local.`,
        403
      );
    }
    if (status === 401) {
      throw new ProviderError(
        "Anthropic API authentication failed. Check ANTHROPIC_API_KEY in .env.local.",
        401
      );
    }
    throw anthropicError;
  }

  if (message.stop_reason === "max_tokens") {
    console.warn("Anthropic response hit max_tokens; JSON may be truncated.");
  }

  const content = message.content.find((block) => block.type === "text");
  if (!content || content.type !== "text") {
    throw new Error("Unexpected response type from Anthropic API");
  }
  return content.text.trim();
}

/** Strips code fences the models sometimes add despite being told not to. */
function parseResumeJson(jsonText: string): any {
  let cleaned = jsonText.trim();
  if (cleaned.startsWith("```json")) {
    cleaned = cleaned.replace(/```json\n?/g, "").replace(/```\n?/g, "");
  } else if (cleaned.startsWith("```")) {
    cleaned = cleaned.replace(/```\n?/g, "");
  }
  const parsed = JSON.parse(cleaned);
  return parsed.updatedResume || parsed;
}

/** Same company + same dates means the same job, whatever the title says. */
function companyDateKey(exp: any): string {
  const normalize = (value: unknown) =>
    String(value || "")
      .trim()
      .replace(/\s+/g, " ")
      .toLowerCase();

  return [
    normalize(exp.company),
    normalize(exp.startDate),
    normalize(exp.endDate),
  ].join("|");
}

function dedupeExperience(entries: any[]): any[] {
  const seen = new Set<string>();
  const unique: any[] = [];
  for (const exp of entries) {
    const key = companyDateKey(exp);
    if (seen.has(key)) {
      console.log(`Skipping duplicate experience: ${exp.title} at ${exp.company}`);
      continue;
    }
    seen.add(key);
    unique.push(exp);
  }
  return unique;
}

/**
 * Overlays the profile's ground truth onto the generated resume.
 *
 * Contact details, employers, dates and education come from the profile, which
 * is authoritative; bullet content and skills come from the model.
 */
function mergeProfileData(resumeData: any, profileData: any): void {
  // Experience locations are shown in the PDF, so only the profile may set
  // them; drop any the model invented before the profile overlay below.
  if (Array.isArray(resumeData.experience)) {
    for (const exp of resumeData.experience) {
      if (exp && typeof exp === "object") delete exp.location;
    }
  }

  if (!profileData) return;

  const profileCompanies = [
    profileData.company_1,
    profileData.company_2,
    profileData.company_3,
  ].filter(Boolean);

  if (profileCompanies.length > 0) {
    // The profile has no bullets of its own: every achievement is generated
    // from the JD and the company description. Employers, dates and older
    // titles are taken from the profile; bullets from the matching generated
    // entry (by company name, falling back to position).
    const generated: any[] = Array.isArray(resumeData.experience)
      ? resumeData.experience
      : [];
    const companyKey = (value: unknown) =>
      String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
    const used = new Set<number>();

    resumeData.experience = profileCompanies.map((comp: any, index: number) => {
      let matchIndex = generated.findIndex(
        (exp, i) => !used.has(i) && companyKey(exp?.company) === companyKey(comp.company)
      );
      if (matchIndex === -1 && index < generated.length && !used.has(index)) {
        matchIndex = index;
      }
      if (matchIndex !== -1) used.add(matchIndex);
      const match = matchIndex !== -1 ? generated[matchIndex] : null;

      return {
        title: comp.title || match?.title || "",
        company: String(comp.company || "").trim().replace(/\s+/g, " "),
        startDate: comp.startDate || "",
        endDate: comp.endDate || "",
        // Location comes only from the profile, never from the model.
        location: String(comp.location || "").trim(),
        achievements: Array.isArray(match?.achievements) ? match.achievements : [],
      };
    });
  }

  const defaults = profileData.default_resume;
  if (!defaults) return;

  const profileHardSkills = defaults.hardSkills || defaults.skills;
  if (profileHardSkills && Object.keys(profileHardSkills).length > 0) {
    // Union per category rather than replace, so a profile skill and a
    // JD-driven skill in the same category both survive.
    const merged: Record<string, string[]> = { ...(resumeData.hardSkills || {}) };
    for (const [category, skills] of Object.entries(profileHardSkills)) {
      const incoming = Array.isArray(skills) ? (skills as string[]) : [];
      const existing = merged[category] || [];
      const seen = new Set(existing.map((s) => s.trim().toLowerCase()));
      merged[category] = [
        ...existing,
        ...incoming.filter((s) => {
          const key = s.trim().toLowerCase();
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        }),
      ];
    }
    resumeData.hardSkills = merged;
  }

  if (defaults.softSkills?.length) {
    const combined = [...defaults.softSkills, ...(resumeData.softSkills || [])];
    const seen = new Set<string>();
    resumeData.softSkills = combined.filter((skill: string) => {
      const key = skill.trim().toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  // Education is taken wholesale from the profile: the model receives it as
  // plain text and reformats school names and dates, which defeats any
  // string-based dedupe and produces duplicate entries in the PDF.
  if (defaults.education?.length) {
    resumeData.education = defaults.education;
  }

  if (defaults.certifications?.length) {
    const asString = (c: any) =>
      typeof c === "string" ? c : c?.name || c?.title || String(c ?? "");
    const combined = [...defaults.certifications, ...(resumeData.certifications || [])];
    const seen = new Set<string>();
    resumeData.certifications = combined
      .map(asString)
      .filter((cert: string) => {
        const key = cert.trim().toLowerCase();
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  }

  if (defaults.projects?.length) {
    const combined = [...defaults.projects, ...(resumeData.projects || [])];
    const seen = new Set<string>();
    resumeData.projects = combined.filter((proj: any) => {
      const key = (proj.name || "").toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  resumeData.name = defaults.name || resumeData.name;
  resumeData.email = defaults.email || resumeData.email;
  resumeData.phone = defaults.phone || resumeData.phone;
  resumeData.location = defaults.location || resumeData.location;
  // Clear any LinkedIn the model invented when the profile has none.
  resumeData.linkedin = defaults.linkedin || "";
}

/** Dedupes, sorts newest first, caps roles, and trims bullets to budget. */
function normalizeExperience(
  resumeData: any,
  analysis: JdAnalysis,
  targetJobRole: string
): void {
  if (!Array.isArray(resumeData.experience)) return;

  // `location` is kept: mergeProfileData guarantees it came from the profile.
  const stripped = resumeData.experience.map((exp: any) => {
    const { description, ...rest } = exp;
    return rest;
  });

  const parseDate = (dateStr: string) => {
    if (!dateStr) return new Date(0);
    if (/^present$/i.test(dateStr.trim())) return new Date(9999, 11, 31);
    const [month, year] = dateStr.split("/");
    const parsedYear = parseInt(year, 10);
    const parsedMonth = parseInt(month, 10);
    if (Number.isNaN(parsedYear)) return new Date(0);
    return new Date(parsedYear, Number.isNaN(parsedMonth) ? 0 : parsedMonth - 1);
  };

  const sorted = dedupeExperience(stripped).sort((a: any, b: any) => {
    const endDiff =
      parseDate(b.endDate || b.startDate).getTime() -
      parseDate(a.endDate || a.startDate).getTime();
    if (endDiff !== 0) return endDiff;
    return parseDate(b.startDate).getTime() - parseDate(a.startDate).getTime();
  });

  resumeData.experience = sorted.slice(0, MAX_ROLES).map((exp: any, index: number) => {
    if (!Array.isArray(exp.achievements)) return exp;

    const seen = new Set<string>();
    const unique = exp.achievements.filter((ach: string) => {
      const key = String(ach || "").trim().toLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    // Keyword-aware rather than a plain slice, so trimming to the budget does
    // not throw away the only bullet carrying a required keyword.
    exp.achievements = selectBullets(unique, bulletLimitFor(index), analysis.keywords);
    return exp;
  });

  if (targetJobRole && resumeData.experience.length > 0) {
    resumeData.experience[0].title = targetJobRole;
  }
}

/**
 * Caps each skill category and removes duplicates across categories.
 *
 * The prompt asks for a depth and a ceiling, but the model routinely overshoots
 * the ceiling, and it repeats skills that plausibly belong to two categories
 * ("CSS" under both Languages and Frontend) — which reads as padding. Trimming
 * here keeps job-description keywords, dropping only the tail of the list.
 */
function normalizeSkills(resumeData: any, analysis: JdAnalysis): void {
  if (!resumeData.hardSkills || typeof resumeData.hardSkills !== "object") return;

  const priority = new Map<string, number>();
  for (const keyword of analysis.keywords) {
    priority.set(keyword.term.toLowerCase(), keyword.priority === "required" ? 0 : 1);
  }

  const seenGlobally = new Set<string>();
  const normalized: Record<string, string[]> = {};

  for (const [category, value] of Object.entries(resumeData.hardSkills)) {
    const list = Array.isArray(value) ? (value as string[]) : [];

    const deduped = list
      .map((skill) => String(skill || "").trim())
      .filter((skill) => {
        const key = skill.toLowerCase();
        if (!skill || seenGlobally.has(key)) return false;
        seenGlobally.add(key);
        return true;
      });

    // Stable sort: JD-required first, then preferred, then the rest in the
    // order the model chose.
    const ranked = deduped
      .map((skill, index) => ({
        skill,
        rank: priority.get(skill.toLowerCase()) ?? 2,
        index,
      }))
      .sort((a, b) => a.rank - b.rank || a.index - b.index)
      .slice(0, MAX_SKILLS_PER_CATEGORY)
      .map((entry) => entry.skill);

    if (ranked.length > 0) normalized[category] = ranked;
  }

  resumeData.hardSkills = normalized;
}

/** British spellings the model drifts into; the resumes target US employers. */
const US_SPELLINGS: Array<[RegExp, string]> = [
  [/\b(optimi|standardi|moderni|synchroni|prioriti|utili|organi|centrali|customi|normali|minimi|maximi|stabili|initiali|containeri|authori|recogni|summari|visuali|categori)s(e|ed|es|ing|ation|ations)\b/gi, "$1z$2"],
  [/\bbehaviour(s?)\b/gi, "behavior$1"],
  [/\bcolour(s?)\b/gi, "color$1"],
  [/\bneighbour(s?)\b/gi, "neighbor$1"],
  [/\bcatalogue(s?)\b/gi, "catalog$1"],
  [/\bmodelling\b/gi, "modeling"],
  [/\blabelled\b/gi, "labeled"],
  [/\bcancelled\b/gi, "canceled"],
];

function toUsSpelling(text: string): string {
  return US_SPELLINGS.reduce(
    (out, [pattern, replacement]) =>
      out.replace(pattern, (match, ...groups) => {
        const replaced = replacement.replace(/\$(\d)/g, (_, n) => groups[Number(n) - 1] ?? "");
        // Keep the leading capital of a sentence-initial verb ("Optimised").
        return match[0] === match[0].toUpperCase()
          ? replaced[0].toUpperCase() + replaced.slice(1)
          : replaced;
      }),
    text
  );
}

/** Removes bracketed drafting notes such as "[add metric]" or "(TODO: ...)". */
function stripDraftingNotes(text: string): string {
  return text
    .replace(/\[[^\]]*\]/g, "")
    .replace(/\((?:todo|tbd|note|placeholder)[^)]*\)/gi, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([.,;:])/g, "$1")
    .trim();
}

/**
 * Final clean-up of generated prose.
 *
 * The prompt forbids these, but the output is checked rather than assumed:
 * naming the employer being applied to ("brings this experience to Acme's
 * platform") reads as a drafting note left in the document.
 */
function sanitizeResumeText(resumeData: any, targetCompany: string): void {
  const employerKeys = new Set(
    (Array.isArray(resumeData.experience) ? resumeData.experience : []).map((exp: any) =>
      String(exp?.company || "").toLowerCase().replace(/[^a-z0-9]+/g, "")
    )
  );
  const company = targetCompany.trim();
  const companyKey = company.toLowerCase().replace(/[^a-z0-9]+/g, "");
  // Skip when the target is one of the candidate's own employers, or too short
  // to match safely.
  const mentionsTarget =
    company.length >= 3 && !employerKeys.has(companyKey)
      ? new RegExp(`\\b${company.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i")
      : null;

  const clean = (text: unknown) => toUsSpelling(stripDraftingNotes(String(text || "")));

  if (typeof resumeData.summary === "string") {
    const sentences = clean(resumeData.summary).match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) || [];
    const kept = sentences.filter((s) => !(mentionsTarget && mentionsTarget.test(s)));
    resumeData.summary = (kept.length ? kept : sentences).join("").trim();
  }

  if (Array.isArray(resumeData.experience)) {
    for (const exp of resumeData.experience) {
      if (!Array.isArray(exp?.achievements)) continue;
      exp.achievements = exp.achievements
        .map(clean)
        .filter((b: string) => b && !(mentionsTarget && mentionsTarget.test(b)));
    }
  }

  if (Array.isArray(resumeData.softSkills)) {
    // A competency is a short phrase; anything sentence-length is a JD line
    // pasted in verbatim.
    resumeData.softSkills = resumeData.softSkills
      .map((s: string) => clean(s))
      .filter((s: string) => s && s.split(/\s+/).length <= 4)
      .slice(0, MAX_SOFT_SKILLS);
  }
}

/** Bullets kept on the same page as their job header (as the old builder did). */
const KEEP_WITH_HEADER_BULLETS = 3;
/** Skill lines kept on the same page as the Technical Skills heading. */
const KEEP_WITH_HEADER_SKILL_LINES = 2;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "03/2022" -> "Mar 2022"; anything else ("Present", "May 2018") is kept as is. */
function formatResumeDate(value: unknown): string {
  const text = String(value || "").trim();
  const match = text.match(/^(\d{1,2})\/(\d{4})$/);
  if (!match) return text;
  const month = parseInt(match[1], 10);
  return month >= 1 && month <= 12 ? `${MONTHS[month - 1]} ${match[2]}` : text;
}

/** Builds the Mustache view and renders the PDF through headless Chrome. */
async function generatePdfBase64(resume: any, tmpl: string): Promise<string | null> {
  const tplPath = path.join(process.cwd(), "templates", `${tmpl}.html`);
  let tpl = "";
  try {
    tpl = await fs.readFile(tplPath, "utf8");
  } catch {
    const fallback = path.join(process.cwd(), "templates", "standard.html");
    tpl = await fs.readFile(fallback, "utf8");
  }

  const view: any = {
    name: resume.name || "",
    email: resume.email || "",
    phone: resume.phone || "",
    location: resume.location || "",
    linkedin: resume.linkedin || "",
    summary: resume.summary || "",
  };

  view.hasSummary = !!(resume.summary && resume.summary.trim().length > 0);

  // Contact line in the old builder's order: phone | email | location | LinkedIn.
  view.contactLine = [resume.phone, resume.email, resume.location]
    .map((v) => String(v || "").trim())
    .filter(Boolean)
    .join(" | ");
  const linkedin = String(resume.linkedin || "").trim();
  view.linkedinDisplay = linkedin.replace(/^https?:\/\/(www\.)?/i, "");
  view.linkedinHref = /^https?:\/\//i.test(linkedin) ? linkedin : `https://${linkedin}`;

  const hardSkillEntries = Object.entries(resume.hardSkills || {}).filter(
    ([, value]) => (Array.isArray(value) ? value.length > 0 : Boolean(value))
  );
  view.hasHardSkills = hardSkillEntries.length > 0;
  view.hardSkills = hardSkillEntries.map(([key, value]) => {
    const skillsArray = Array.isArray(value) ? value : [String(value)];
    return { key, value: skillsArray, valueString: skillsArray.join(", ") };
  });
  // Backward compatibility for templates that still reference `skills`.
  view.skills = view.hardSkills;

  const softSkills = Array.isArray(resume.softSkills)
    ? resume.softSkills.filter((s: string) => s && s.trim())
    : [];
  view.hasSoftSkills = softSkills.length > 0;
  view.softSkills = softSkills;
  view.softSkillsString = softSkills.join(", ");

  view.hasSkills = view.hasHardSkills || view.hasSoftSkills;

  // "Label: a, b, c" lines. The heading and first lines stay together so the
  // section never starts with its heading alone at the bottom of a page.
  const skillLines = [
    ...view.hardSkills.map((s: any) => ({ label: s.key, value: s.valueString })),
    ...(view.hasSoftSkills
      ? [{ label: "Core Competencies", value: view.softSkillsString }]
      : []),
  ];
  view.leadSkillLines = skillLines.slice(0, KEEP_WITH_HEADER_SKILL_LINES);
  view.restSkillLines = skillLines.slice(KEEP_WITH_HEADER_SKILL_LINES);

  const experience = Array.isArray(resume.experience) ? resume.experience : [];
  view.hasExperience = experience.length > 0;
  view.experience = experience.map((exp: any) => {
    const achievements: string[] = Array.isArray(exp.achievements)
      ? exp.achievements
          .map((ach: string) => String(ach || "").trim())
          .filter(Boolean)
          .map((ach: string) => (ach.endsWith(".") ? ach : `${ach}.`))
      : [];
    const start = formatResumeDate(exp.startDate);
    const end = formatResumeDate(exp.endDate);
    return {
      ...exp,
      company: String(exp.company || "").trim().replace(/\s+/g, " "),
      location: String(exp.location || "").trim(),
      dateRange: [start, end].filter(Boolean).join(" - "),
      achievements,
      leadAchievements: achievements.slice(0, KEEP_WITH_HEADER_BULLETS),
      restAchievements: achievements.slice(KEEP_WITH_HEADER_BULLETS),
    };
  });

  const education = Array.isArray(resume.education) ? resume.education : [];
  const seenSchoolDate = new Set<string>();
  const uniqueEducation = education.filter((edu: any) => {
    const key = `${edu.school || ""}|${edu.graduationDate || ""}`.toLowerCase().trim();
    if (seenSchoolDate.has(key)) return false;
    seenSchoolDate.add(key);
    return true;
  });
  view.hasEducation = uniqueEducation.length > 0;
  view.education = uniqueEducation;

  const certifications = Array.isArray(resume.certifications)
    ? resume.certifications
        .map((c: any) =>
          typeof c === "string" ? c : c?.name || c?.title || String(c ?? "")
        )
        .filter((c: string) => c.trim())
    : [];
  view.hasCertifications = certifications.length > 0;
  view.certifications = certifications;

  const projects = Array.isArray(resume.projects) ? resume.projects : [];
  view.hasProjects = projects.length > 0;
  view.projects = projects.map((proj: any) => ({
    ...proj,
    technologiesString: Array.isArray(proj.technologies)
      ? proj.technologies.join(", ")
      : "",
  }));

  const html = Mustache.render(tpl, view);
  console.log(`Template: ${tmpl}, HTML length: ${html.length} characters`);

  const puppeteer = await import("puppeteer");
  const browser = await puppeteer.default.launch(
    getPuppeteerLaunchOptions(puppeteer.default)
  );

  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: "networkidle0", timeout: 15000 });
    // US Letter with 0.5in margins, matching the old Word-based builder.
    const pdfBuffer = await page.pdf({
      format: "Letter",
      margin: { top: "0.5in", right: "0.5in", bottom: "0.5in", left: "0.5in" },
      printBackground: true,
    });
    console.log("PDF generated successfully, size:", pdfBuffer.length, "bytes");
    return Buffer.from(pdfBuffer).toString("base64");
  } finally {
    await browser.close();
  }
}

export async function POST(request: NextRequest) {
  let resumeData: any = undefined;
  let atsReport: AtsReport | undefined;

  try {
    const {
      jd,
      resumeContent,
      template: requestedTemplate,
      profileData,
      apiProvider = "openai",
      jobRole: requestedJobRole,
      companyName: requestedCompanyName,
    } = await request.json();

    if (!jd || !resumeContent) {
      return NextResponse.json(
        { error: "Job description and resume content are required" },
        { status: 400 }
      );
    }

    if (isChatProvider(apiProvider) && !getChatProvider(apiProvider).configured) {
      const { label, keyVar } = getChatProvider(apiProvider);
      return NextResponse.json(
        { error: `${label} API key is not configured (${keyVar})` },
        { status: 500 }
      );
    }
    if (apiProvider === "anthropic" && !process.env.ANTHROPIC_API_KEY) {
      return NextResponse.json(
        { error: "Anthropic API key is not configured" },
        { status: 500 }
      );
    }

    // 1. Extract the keyword target deterministically, in code, so that the
    //    verification pass below has something independent to check against.
    // A value typed in the form wins over the parser. The parser misses or
    // mangles the company on plenty of postings, and the user correcting it is
    // better information than re-deriving it here.
    const detected = extractJobInfo(jd);
    const jobRole =
      (typeof requestedJobRole === "string" ? requestedJobRole.trim() : "") ||
      detected.jobRole;
    const companyName =
      (typeof requestedCompanyName === "string"
        ? requestedCompanyName.trim()
        : "") || detected.companyName;

    const analysis = analyzeJobDescription(jd, {
      excludeTerms: [companyName, jobRole].filter(Boolean),
    });
    console.log(
      `[ATS] JD analysed: title=${analysis.title ?? "n/a"}, domain=${
        analysis.domain ?? "none"
      }, required=${analysis.required.length}, preferred=${analysis.preferred.length}`
    );
    const targetJobRole = jobRole || analysis.title || "";

    // 2. Generate.
    const firstPass = await callModel(
      buildAnalyzeUserPrompt({
        jd,
        resumeContent,
        analysis,
        targetJobRole,
        targetCompany: companyName,
        companies: [
          profileData?.company_1,
          profileData?.company_2,
          profileData?.company_3,
        ].filter(Boolean),
      }),
      apiProvider
    );

    try {
      resumeData = parseResumeJson(firstPass);
    } catch {
      console.error("Failed to parse JSON response:", firstPass);
      return NextResponse.json(
        { error: "Failed to parse AI response", rawResponse: firstPass },
        { status: 500 }
      );
    }

    mergeProfileData(resumeData, profileData);
    normalizeExperience(resumeData, analysis, targetJobRole);
    normalizeSkills(resumeData, analysis);
    sanitizeResumeText(resumeData, companyName);

    // 3. Score against the brief.
    atsReport = scoreResume(resumeData, analysis);
    console.log(
      `[ATS] Pass 1 score ${atsReport.score} — required ${atsReport.requiredCovered}/${atsReport.requiredTotal}, preferred ${atsReport.preferredCovered}/${atsReport.preferredTotal}`
    );

    // 4. If required coverage is short, revise the resume we just produced
    //    rather than regenerating it, so the parts that already score stay put.
    const requiredRatio =
      atsReport.requiredTotal === 0
        ? 1
        : atsReport.requiredCovered / atsReport.requiredTotal;
    // Only required keywords that are listed but unevidenced count towards the
    // tolerance — a preferred keyword sitting in the Skills list is fine.
    const unevidencedRequired = atsReport.skillsOnly.filter((term) =>
      analysis.required.some((keyword) => keyword.term === term)
    );
    const needsGapFill =
      requiredRatio < REQUIRED_COVERAGE_TARGET ||
      unevidencedRequired.length >= SKILLS_ONLY_TOLERANCE;

    if (needsGapFill) {
      console.log(
        `[ATS] Running gap-fill pass: ${atsReport.missingRequired.length} required keyword(s) missing, ${unevidencedRequired.length} listed but not evidenced`
      );
      try {
        const revised = await callModel(
          buildGapFillPrompt({
            resumeJson: JSON.stringify(resumeData, null, 2),
            report: atsReport,
            analysis,
            jd,
            targetJobRole,
          }),
          apiProvider
        );
        const revisedData = parseResumeJson(revised);
        mergeProfileData(revisedData, profileData);
        normalizeExperience(revisedData, analysis, targetJobRole);
        normalizeSkills(revisedData, analysis);
        sanitizeResumeText(revisedData, companyName);

        const revisedReport = scoreResume(revisedData, analysis);
        console.log(
          `[ATS] Pass 2 score ${revisedReport.score} — required ${revisedReport.requiredCovered}/${revisedReport.requiredTotal}`
        );
        // Keep the revision only if it actually scored better.
        if (revisedReport.score >= atsReport.score) {
          resumeData = revisedData;
          atsReport = revisedReport;
        } else {
          console.log("[ATS] Gap-fill scored lower; keeping the first pass.");
        }
      } catch (gapFillError) {
        // A failed second pass must not cost the user the first one.
        console.error("[ATS] Gap-fill pass failed; keeping pass 1.", gapFillError);
      }
    }

    const template = requestedTemplate || "standard";

    let pdfBase64: string | undefined;
    let pdfError: string | undefined;
    try {
      const pdfResult = await generatePdfBase64(resumeData, template);
      pdfBase64 = pdfResult ?? undefined;
    } catch (pdfErr: any) {
      console.error("PDF generation failed", pdfErr);
      pdfError =
        pdfErr instanceof Error
          ? pdfErr.message
          : pdfErr?.message ||
            pdfErr?.error?.message ||
            "PDF generation failed. Ensure Puppeteer/Chromium is installed.";
    }

    // The PDF is filed here, on the server, as part of generation — the browser
    // is not asked to save it. Role and company come from the same JD parse
    // used for keyword extraction, so no client-supplied values are trusted.
    let savedPath: string | undefined;
    let saveError: string | undefined;
    if (pdfBase64) {
      try {
        const saved = await saveResumePdf({
          pdfBase64,
          jobRole,
          companyName,
          candidateName: resumeData?.name,
          jobDescription: jd,
        });
        savedPath = saved.path;
        console.log(`[SAVE] Resume written to ${saved.path}`);
      } catch (writeErr) {
        // A failed write must not cost the user the generated resume.
        saveError =
          writeErr instanceof Error ? writeErr.message : "Failed to save the PDF";
        console.error("[SAVE] Could not write resume PDF:", writeErr);
      }
    }

    return NextResponse.json({
      resume: resumeData,
      atsReport,
      ...(pdfBase64 && { pdfBase64 }),
      ...(pdfError && { pdfError }),
      ...(savedPath && { savedPath }),
      ...(saveError && { saveError }),
    });
  } catch (error) {
    console.error("Error analyzing resume:", error);

    if (error instanceof ProviderError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }

    // If the resume was produced before the failure, hand it back anyway.
    if (typeof resumeData !== "undefined") {
      console.warn("Returning resume despite error:", error);
      return NextResponse.json({
        resume: resumeData,
        atsReport,
        pdfError: error instanceof Error ? error.message : "An error occurred",
      });
    }

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "An error occurred while analyzing the resume",
      },
      { status: 500 }
    );
  }
}
