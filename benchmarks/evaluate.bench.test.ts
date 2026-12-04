/**
 * Before/after benchmark on identical inputs (same JD, same profile).
 *
 * "Before" = text of the resumes the previous generator exported for these
 * applications (.cache/benchmark/old/<case>.txt, extracted from the PDFs).
 * "After"  = responses saved by scripts/benchmark-run.mjs.
 * Both are scored with the same deterministic checks. Run: npm run benchmark
 */
import { it } from "vitest";
import fs from "fs";
import path from "path";
import { buildCandidateFacts, ProfileData } from "@/lib/pipeline/candidate";
import { evidenceCorpus } from "@/lib/pipeline/select";
import { prepareJd } from "@/lib/pipeline/jd-prep";
import { validateDocument, ValidationContext } from "@/lib/pipeline/validate";
import { buildCoverageMatrix, keywordAlignment } from "@/lib/pipeline/scoring";
import { extractNumbers, wordCount } from "@/lib/pipeline/text";
import type { ResumeDocument } from "@/lib/pipeline/resume";
import type { JdKeyword } from "@/lib/ats/keywords";

const ROOT = process.cwd();
const CASES = [
  { key: "motion", company: "Motion", title: "Senior Software Engineer" },
  { key: "cato-sre", company: "Cato Networks", title: "Senior Site Reliability Engineer" },
  { key: "minutehouse", company: "Minutehouse", title: "Full-Stack Developer" },
  { key: "bcd", company: "BCD", title: "Senior AWS Cloud Engineer" },
];
const RUN_SUFFIX = process.env.BENCH_RUN || "openrouter.maximum.standard";

const profile: ProfileData = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "resume-profile.json"), "utf8"));
const candidate = buildCandidateFacts(profile);

const COMPANY_KEYS = ["luma", "kintsugi", "happier"];

/** Parses the two layouts the previous templates produced. */
function parseOld(text: string): ResumeDocument {
  const lines = text.replace(/\r/g, "").split("\n").map((l) => l.trim()).filter(Boolean);
  const idx = (re: RegExp) => lines.findIndex((l) => re.test(l));
  const sumAt = idx(/^(PROFESSIONAL SUMMARY|Summary)$/);
  const expAt = idx(/^(PROFESSIONAL EXPERIENCE|Experience)$/);
  const nextHeading = (from: number) => {
    const i = lines.findIndex((l, j) => j > from && /^(TECHNICAL SKILLS|EDUCATION|Education|Skills|PROFESSIONAL EXPERIENCE|Experience|CERTIFICATIONS)$/.test(l));
    return i === -1 ? lines.length : i;
  };
  const summary = lines.slice(sumAt + 1, nextHeading(sumAt)).join(" ");
  const expLines = lines.slice(expAt + 1, nextHeading(expAt));
  const skillsAt = idx(/^(TECHNICAL SKILLS|Skills)$/);
  const skillItems = skillsAt === -1 ? [] : lines.slice(skillsAt + 1, nextHeading(skillsAt)).join(", ").split(/,|:/).map((s) => s.trim()).filter((s) => s && s.split(" ").length <= 4);

  const roles = candidate.employers.map((e) => ({
    employerId: e.id, title: "", company: e.company, startDate: e.startDate, endDate: e.endDate, location: e.location, bullets: [] as ResumeDocument["roles"][number]["bullets"],
  }));
  let current = -1;
  let pendingTitle = "";
  let buffer: string[] = [];
  const flush = () => {
    if (current >= 0 && buffer.length) {
      const text = buffer.join(" ").replace(/\s+/g, " ").trim();
      if (text) roles[current].bullets.push({ id: `${roles[current].employerId}-B${roles[current].bullets.length + 1}`, text, recordIds: [], responsibilityIds: [], metricIds: [], evidence: "hypothetical", origin: "writer" });
    }
    buffer = [];
  };
  for (const raw of expLines) {
    const companyIdx = COMPANY_KEYS.findIndex((k) => raw.toLowerCase().startsWith(k));
    if (companyIdx !== -1) {
      flush();
      current = companyIdx;
      if (pendingTitle) roles[current].title = pendingTitle;
      pendingTitle = "";
      // Layout A: "Company | Location  bullet  bullet"
      const parts = raw.split(/\s{2,}/).slice(1);
      parts.forEach((p) => { buffer = [p]; flush(); });
      continue;
    }
    const titleWithDates = raw.match(/^(.+?) \| [A-Z][a-z]{2} \d{4}/);
    if (titleWithDates) { flush(); pendingTitle = titleWithDates[1]; continue; }
    if (/^\d{2}\/\d{4}/.test(raw)) continue; // Layout B dates line
    if (current >= 0 && !roles[current].title && !/^�/.test(raw)) { roles[current].title = raw; continue; }
    if (/^�/.test(raw)) { flush(); buffer = [raw.replace(/^�\s*/, "")]; continue; }
    if (current >= 0) buffer.push(raw);
  }
  flush();
  return {
    name: candidate.name, email: candidate.email, phone: candidate.phone, location: candidate.location, linkedin: "",
    summary: { text: summary, recordIds: [], origin: "writer" }, roles,
    skills: [{ category: "All", items: skillItems }], education: candidate.education, certifications: [],
  };
}

