import { describe, expect, it } from "vitest";
import { ensureTerminalPeriod, extractNumbers, findDraftingMarker, normalizeProse, splitSentences, toUsSpelling } from "@/lib/pipeline/text";
import { buildCandidateFacts, totalExperienceMonths } from "@/lib/pipeline/candidate";
import { yearsPhrase } from "@/lib/pipeline/select";
import { prepareJd } from "@/lib/pipeline/jd-prep";
import { NOW, PROFILE, PROFILE_WITH_EVIDENCE, readJd } from "./fixtures/profile";

describe("safe sentence handling", () => {
  it("never splits Node.js, Next.js, ASP.NET, .NET, decimals or abbreviations", () => {
    const text =
      "Built Node.js and Next.js services on ASP.NET and .NET 8 with 99.9% uptime, e.g. for intake. Moved reminders to SQS in the U.S. region. Cut p95 from 1.2s.";
    expect(splitSentences(text)).toEqual([
      "Built Node.js and Next.js services on ASP.NET and .NET 8 with 99.9% uptime, e.g. for intake.",
      "Moved reminders to SQS in the U.S. region.",
      "Cut p95 from 1.2s.",
    ]);
  });

  it("regression (Motion): the summary sentence containing Node.js survives intact", () => {
    const summary =
      "Senior software engineer with 8+ years of experience. Builds TypeScript and Node.js services, including waitlist scheduling. Ships integrations that recover from failed EHR updates.";
    const sentences = splitSentences(summary);
    expect(sentences).toHaveLength(3);
    expect(sentences[1]).toBe("Builds TypeScript and Node.js services, including waitlist scheduling.");
    expect(sentences.some((s) => s.startsWith("js "))).toBe(false);
  });

  it("adds a period after a trailing technology name without corrupting it", () => {
    expect(ensureTerminalPeriod("Rebuilt the intake API in Node.js")).toBe("Rebuilt the intake API in Node.js.");
    expect(ensureTerminalPeriod("Done.")).toBe("Done.");
  });

  it("repairs split technology names and converts British spelling", () => {
    expect(normalizeProse("Optimised Node. js workers and ASP. NET handlers")).toBe("Optimized Node.js workers and ASP.NET handlers");
    expect(toUsSpelling("Standardised behaviour")).toBe("Standardized behavior");
  });

  it("extracts metric claims but not years, versions or 24/7", () => {
    const raw = extractNumbers("Cut latency 23% across 1,200 clinics since 2019 on Python 3.11 with 24/7 on-call and OAuth 2.0").map((n) => n.raw);
    expect(raw).toEqual(["23%", "1,200"]);
  });

  it("detects drafting notes and instructions, including the BCD phrasings", () => {
    expect(findDraftingMarker("Led [verify] the platform strategy")).toBe("[verify]");
    expect(findDraftingMarker("Cut costs by [add metric]")).toBeTruthy();
    expect(findDraftingMarker("TODO: add numbers")).toBeTruthy();
    expect(findDraftingMarker("This draft targets platform engineering")).toBeTruthy();
    expect(findDraftingMarker("every claim requires candidate verification before use")).toBeTruthy();
    expect(findDraftingMarker("Confirm the target title separately")).toBeTruthy();
    expect(findDraftingMarker("Built identity verification for patient sign-in.")).toBeNull();
  });
});

describe("candidate facts", () => {
  it("counts overlapping employment once", () => {
    const months = totalExperienceMonths([
      { start: { year: 2018, month: 1 }, end: { year: 2019, month: 12 } }, // 24
      { start: { year: 2019, month: 6 }, end: { year: 2020, month: 6 } }, // overlaps 7, adds 6
      { start: { year: 2022, month: 1 }, end: { year: 2022, month: 12 } }, // 12
    ]);
    expect(months).toBe(42);
  });

  it("computes years from the profile, never from the model", () => {
    const facts = buildCandidateFacts(PROFILE, NOW);
    expect(facts.employers.map((e) => e.id)).toEqual(["E1", "E2", "E3"]);
    expect(facts.employers[0].company).toBe("Luma Health");
    expect(facts.yearsOfExperience).toBe(8);
    expect(yearsPhrase(facts)).toBe("8+ years");
    expect(facts.level).toBe("senior");
    expect(facts.employers[2].level).toBe("entry");
  });

  it("only treats figures in candidate highlights as confirmed metrics", () => {
    expect(buildCandidateFacts(PROFILE, NOW).confirmedMetrics).toHaveLength(0);
    const withEvidence = buildCandidateFacts(PROFILE_WITH_EVIDENCE, NOW);
    expect(withEvidence.confirmedMetrics.map((m) => m.raw)).toEqual(["40s", "6s", "120"]);
    expect(withEvidence.employers[0].technologies).toContain("SQS");
  });
});

describe("JD preparation", () => {
  it("strips job-board metadata from the Minutehouse posting but keeps every duty", () => {
    const prepared = prepareJd(readJd("minutehouse"));
    expect(prepared.text).not.toMatch(/STRONG MATCH|Insider Connection|email credits|Find Any Email|95%/);
    expect(prepared.text).toContain("Build front-end screens from short written specs");
    expect(prepared.text).toContain("Add permission checks, so people only see the data they are cleared for");
    expect(prepared.removedLines.length).toBeGreaterThan(5);
    expect(prepared.seniorityHint).toBe("entry");
  });

  it("detects the specialized gates in the Cato SRE posting", () => {
    const prepared = prepareJd(readJd("cato-sre"));
    const kinds = prepared.gates.map((g) => g.kind);
    expect(kinds).toContain("govcloud");
    expect(kinds).toContain("fedramp");
  });

  it("finds the years requirement in the Motion posting", () => {
    expect(prepareJd(readJd("motion")).yearsRequired).toBe(7);
  });
});
