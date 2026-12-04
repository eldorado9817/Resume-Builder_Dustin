/**
 * PDF rendering with page fitting and post-render text validation.
 *
 * The PDF is rendered at a density level, its text is extracted from the
 * actual PDF bytes, and the extracted text is checked against the validated
 * resume. If the last page is nearly empty (or a single page is sparse), the
 * next density level is tried. The chosen render is the one whose real page
 * layout is balanced.
 */
import fs from "fs/promises";
import path from "path";
import Mustache from "mustache";
import type { LegacyResume } from "./resume";
import { findDraftingMarker, normalizeForCompare } from "./text";

export interface Density {
  name: "relaxed" | "normal" | "compact" | "tight";
  fontPt: number;
  lineHeight: number;
  sectionGapPt: number;
  entryGapPt: number;
  bulletGapPt: number;
  nameSizePt: number;
  marginIn: number;
}

export const DENSITIES: Record<Density["name"], Density> = {
  relaxed: { name: "relaxed", fontPt: 11, lineHeight: 1.3, sectionGapPt: 13, entryGapPt: 10, bulletGapPt: 2.5, nameSizePt: 24, marginIn: 0.6 },
  normal: { name: "normal", fontPt: 11, lineHeight: 1.22, sectionGapPt: 10, entryGapPt: 8, bulletGapPt: 1.5, nameSizePt: 22, marginIn: 0.5 },
  compact: { name: "compact", fontPt: 10.5, lineHeight: 1.17, sectionGapPt: 8, entryGapPt: 6, bulletGapPt: 1, nameSizePt: 20, marginIn: 0.5 },
  tight: { name: "tight", fontPt: 10, lineHeight: 1.13, sectionGapPt: 6, entryGapPt: 5, bulletGapPt: 0.5, nameSizePt: 18, marginIn: 0.45 },
};

export interface PdfValidation {
  ok: boolean;
  pageCount: number;
  density: Density["name"];
  lastPageFill: number;
  missingBullets: string[];
  missingSections: string[];
  draftingMarkers: string[];
  problems: string[];
  score: number;
  attempts: Array<{ density: string; pages: number; lastPageFill: number }>;
  textLength: number;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function formatResumeDate(value: unknown): string {
  const text = String(value || "").trim();
  const match = text.match(/^(\d{1,2})\/(\d{4})$/);
  if (!match) return text;
  const month = parseInt(match[1], 10);
  return month >= 1 && month <= 12 ? `${MONTHS[month - 1]} ${match[2]}` : text;
}

function ensurePeriod(text: string): string {
  const t = String(text || "").trim();
  return !t || /[.!?]$/.test(t) ? t : `${t}.`;
}

export function densityCss(d: Density): string {
  return `:root{--fs:${d.fontPt}pt;--lh:${d.lineHeight};--section-gap:${d.sectionGapPt}pt;--entry-gap:${d.entryGapPt}pt;--bullet-gap:${d.bulletGapPt}pt;--name-size:${d.nameSizePt}pt;}`;
}

/** Builds the Mustache view shared by both templates. */
export function buildView(resume: LegacyResume, density: Density): Record<string, unknown> {
  const contactParts = [resume.phone, resume.email, resume.location].map((v) => String(v || "").trim()).filter(Boolean);
  const linkedin = String(resume.linkedin || "").trim();
  const skills = Object.entries(resume.hardSkills || {})
    .filter(([, v]) => Array.isArray(v) && v.length)
    .map(([key, value]) => ({ key, valueString: (value as string[]).join(", ") }));

  const experience = (resume.experience || []).map((exp) => {
    const achievements = (exp.achievements || []).map((a) => ensurePeriod(a)).filter(Boolean);
    const start = formatResumeDate(exp.startDate);
    const end = formatResumeDate(exp.endDate);
    return {
      title: exp.title,
      company: exp.company,
      location: exp.location,
      dateRange: [start, end].filter(Boolean).join(" – "),
      achievements,
      // The header stays with its first bullets so a role never starts with
      // its header alone at the bottom of a page.
      leadAchievements: achievements.slice(0, 2),
      restAchievements: achievements.slice(2),
    };
  });

  return {
    densityCss: densityCss(density),
    name: resume.name,
    contactLine: contactParts.join(" | "),
    hasLinkedin: Boolean(linkedin),
    linkedinDisplay: linkedin.replace(/^https?:\/\/(www\.)?/i, ""),
    linkedinHref: /^https?:\/\//i.test(linkedin) ? linkedin : `https://${linkedin}`,
    summary: resume.summary,
    hasSummary: Boolean(resume.summary?.trim()),
    hasSkills: skills.length > 0,
    skills,
    hasExperience: experience.length > 0,
    experience,
    hasEducation: (resume.education || []).length > 0,
    education: resume.education,
    hasCertifications: (resume.certifications || []).length > 0,
    certifications: resume.certifications,
  };
}

function launchOptions(puppeteer: any) {
  const options: any = { headless: true, args: ["--no-sandbox", "--disable-setuid-sandbox"] };
  const exe = process.env.PUPPETEER_EXECUTABLE_PATH || process.env.CHROME_PATH;
  if (exe) options.executablePath = exe;
  else if (typeof puppeteer.executablePath === "function") {
    try {
      const p = puppeteer.executablePath();
      if (p) options.executablePath = p;
    } catch {
      /* use bundled default */
    }
  }
  return options;
}

async function loadTemplate(template: string): Promise<string> {
  const safe = /^[a-z0-9-]+$/i.test(template) ? template : "standard";
  try {
    return await fs.readFile(path.join(process.cwd(), "templates", `${safe}.html`), "utf8");
  } catch {
    return fs.readFile(path.join(process.cwd(), "templates", "standard.html"), "utf8");
  }
}

export async function extractPdfPages(bytes: Uint8Array): Promise<string[]> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const { text } = await extractText(pdf, { mergePages: false });
  return Array.isArray(text) ? text : [String(text)];
}