function fromNew(resume: any): ResumeDocument {
  return {
    name: resume.name, email: resume.email, phone: resume.phone, location: resume.location, linkedin: "",
    summary: { text: resume.summary, recordIds: [], origin: "writer" },
    roles: resume.experience.map((e: any, i: number) => ({
      employerId: candidate.employers[i].id, title: e.title, company: e.company, startDate: e.startDate, endDate: e.endDate, location: e.location,
      bullets: e.achievements.map((t: string, j: number) => ({ id: `${candidate.employers[i].id}-B${j + 1}`, text: t, recordIds: [], responsibilityIds: [], metricIds: [], evidence: "hypothetical", origin: "writer" })),
    })),
    skills: Object.entries(resume.hardSkills || {}).map(([category, items]) => ({ category, items: items as string[] })),
    education: resume.education, certifications: [],
  };
}

/** The previous generator's headline number: 80% keyword coverage + 20% hygiene. */
function oldFormulaScore(doc: ResumeDocument, keywords: JdKeyword[]): number {
  const ka = keywordAlignment(doc, keywords);
  let earned = 0, possible = 0;
  for (const t of ka.terms) {
    const w = t.priority === "required" ? 3 : 1;
    possible += w;
    if (t.inExperience || t.inSummary) earned += w; else if (t.inSkills) earned += w * 0.6;
  }
  const keywordScore = possible ? (earned / possible) * 100 : 0;
  const bullets = doc.roles.flatMap((r) => r.bullets);
  const skills = doc.skills.flatMap((s) => s.items).length;
  const checks = [true, true, true, true, wordCount(doc.summary.text) >= 40, doc.roles.length >= 2, true, bullets.length >= 12, skills >= 28, !bullets.some((b) => /^(helped|assisted|participated|supported|worked on|collaborated|contributed|responsible for|tasked with)/i.test(b.text))];
  return Math.round(keywordScore * 0.8 + (checks.filter(Boolean).length / 10) * 100 * 0.2);
}

const FACTUAL = ["drafting-note", "unsupported-qualification", "unsupported-metric", "anachronism", "broken-sentence", "employment-changed", "wrong-years", "target-company"];
const QUALITY = ["keyword-insertion", "jd-copy", "duplicate", "weak-opener", "seniority-inflation", "adopted-target-title", "tool-list", "first-person", "repeated-opener", "templated-structure", "buzzword"];

function measure(doc: ResumeDocument, ctx: ValidationContext, keywords: JdKeyword[]) {
  const issues = validateDocument(doc, ctx);
  const count = (codes: string[]) => Object.fromEntries(codes.map((c) => [c, issues.filter((i) => i.code === c).length]).filter(([, n]) => n));
  const bullets = doc.roles.flatMap((r) => r.bullets);
  const words = bullets.map((b) => wordCount(b.text));
  const ka = keywordAlignment(doc, keywords);
  return {
    bulletsPerRole: doc.roles.map((r) => r.bullets.length).join("/"),
    avgBulletWords: Math.round(words.reduce((a, b) => a + b, 0) / Math.max(1, words.length)),
    bulletsIn18to32: `${words.filter((w) => w >= 18 && w <= 32).length}/${words.length}`,
    unconfirmedFigures: [doc.summary.text, ...bullets.map((b) => b.text)].flatMap((t) => extractNumbers(t.replace(/\b\d{1,2}\+?\s*years\b/gi, ""))).length,
    skillsListed: doc.skills.flatMap((s) => s.items).length,
    summaryWords: wordCount(doc.summary.text),
    titlesPreserved: doc.roles.every((r, i) => r.title === candidate.employers[i].title),
    factualIssues: count(FACTUAL),
    factualTotal: issues.filter((i) => FACTUAL.includes(i.code)).length,
    qualityIssues: count(QUALITY),
    qualityTotal: issues.filter((i) => QUALITY.includes(i.code)).length,
    keywordAlignment: ka.score,
    requiredKeywordsInExperience: `${ka.requiredDemonstrated}/${ka.requiredTotal}`,
    oldFormulaAtsScore: oldFormulaScore(doc, keywords),
  };
}

