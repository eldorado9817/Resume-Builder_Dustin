import { describe, expect, it } from "vitest";
import { generateResume } from "@/lib/pipeline/generate";
import { callStructured, CallRecord, extractJson, StructuredOutputError } from "@/lib/pipeline/llm";
import { IntelligenceSchema } from "@/lib/pipeline/schemas";
import { selectExperience } from "@/lib/pipeline/select";
import { buildCandidateFacts } from "@/lib/pipeline/candidate";
import { fakeLlm, INTEL, REVIEW, WRITER, CLEAN_WRITER } from "./fixtures/fake-llm";
import { NOW, PROFILE, readJd } from "./fixtures/profile";

const base = { jd: readJd("motion"), profile: PROFILE, provider: "openai" as const, companyName: "Motion", jobRole: "Senior Software Engineer", renderPdf: false, now: NOW };

describe("structured output handling", () => {
  it("extracts JSON from fences and surrounding prose", () => {
    expect(extractJson('Here you go:\n```json\n{"a": {"b": "}"}}\n```\nThanks')).toEqual({ a: { b: "}" } });
    expect(() => extractJson('{"a": [1, 2')).toThrow(/incomplete/);
  });

  it("coerces small schema drift instead of failing", () => {
    const parsed = IntelligenceSchema.parse({ ...INTEL, requirements: [{ ...INTEL.requirements[0], importance: "URGENT", signals: "end to end" }] });
    expect(parsed.requirements[0].importance).toBe("medium");
    expect(parsed.requirements[0].signals).toEqual(["end to end"]);
  });

  it("retries once on malformed JSON and then succeeds", async () => {
    const llm = fakeLlm({ intelligence: ["{ not json", INTEL] });
    const log: CallRecord[] = [];
    const out = await callStructured(llm, { label: "t", system: (await import("@/lib/pipeline/prompts")).INTELLIGENCE_SYSTEM_PROMPT, user: "{}", schema: IntelligenceSchema, maxTokens: 10, log });
    expect(out.requirements).toHaveLength(6);
    expect(log[0]).toMatchObject({ attempts: 2, ok: true });
    expect(llm.calls[1].user).toContain("YOUR PREVIOUS REPLY WAS REJECTED");
  });

  it("fails instead of exporting an empty resume when the writer refuses to write bullets (seen live)", async () => {
    const refusal = { experience: [{ employerId: "E1", bullets: [] }, { employerId: "E2", bullets: [] }, { employerId: "E3", bullets: [] }], skills: [], summary: { text: "Records are hypothetical, so no bullets were written.", recordIds: [] } };
    const llm = fakeLlm({ intelligence: [INTEL], writer: [refusal] });
    await expect(generateResume({ ...base, mode: "maximum", llm })).rejects.toThrow(/no experience bullets/);
  });

  it("fails cleanly after a second malformed reply", async () => {
    const llm = fakeLlm({ intelligence: [INTEL], writer: ['{"experience": "nope"'] });
    await expect(generateResume({ ...base, mode: "maximum", llm })).rejects.toBeInstanceOf(StructuredOutputError);
  });
});

describe("selection", () => {
  const candidate = buildCandidateFacts(PROFILE, NOW);
  const parsed = IntelligenceSchema.parse(JSON.parse(JSON.stringify(INTEL)));
  const result = selectExperience(parsed, candidate, ["TypeScript", "Node.js", "GraphQL", "React"], "Motion");
  const reason = (id: string) => result.decisions.find((d) => d.recordId === id)?.reason || "";

  it("rejects unsupported specialized qualifications and anachronisms", () => {
    expect(reason("X5")).toMatch(/specialized qualification/);
    expect(reason("X7")).toMatch(/LLM tooling was not available/);
  });
  it("removes near-duplicate records", () => {
    expect(reason("X4")).toMatch(/duplicate of X1/);
    expect(result.stats.duplicates).toBe(1);
  });
  it("never trusts a 'confirmed' label without matching candidate facts", () => {
    expect(result.selected.find((r) => r.id === "X10")?.evidenceStatus ?? result.decisions.find((d) => d.recordId === "X10")?.evidenceStatus).not.toBe("confirmed");
  });
  it("strips invented figures from planning records", () => {
    const x8 = result.selected.find((r) => r.id === "X8");
    expect(x8?.outcome || "").not.toMatch(/45/);
  });
  it("respects the 7/6/4 maxima and covers critical requirements in the latest role", () => {
    const per = (id: string) => result.selected.filter((r) => r.employerId === id).length;
    expect(per("E1")).toBeLessThanOrEqual(7);
    expect(per("E2")).toBeLessThanOrEqual(6);
    expect(per("E3")).toBeLessThanOrEqual(4);
    const e1Requirements = new Set(result.selected.filter((r) => r.employerId === "E1").flatMap((r) => r.responsibilityIds));
    expect(e1Requirements.has("R1") && e1Requirements.has("R2")).toBe(true);
  });
  it("keeps the official title and computed years in the blueprint", () => {
    expect(result.blueprint.identity).toMatchObject({ officialTitle: "Senior Software Engineer", yearsPhrase: "8+ years" });
    expect(result.blueprint.employers.map((e) => e.officialTitle)).toEqual(["Senior Software Engineer", "Software Engineer", "Junior Developer"]);
  });
});

