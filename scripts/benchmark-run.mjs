/**
 * Runs the real generator over HTTP for the regression job descriptions and
 * stores each response in .cache/benchmark/ (gitignored).
 *
 *   1. npm run build
 *   2. RESUME_OUTPUT_DIR=.cache/benchmark-output npx next start -p 3123
 *      (the override keeps benchmark PDFs out of resume/, so real
 *      applications are never overwritten)
 *   3. node scripts/benchmark-run.mjs [--provider openai] [--mode maximum] [--only motion,bcd] [--template standard]
 *
 * Uses data/resume-profile.json, the same profile the app uses. This makes
 * real AI calls and costs money.
 */
import fs from "fs/promises";
import path from "path";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, arg, i, all) => {
    if (arg.startsWith("--")) pairs.push([arg.slice(2), all[i + 1]]);
    return pairs;
  }, [])
);
const provider = args.provider || "openai";
const mode = args.mode || "maximum";
const template = args.template || "standard";
const port = args.port || "3123";
const only = args.only ? args.only.split(",") : null;

const CASES = [
  { key: "motion", jobRole: "Senior Software Engineer", companyName: "Motion" },
  { key: "cato-sre", jobRole: "Senior Site Reliability Engineer", companyName: "Cato Networks" },
  { key: "minutehouse", jobRole: "Full-Stack Developer", companyName: "Minutehouse" },
  { key: "bcd", jobRole: "Senior AWS Cloud Engineer", companyName: "BCD" },
];

const root = process.cwd();
const profile = JSON.parse(await fs.readFile(path.join(root, "data", "resume-profile.json"), "utf8"));
const outDir = path.join(root, ".cache", "benchmark");
await fs.mkdir(outDir, { recursive: true });

for (const c of CASES.filter((c) => !only || only.includes(c.key))) {
  const jd = await fs.readFile(path.join(root, "tests", "fixtures", "jds", `${c.key}.jd`), "utf8");
  const started = Date.now();
  const res = await fetch(`http://localhost:${port}/api/analyze`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jd, profileData: profile, apiProvider: provider, mode, template, jobRole: c.jobRole, companyName: c.companyName }),
  });
  const body = await res.json();
  const wall = Date.now() - started;
  const label = `${c.key}.${provider}.${mode}.${template}`;
  if (!res.ok) {
    console.log(`${label}: HTTP ${res.status} ${body.error}`);
    await fs.writeFile(path.join(outDir, `${label}.error.json`), JSON.stringify(body, null, 2));
    continue;
  }
  const { pdfBase64, ...rest } = body;
  await fs.writeFile(path.join(outDir, `${label}.json`), JSON.stringify({ ...rest, wallMs: wall }, null, 2));
  if (pdfBase64) await fs.writeFile(path.join(outDir, `${label}.pdf`), Buffer.from(pdfBase64, "base64"));
  const r = body.report;
  console.log(
    `${label}: ${r.readiness.status}, estimate ${r.scores.firstPass.overall}->${r.scores.final.overall}, ` +
      `${r.ai.callCount} calls, ${r.ai.inputTokens}+${r.ai.outputTokens} tok, ${(wall / 1000).toFixed(0)}s, ` +
      `bullets ${body.resume.experience.map((e) => e.achievements.length).join("/")}, pdf ${r.pdf?.pageCount}p ${r.pdf?.density} ok=${r.pdf?.ok}, ` +
      `critical ${r.issues.final.filter((i) => i.severity === "critical").length}, major ${r.issues.final.filter((i) => i.severity === "major").length}`
  );
}