const REQUIRED_SECTIONS = ["Professional Summary", "Technical Skills", "Professional Experience", "Education"];

export function validatePdfText(pages: string[], resume: LegacyResume, density: Density["name"], attempts: PdfValidation["attempts"]): PdfValidation {
  const full = pages.join("\n");
  const normalized = normalizeForCompare(full);
  const problems: string[] = [];

  const missingBullets = (resume.experience || [])
    .flatMap((e) => e.achievements || [])
    .filter((b) => !normalized.includes(normalizeForCompare(b.replace(/[.!?]$/, ""))));
  if (missingBullets.length) problems.push(`${missingBullets.length} bullet(s) not found in the PDF text`);

  const missingSections = REQUIRED_SECTIONS.filter((s) => {
    if (s === "Professional Summary" && !resume.summary) return false;
    if (s === "Technical Skills" && !Object.keys(resume.hardSkills || {}).length) return false;
    if (s === "Education" && !(resume.education || []).length) return false;
    return !normalized.includes(normalizeForCompare(s));
  });
  if (missingSections.length) problems.push(`missing section heading(s): ${missingSections.join(", ")}`);

  for (const exp of resume.experience || []) {
    for (const field of [exp.title, exp.company, formatResumeDate(exp.startDate)]) {
      if (field && !normalized.includes(normalizeForCompare(field))) problems.push(`employment text "${field}" not found`);
    }
  }
  if (resume.name && !normalized.includes(normalizeForCompare(resume.name))) problems.push("candidate name not found");
  if (resume.summary && !normalized.includes(normalizeForCompare(resume.summary).slice(0, 60))) problems.push("summary text not found");

  const draftingMarkers: string[] = [];
  for (const page of pages) {
    const marker = findDraftingMarker(page);
    if (marker) draftingMarkers.push(marker);
  }
  if (draftingMarkers.length) problems.push(`drafting text in PDF: ${draftingMarkers.join(", ")}`);

  const pageCount = pages.length;
  const fullPage = Math.max(...pages.slice(0, -1).map((p) => p.replace(/\s+/g, "").length), 1);
  const lastPageFill = pageCount > 1 ? Math.min(1, pages[pageCount - 1].replace(/\s+/g, "").length / fullPage) : Math.min(1, pages[0].replace(/\s+/g, "").length / 4200);
  if (pageCount > 2) problems.push(`${pageCount} pages; keep the resume to two`);
  if (pageCount > 1 && lastPageFill < 0.2) problems.push(`last page is nearly empty (${Math.round(lastPageFill * 100)}% used)`);

  let score = 100;
  score -= Math.min(40, missingBullets.length * 10);
  score -= missingSections.length * 10;
  score -= draftingMarkers.length ? 40 : 0;
  score -= pageCount > 2 ? 20 : 0;
  score -= pageCount > 1 && lastPageFill < 0.2 ? 10 : 0;
  score -= problems.filter((p) => p.startsWith("employment") || p.includes("name")).length * 10;

  return {
    ok: missingBullets.length === 0 && missingSections.length === 0 && draftingMarkers.length === 0 && pageCount <= 2,
    pageCount,
    density,
    lastPageFill: Math.round(lastPageFill * 100) / 100,
    missingBullets,
    missingSections,
    draftingMarkers,
    problems,
    score: Math.max(0, score),
    attempts,
    textLength: full.length,
  };
}