describe("maximum-quality pipeline (adversarial)", async () => {
  const llm = fakeLlm({ intelligence: [INTEL], writer: [WRITER], review: [REVIEW] });
  const out = await generateResume({ ...base, mode: "maximum", llm });
  const bullets = out.resume.experience.flatMap((e) => e.achievements);
  const allText = [out.resume.summary, ...bullets, ...Object.values(out.resume.hardSkills).flat()].join(" ");

  it("makes exactly three AI calls in order", () => {
    expect(out.report.ai.calls.map((c) => c.label)).toEqual(["jd-intelligence", "resume-writer", "expert-review"]);
    expect(out.report.ai.callCount).toBe(3);
  });
  it("preserves official titles, employers, dates and locations", () => {
    expect(out.resume.experience.map((e) => [e.title, e.company, e.startDate, e.endDate, e.location])).toEqual([
      ["Senior Software Engineer", "Luma Health", "03/2022", "Present", "Remote / US"],
      ["Software Engineer", "Kintsugi", "10/2019", "02/2022", "California, US"],
      ["Junior Developer", "Happier Living", "05/2018", "09/2019", "California, US"],
    ]);
  });
  it("never exports invented metrics, placeholders, broken sentences or unsupported qualifications", () => {
    for (const bad of ["37%", "52%", "[add metric]", "Node. js", "GovCloud", "FedRAMP", "10 years"]) expect(allText).not.toContain(bad);
    expect(out.report.issues.final.filter((i) => i.severity === "critical")).toEqual([]);
  });
  it("corrects years of experience from the profile", () => {
    expect(out.resume.summary).toContain("8+ years");
  });
  it("accepts honest repairs and rejects patches that add facts", () => {
    const op = (id: string) => out.report.repairs.filter((r) => r.id === id).map((r) => r.action);
    expect(op("E1-B2")).toContain("patched");
    expect(op("E3-B2")).toContain("patched");
    expect(op("E2-B1")).toContain("rejected-patch");
    expect(op("E1-B3")).toEqual(expect.arrayContaining(["rejected-patch", "removed"]));
    expect(op("E1-B4")).toContain("removed");
    expect(bullets).toContain(WRITER.experience[1].bullets[0].text);
  });
  it("removes unsupported and filler skills", () => {
    const skills = Object.values(out.resume.hardSkills).flat();
    expect(skills).not.toContain("Rust");
    expect(skills).not.toContain("FedRAMP");
    expect(skills).not.toContain("Communication");
    expect(skills).toEqual(expect.arrayContaining(["TypeScript", "Node.js", "PostgreSQL", "Redis"]));
  });
  it("keeps unconfirmed work in a review state and reports genuine gaps", () => {
    expect(out.report.readiness.status).toBe("review-required");
    expect(out.report.reviewState.pendingConfirmation.length).toBe(bullets.length);
    expect(out.report.coverage.find((c) => c.requirementId === "R6")?.status).toBe("unsupported");
    expect(out.report.gates.some((g) => g.status === "unmet")).toBe(true);
    expect(out.report.qualificationGaps.map((g) => g.requirementId)).toContain("R6");
  });
  it("labels scores as internal estimates and reports first-pass vs final", () => {
    expect(out.report.scores.final.label).toMatch(/not an applicant tracking system score/);
    expect(out.report.scores.final.overall).toBeGreaterThanOrEqual(0);
    expect(out.report.issues.firstPass.critical).toBeGreaterThan(0);
  });
  it("does not leak the temporary experience pool into the report", () => {
    expect(JSON.stringify(out.report)).not.toContain("SECRET-POOL-TEXT");
    expect(out.report.pool.proposed).toBe(10);
  });
  it("sends no contact details to the AI", () => {
    const sent = llm.calls.map((c) => c.user).join(" ");
    expect(sent).not.toContain("candidate@example.com");
    expect(sent).not.toContain("555 010");
  });
});

describe("standard mode and provider failures", () => {
  it("does not mistake 'clinic staff' for a Staff-level claim", async () => {
    const { validateSummary } = await import("@/lib/pipeline/validate");
    const doc: any = { summary: { text: "Senior software engineer with 8+ years of experience. Ships tools that clinic staff review before use." }, roles: [], skills: [] };
    const ctx: any = { candidate: buildCandidateFacts(PROFILE, NOW), records: new Map(), requirements: [], jdLines: [], targetCompany: "Motion", targetTitle: "Staff Software Engineer", corpus: "" };
    expect(validateSummary(doc, ctx).some((i) => i.code === "seniority-inflation")).toBe(false);
    doc.summary.text = "Staff software engineer with 8+ years of experience. Leads platform work.";
    expect(validateSummary(doc, ctx).some((i) => i.code === "seniority-inflation" || i.code === "adopted-target-title")).toBe(true);
  });

  it("uses two calls when the first pass has no findings", async () => {
    const llm = fakeLlm({ intelligence: [INTEL], writer: [CLEAN_WRITER], review: [REVIEW] });
    const out = await generateResume({ ...base, mode: "standard", llm });
    expect(out.report.issues.firstPass).toMatchObject({ critical: 0, major: 0 });
    expect(out.report.ai.callCount).toBe(2);
    expect(out.report.review.performed).toBe(false);
  });

  it("runs the repair call in standard mode when the first pass has findings", async () => {
    const llm = fakeLlm({ intelligence: [INTEL], writer: [WRITER], review: [REVIEW] });
    const out = await generateResume({ ...base, mode: "standard", llm });
    expect(out.report.ai.callCount).toBe(3);
  });

  it("keeps the first pass, minus critical content, when the reviewer fails", async () => {
    const llm = fakeLlm({ intelligence: [INTEL], writer: [WRITER], review: [new Error("provider timeout")] });
    const out = await generateResume({ ...base, mode: "maximum", llm });
    expect(out.report.review.performed).toBe(false);
    expect(out.report.review.reason).toMatch(/review failed/);
    const text = out.resume.experience.flatMap((e) => e.achievements).join(" ");
    expect(text).not.toContain("37%");
    expect(text).not.toContain("[add metric]");
  });
});
