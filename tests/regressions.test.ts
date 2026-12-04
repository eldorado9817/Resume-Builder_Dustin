import { describe, expect, it } from "vitest";
import { buildCandidateFacts } from "@/lib/pipeline/candidate";
import { evidenceCorpus } from "@/lib/pipeline/select";
import { prepareJd } from "@/lib/pipeline/jd-prep";
import { validateBullet, validateDocument, ValidationContext, ValidationIssue } from "@/lib/pipeline/validate";
import { keywordAlignment } from "@/lib/pipeline/scoring";
import { NOW, PROFILE, readJd } from "./fixtures/profile";
import { OLD_BCD, OLD_CATO, OLD_MINUTEHOUSE, OLD_MOTION } from "./fixtures/old-outputs";
import type { ResumeDocument } from "@/lib/pipeline/resume";

function ctxFor(jd: "motion" | "cato-sre" | "minutehouse" | "bcd", company: string, title: string): ValidationContext {
  const candidate = buildCandidateFacts(PROFILE, NOW);
  const prepared = prepareJd(readJd(jd));
  return {
    candidate,
    records: new Map(),
    requirements: [],
    jdLines: [...prepared.duties.responsibilities, ...prepared.duties.requirements],
    targetCompany: company,
    targetTitle: title,
    corpus: evidenceCorpus(candidate),
  };
}

const codes = (issues: ValidationIssue[]) => new Set(issues.map((i) => i.code));
const withCode = (issues: ValidationIssue[], code: string) => issues.filter((i) => i.code === code);

describe("regression: Motion (broken Node.js summary)", () => {
  const ctx = ctxFor("motion", "Motion", "Senior Software Engineer");
  const issues = validateDocument(OLD_MOTION, ctx);

  it("flags the sentence fragment left by the old splitter as a critical broken sentence", () => {
    expect(withCode(issues, "broken-sentence").some((i) => i.target === "summary" && i.severity === "critical")).toBe(true);
  });
  it("keeps well-formed Node.js bullets clean of sentence errors", () => {
    const bulletIssues = issues.filter((i) => i.id === "E1-B1");
    expect(bulletIssues.some((i) => i.code === "broken-sentence")).toBe(false);
  });
});

describe("regression: Cato Networks SRE (unsupported qualifications, invented metrics, title change)", () => {
  const ctx = ctxFor("cato-sre", "Cato Networks", "Senior Site Reliability Engineer");
  const issues = validateDocument(OLD_CATO, ctx);

  it("detects the changed employment title as critical", () => {
    const changed = withCode(issues, "employment-changed");
    expect(changed).toHaveLength(1);
    expect(changed[0].severity).toBe("critical");
    expect(changed[0].message).toContain("Senior Software Engineer");
  });
  it("rejects NIST, STIG, IL4 and ATO claims that the profile does not support", () => {
    const flagged = withCode(issues, "unsupported-qualification").map((i) => i.message).join(" ");
    for (const label of ["NIST", "STIG", "Impact Level", "ATO"]) expect(flagged).toContain(label);
    expect(withCode(issues, "unsupported-qualification").every((i) => i.severity === "critical")).toBe(true);
  });
  it("rejects the invented 22% and 18% figures", () => {
    const metrics = withCode(issues, "unsupported-metric").map((i) => i.message);
    expect(metrics.some((m) => m.includes("22%"))).toBe(true);
    expect(metrics.some((m) => m.includes("18%"))).toBe(true);
  });
  it("flags capitalized keyword insertion such as 'communications Distributed Systems'", () => {
    expect(withCode(issues, "keyword-insertion").some((i) => i.message.includes("Distributed Systems"))).toBe(true);
  });
  it("flags the wrong years of experience (7+ when the profile supports 8)", () => {
    expect(withCode(issues, "wrong-years")[0]?.severity).toBe("critical");
  });
  it("flags the summary adopting the target title the candidate never held", () => {
    expect(codes(issues).has("adopted-target-title")).toBe(true);
  });
});

describe("regression: Minutehouse (JD copying, spelling, bullet budget)", () => {
  const ctx = ctxFor("minutehouse", "Minutehouse", "Full-Stack Developer");
  const issues = validateDocument(OLD_MINUTEHOUSE, ctx);

  it("detects a JD responsibility restated in the past tense", () => {
    const copies = withCode(issues, "jd-copy");
    expect(copies.some((i) => i.id === "E1-B1")).toBe(true);
  });
  it("the old output exceeded the 7-bullet budget for the latest role", () => {
    expect(OLD_MINUTEHOUSE.roles[0].bullets.length).toBeGreaterThan(7);
  });
  it("keeps the candidate's genuine senior identity and correct years for an entry-level posting", () => {
    // The candidate is genuinely senior; the summary must keep that identity.
    expect(codes(issues).has("adopted-target-title")).toBe(false);
    expect(codes(issues).has("wrong-years")).toBe(false);
  });
});

describe("regression: BCD (drafting notes in the PDF, title change, JD copy)", () => {
  const ctx = ctxFor("bcd", "BCD", "Senior AWS Cloud Engineer");
  const issues = validateDocument(OLD_BCD, ctx);

  it("treats every [verify] marker as a critical drafting note", () => {
    const notes = withCode(issues, "drafting-note").filter((i) => i.target === "bullet");
    expect(notes.length).toBe(6);
    expect(notes.every((i) => i.severity === "critical")).toBe(true);
  });
  it("treats drafting instructions in the summary as critical", () => {
    expect(issues.some((i) => i.target === "summary" && i.code === "drafting-note" && i.severity === "critical")).toBe(true);
  });
  it("detects the target title written over the official title", () => {
    expect(withCode(issues, "employment-changed")[0]?.message).toContain("Senior AWS Cloud Engineer");
  });
  it("detects capitalized keyword stuffing", () => {
    const stuffed = withCode(issues, "keyword-insertion").map((i) => i.message).join(" ");
    expect(stuffed).toMatch(/Stakeholder Management|Cross-Functional Collaboration|Event-Driven Architecture/);
  });
});