/** Is this layout acceptable without trying another density? */
function balanced(pages: number, fill: number): boolean {
  if (pages === 1) return fill >= 0.72;
  if (pages === 2) return fill >= 0.3;
  return false;
}

export async function renderResumePdf(
  resume: LegacyResume,
  template: string
): Promise<{ pdfBase64: string; validation: PdfValidation }> {
  const tpl = await loadTemplate(template);
  const puppeteer = await import("puppeteer");
  const browser = await puppeteer.default.launch(launchOptions(puppeteer.default));
  const attempts: PdfValidation["attempts"] = [];
  const results = new Map<string, { bytes: Uint8Array; pages: string[] }>();

  const render = async (density: Density) => {
    const cached = results.get(density.name);
    if (cached) return cached;
    const html = Mustache.render(tpl, buildView(resume, density));
    const page = await browser.newPage();
    try {
      await page.setContent(html, { waitUntil: "load", timeout: 20000 });
      const m = `${density.marginIn}in`;
      const bytes = await page.pdf({ format: "Letter", margin: { top: m, right: m, bottom: m, left: m }, printBackground: true });
      const pages = await extractPdfPages(bytes);
      const fill = pages.length > 1
        ? pages[pages.length - 1].replace(/\s+/g, "").length / Math.max(...pages.slice(0, -1).map((p) => p.replace(/\s+/g, "").length), 1)
        : pages[0].replace(/\s+/g, "").length / 4200;
      attempts.push({ density: density.name, pages: pages.length, lastPageFill: Math.round(fill * 100) / 100 });
      const result = { bytes, pages };
      results.set(density.name, result);
      return result;
    } finally {
      await page.close();
    }
  };

  try {
    let chosen: Density = DENSITIES.normal;
    let current = await render(chosen);
    const fillOf = (r: { pages: string[] }) => attempts.find((a) => results.get(a.density) === r)?.lastPageFill ?? 1;

    // Preference order, readability first:
    //   1. normal if balanced;
    //   2. a sparse single page gets relaxed spacing if it still fits;
    //   3. overflow that compact (10.5pt) pulls back onto one page;
    //   4. a balanced two pages at 11pt (relaxed spacing) instead of a stub page;
    //   5. tight (10pt) only when nothing above gives a balanced layout.
    const isBalanced = (r: { pages: string[] }) => balanced(r.pages.length, fillOf(r));
    if (!isBalanced(current)) {
      if (current.pages.length === 1) {
        const relaxed = await render(DENSITIES.relaxed);
        if (relaxed.pages.length === 1) {
          chosen = DENSITIES.relaxed;
          current = relaxed;
        }
      } else {
        const candidates: Array<[Density, { bytes: Uint8Array; pages: string[] }]> = [[DENSITIES.normal, current]];
        let picked: [Density, { bytes: Uint8Array; pages: string[] }] | null = null;
        const compact = await render(DENSITIES.compact);
        candidates.push([DENSITIES.compact, compact]);
        if (compact.pages.length === 1) picked = [DENSITIES.compact, compact];
        if (!picked && current.pages.length === 2) {
          const relaxed = await render(DENSITIES.relaxed);
          candidates.push([DENSITIES.relaxed, relaxed]);
          if (relaxed.pages.length === 2 && fillOf(relaxed) >= 0.3) picked = [DENSITIES.relaxed, relaxed];
        }
        if (!picked && compact.pages.length === 2 && fillOf(compact) >= 0.3) picked = [DENSITIES.compact, compact];
        if (!picked) {
          const tight = await render(DENSITIES.tight);
          candidates.push([DENSITIES.tight, tight]);
          if (tight.pages.length <= 2 && isBalanced(tight)) picked = [DENSITIES.tight, tight];
        }
        if (!picked) {
          // Nothing balanced: fewest pages, then the fullest last page.
          picked = candidates.sort((a, b) => a[1].pages.length - b[1].pages.length || fillOf(b[1]) - fillOf(a[1]))[0];
        }
        [chosen, current] = picked;
      }
    }

    const validation = validatePdfText(current.pages, resume, chosen.name, attempts);
    return { pdfBase64: Buffer.from(current.bytes).toString("base64"), validation };
  } finally {
    await browser.close();
  }
}
