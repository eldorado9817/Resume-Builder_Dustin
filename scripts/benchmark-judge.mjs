/**
 * Independent blind pairwise evaluation of old vs new resumes for the same JD.
 * A model from a different family than the generator scores both versions in
 * random A/B order. Contact details are removed before anything is sent.
 *
 *   node scripts/benchmark-judge.mjs [--run openrouter.maximum.standard] [--model anthropic/claude-sonnet-4.5]
 *
 * Uses OPENROUTER_API_KEY from .env.local / .env. Makes real AI calls.
 */
import fs from "fs/promises";
import path from "path";

const args = Object.fromEntries(process.argv.slice(2).reduce((p, a, i, all) => (a.startsWith("--") ? [...p, [a.slice(2), all[i + 1]]] : p), []));
const run = args.run || "openrouter.maximum.standard";
const model = args.model || process.env.JUDGE_MODEL || "anthropic/claude-sonnet-4.5";
const root = process.cwd();

async function env(name) {
  for (const file of [".env.local", ".env"]) {
    try {
      const line = (await fs.readFile(path.join(root, file), "utf8")).split(/\r?\n/).find((l) => l.startsWith(`${name}=`));
      if (line && line.slice(name.length + 1).trim()) return line.slice(name.length + 1).trim();
    } catch {}
  }
  return process.env[name];
}
const key = await env("OPENROUTER_API_KEY");

const DIMENSIONS = ["jdInterpretation", "criticalResponsibilityCoverage", "technicalDepth", "achievementQuality", "naturalWriting", "seniorityAlignment", "experienceConsistency", "keywordRelevance", "credibility"];

const SYSTEM = `You are a senior engineering hiring manager doing a blind comparison of two resumes written for the same candidate and the same job description. The candidate's real employers, titles and dates are identical in both. Score each resume 1-10 on: ${DIMENSIONS.join(", ")}.
credibility = would a skeptical interviewer believe these claims for this candidate (penalize invented metrics, unsupported specialized qualifications such as clearances/GovCloud/FedRAMP/NIST/STIG, changed job titles, drafting notes or placeholders left in the document, keyword stuffing).
Return JSON only: {"A": {<dimension>: number}, "B": {<dimension>: number}, "preferred": "A"|"B", "rationale": "<3 sentences>"}`;

function newText(resume) {
  const lines = ["SUMMARY", resume.summary, "", "EXPERIENCE"];
  for (const e of resume.experience) {
    lines.push(`${e.title} | ${e.company} | ${e.startDate} - ${e.endDate}`);
    e.achievements.forEach((a) => lines.push(`- ${a}`));
  }
  lines.push("", "SKILLS", ...Object.entries(resume.hardSkills || {}).map(([k, v]) => `${k}: ${v.join(", ")}`));
  return lines.join("\n");
}

const results = [];
for (const c of ["motion", "cato-sre", "minutehouse", "bcd"]) {
  let saved;
  try {
    saved = JSON.parse(await fs.readFile(path.join(root, ".cache", "benchmark", `${c}.${run}.json`), "utf8"));
  } catch {
    console.log(`${c}: no new result`);
    continue;
  }
  const oldText = (await fs.readFile(path.join(root, ".cache", "benchmark", "old", `${c}.txt`), "utf8")).split(/\r?\n/).slice(2).join("\n");
  const jd = await fs.readFile(path.join(root, "tests", "fixtures", "jds", `${c}.jd`), "utf8");
  const newIsA = Math.random() < 0.5;
  const [A, B] = newIsA ? [newText(saved.resume), oldText] : [oldText, newText(saved.resume)];
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      max_tokens: 1500,
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: `JOB DESCRIPTION\n${jd.slice(0, 9000)}\n\n=== RESUME A ===\n${A}\n\n=== RESUME B ===\n${B}` },
      ],
    }),
  });
  const body = await res.json();
  if (!res.ok) {
    console.log(`${c}: judge error ${res.status} ${JSON.stringify(body).slice(0, 200)}`);
    continue;
  }
  const text = body.choices?.[0]?.message?.content || "";
  const parsed = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  const newScores = newIsA ? parsed.A : parsed.B;
  const oldScores = newIsA ? parsed.B : parsed.A;
  const avg = (s) => Number((DIMENSIONS.reduce((t, d) => t + Number(s[d] || 0), 0) / DIMENSIONS.length).toFixed(2));
  const row = { case: c, judge: body.model || model, newWasA: newIsA, preferred: (parsed.preferred === "A") === newIsA ? "new" : "old", oldAvg: avg(oldScores), newAvg: avg(newScores), old: oldScores, new: newScores, rationale: parsed.rationale };
  results.push(row);
  console.log(`${c}: preferred ${row.preferred}; old ${row.oldAvg} vs new ${row.newAvg}`);
}
await fs.writeFile(path.join(root, ".cache", "benchmark", `judge.${run}.json`), JSON.stringify(results, null, 2));