describe("adversarial bullets", () => {
  const ctx = ctxFor("motion", "Motion", "Senior Software Engineer");
  const bullet = (text: string) => ({ id: "T-1", text, recordIds: [], responsibilityIds: [], metricIds: [], evidence: "hypothetical" as const, origin: "writer" as const });

  it("rejects LLM work in a role that ended before LLM tooling existed", () => {
    const issues = validateBullet(bullet("Built an LLM-based product classifier with RAG over tax rules for merchant catalogs."), "E2", ctx);
    expect(withCode(issues, "anachronism")[0]?.severity).toBe("critical");
  });
  it("allows the same work in the current role", () => {
    const issues = validateBullet(bullet("Built an LLM-based intake summarizer with retrieval over clinic policies, reviewed by staff before use."), "E1", ctx);
    expect(codes(issues).has("anachronism")).toBe(false);
  });
  it("flags leadership claims under a junior title", () => {
    const issues = validateBullet(bullet("Led the scheduling platform roadmap and mentored three engineers on the booking service."), "E3", ctx);
    expect(codes(issues).has("seniority-inflation")).toBe(true);
  });
  it("flags broken technology names and dangling endings", () => {
    expect(codes(validateBullet(bullet("Rebuilt the intake service in Node. js with schema validation for every form."), "E1", ctx)).has("broken-sentence")).toBe(true);
    expect(codes(validateBullet(bullet("Rebuilt the intake service with schema validation for every form and."), "E1", ctx)).has("broken-sentence")).toBe(true);
  });
  it("flags weak openers, placeholders and target-company mentions", () => {
    expect(codes(validateBullet(bullet("Helped the team build reminder APIs for clinics across several regions."), "E1", ctx)).has("weak-opener")).toBe(true);
    expect(codes(validateBullet(bullet("Reduced p95 latency by XX% on the reminder service after moving to queues."), "E1", ctx)).has("drafting-note")).toBe(true);
    expect(codes(validateBullet(bullet("Built creative analytics similar to Motion for patient reminder campaigns at scale."), "E1", ctx)).has("target-company")).toBe(true);
  });
  it("flags repetitive bullets across the resume", () => {
    const repeated: ResumeDocument = JSON.parse(JSON.stringify(OLD_MOTION));
    repeated.roles[1].bullets.push({ ...repeated.roles[0].bullets[0], id: "E2-B9" });
    expect(withCode(validateDocument(repeated, ctx), "duplicate").length).toBeGreaterThan(0);
  });
});

describe("misleadingly high keyword scores", () => {
  it("a keyword-stuffed skills list scores high on keywords but its bullets demonstrate little", () => {
    const prepared = prepareJd(readJd("bcd"));
    const stuffed: ResumeDocument = JSON.parse(JSON.stringify(OLD_BCD));
    stuffed.skills = [{ category: "Everything", items: prepared.analysis.keywords.map((k) => k.term) }];
    stuffed.roles.forEach((r) => (r.bullets = r.bullets.map((b) => ({ ...b, text: "Worked on cloud things for the team." }))));
    const ka = keywordAlignment(stuffed, prepared.analysis.keywords);
    expect(ka.requiredDemonstrated).toBe(0);
    expect(ka.requiredListedOnly).toBe(ka.requiredTotal);
    // Listing alone earns at most half credit.
    expect(ka.score).toBeLessThanOrEqual(50);
  });
});

describe("coverage matrix", () => {
  const req = (over: any) => ({ id: "R1", text: "", type: "qualification", importance: "high", priority: "required", category: "experience", signals: [], alternativeGroup: null, gate: true, ...over });
  const doc: ResumeDocument = JSON.parse(JSON.stringify(OLD_MOTION));
  it("compares years requirements numerically", async () => {
    const { buildCoverageMatrix } = await import("@/lib/pipeline/scoring");
    const rows = buildCoverageMatrix(doc, [
      req({ id: "Y1", text: "Have at least seven years of experience building software with customer traction" }),
      req({ id: "Y2", text: "10+ years of experience building software" }),
      req({ id: "Y3", text: "7+ years in SRE or cloud operations" }),
    ] as any, "", new Set(), null, 8.6);
    expect(rows.map((r) => r.status)).toEqual(["full", "unsupported", "partial"]);
  });
  it("lets the reviewer upgrade a mapped bullet to full only with shared vocabulary", async () => {
    const { buildCoverageMatrix } = await import("@/lib/pipeline/scoring");
    const d: ResumeDocument = JSON.parse(JSON.stringify(OLD_MOTION));
    d.roles[0].bullets[1].responsibilityIds = ["R2"];
    const requirement = req({ id: "R2", type: "responsibility", gate: false, category: "performance", text: "Keep systems fast: query performance and indexes", signals: ["query plans and composite index design review"] });
    const review: any = { coverage: [{ requirementId: "R2", status: "full", bulletIds: ["E1-B2"], rationale: "tuned indexes" }] };
    const rows = buildCoverageMatrix(d, [requirement] as any, "", new Set(), review, 8.6);
    expect(rows[0].status).toBe("full");
    expect(rows[0].deterministicStatus).toBe("partial");
  });
});