it("before/after benchmark", () => {
  const out: any[] = [];
  for (const c of CASES) {
    const jd = fs.readFileSync(path.join(ROOT, "tests", "fixtures", "jds", `${c.key}.jd`), "utf8");
    const prepared = prepareJd(jd, { excludeTerms: [c.company, c.title] });
    const ctx: ValidationContext = {
      candidate, records: new Map(), requirements: [],
      jdLines: [...prepared.duties.responsibilities, ...prepared.duties.requirements],
      targetCompany: c.company, targetTitle: c.title, corpus: evidenceCorpus(candidate),
    };
    const row: any = { case: c.key };
    const oldPath = path.join(ROOT, ".cache", "benchmark", "old", `${c.key}.txt`);
    if (fs.existsSync(oldPath)) row.before = measure(parseOld(fs.readFileSync(oldPath, "utf8")), ctx, prepared.analysis.keywords);
    const newPath = path.join(ROOT, ".cache", "benchmark", `${c.key}.${RUN_SUFFIX}.json`);
    if (fs.existsSync(newPath)) {
      const saved = JSON.parse(fs.readFileSync(newPath, "utf8"));
      const r = saved.report;
      row.after = measure(fromNew(saved.resume), ctx, prepared.analysis.keywords);
      // Recompute coverage with the current matrix logic from the saved run
      // (bullet-to-requirement links and the reviewer's judgments).
      const doc = fromNew(saved.resume);
      doc.roles.forEach((role) => role.bullets.forEach((b) => {
        const saved = r.bullets.find((x: any) => x.text === b.text);
        if (saved) { b.id = saved.bulletId; b.responsibilityIds = saved.responsibilityIds; b.evidence = saved.evidence; }
      }));
      const review: any = { coverage: r.coverage.filter((c: any) => c.reviewerStatus).map((c: any) => ({ requirementId: c.requirementId, status: c.reviewerStatus, bulletIds: c.bulletIds, rationale: c.rationale })) };
      const plannerGaps = new Set<string>(r.coverage.filter((c: any) => c.deterministicStatus === "unsupported").map((c: any) => c.requirementId));
      const coverage = buildCoverageMatrix(doc, r.requirements, evidenceCorpus(candidate), plannerGaps, review, candidate.exactYears);
      const cov = (s: string) => coverage.filter((x: any) => x.status === s && !x.gate).length;
      row.afterReport = {
        readiness: r.readiness.status,
        internalEstimate: `${r.scores.firstPass.overall} -> ${r.scores.final.overall}`,
        dimensions: r.scores.final.dimensions,
        coverage: `full ${cov("full")}, partial ${cov("partial")}, missing ${cov("missing")}, unsupported ${cov("unsupported")}`,
        criticalHighDemonstrated: `${coverage.filter((x: any) => !x.gate && ["critical", "high"].includes(x.importance) && x.status === "full").length}/${coverage.filter((x: any) => !x.gate && ["critical", "high"].includes(x.importance)).length}`,
        gatesUnmetRecomputed: coverage.filter((x: any) => x.gate && x.priority === "required" && x.status !== "full").map((x: any) => x.text.slice(0, 60)),
        gaps: r.qualificationGaps.map((g: any) => g.text.slice(0, 70)),
        unmetGates: r.gates.filter((g: any) => g.status === "unmet").length,
        pool: `${r.pool.proposed} proposed / ${r.pool.rejected} rejected / ${r.pool.duplicates} dup / ${r.pool.selected} selected`,
        repairs: `${r.repairs.filter((x: any) => x.action === "patched").length} patched, ${r.repairs.filter((x: any) => x.action === "rejected-patch").length} rejected, ${r.repairs.filter((x: any) => x.action === "removed").length} removed`,
        reviewerBulletAvg: (() => { const s = r.bullets.filter((b: any) => b.scores).map((b: any) => Object.values(b.scores as Record<string, number>).reduce((a, v) => a + v, 0) / 10); return s.length ? Number((s.reduce((a: number, b: number) => a + b, 0) / s.length).toFixed(2)) : null; })(),
        pdf: r.pdf ? `${r.pdf.pageCount}p ${r.pdf.density} lastPage ${r.pdf.lastPageFill} ok=${r.pdf.ok}` : null,
        ai: `${r.ai.callCount} calls, ${r.ai.inputTokens} in / ${r.ai.outputTokens} out tokens, cost ${r.ai.costUsd ?? "n/a"}`,
        latencySec: Math.round(r.timings.total / 1000),
        model: r.model,
      };
    }
    out.push(row);
  }
  const file = path.join(ROOT, ".cache", "benchmark", `comparison.${RUN_SUFFIX}.json`);
  fs.writeFileSync(file, JSON.stringify(out, null, 2));
  console.log(`wrote ${file}`);
});
