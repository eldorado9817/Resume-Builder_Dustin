import { describe, expect, it } from "vitest";
import { renderResumePdf, extractPdfPages } from "@/lib/pipeline/pdf";
import type { LegacyResume } from "@/lib/pipeline/resume";

const bullet = (i: number, employer: string) =>
  `Rebuilt the ${employer} event ingestion path ${i} in Node.js with idempotent consumers and a dead-letter queue, isolating malformed partner events so one bad feed no longer stalled delivery.`;

function resume(bulletsPerRole: [number, number, number]): LegacyResume {
  return {
    name: "Test Candidate",
    email: "candidate@example.com",
    phone: "+1 555 010 0000",
    location: "California, US",
    linkedin: "",
    summary:
      "Senior software engineer with 8+ years of experience building patient engagement and commerce platforms in TypeScript and Node.js. Owns features end to end, from idempotent reminder delivery to PostgreSQL query performance, and ships AI-assisted intake tools that clinic staff review before use.",
    experience: [
      ["Senior Software Engineer", "Luma Health", "03/2022", "Present", "Remote / US"],
      ["Software Engineer", "Kintsugi", "10/2019", "02/2022", "California, US"],
      ["Junior Developer", "Happier Living", "05/2018", "09/2019", "California, US"],
    ].map(([title, company, startDate, endDate, location], i) => ({
      title,
      company,
      startDate,
      endDate,
      location,
      achievements: Array.from({ length: bulletsPerRole[i] }, (_, j) => bullet(j + 1, company)),
    })),
    hardSkills: {
      Languages: ["TypeScript", "JavaScript", "SQL"],
      "Backend & Data": ["Node.js", "Express", "GraphQL", "PostgreSQL", "Redis"],
      "Cloud & Delivery": ["AWS", "Docker", "GitHub Actions"],
    },
    softSkills: [],
    education: [{ degree: "Bachelor's Degree of Computer Science", school: "Arizona State University", graduationDate: "May 2018" }],
    certifications: [],
    projects: [],
  };
}

describe.each(["standard", "modern"])("PDF rendering (%s template)", (template) => {
  it("renders a typical 7/6/4 resume whose extracted text matches the content", async () => {
    const r = resume([7, 6, 4]);
    const { pdfBase64, validation } = await renderResumePdf(r, template);
    expect(validation.ok).toBe(true);
    expect(validation.missingBullets).toEqual([]);
    expect(validation.missingSections).toEqual([]);
    expect(validation.draftingMarkers).toEqual([]);
    expect(validation.pageCount).toBeLessThanOrEqual(2);
    if (validation.pageCount === 2) expect(validation.lastPageFill).toBeGreaterThanOrEqual(0.2);

    const pages = await extractPdfPages(Buffer.from(pdfBase64, "base64"));
    const text = pages.join("\n");
    expect(text).toContain("Node.js");
    expect(text).not.toMatch(/Node\.\s+js/);
    for (const heading of ["Professional Summary", "Professional Experience", "Technical Skills", "Education"]) {
      expect(text.toUpperCase()).toContain(heading.toUpperCase());
    }
  });

  it("does not leave a nearly empty second page for a slightly-over-one-page resume", async () => {
    const { validation } = await renderResumePdf(resume([6, 4, 3]), template);
    const nearlyEmpty = validation.pageCount === 2 && validation.lastPageFill < 0.2;
    expect(nearlyEmpty).toBe(false);
    expect(validation.attempts.length).toBeGreaterThanOrEqual(1);
  });

  it("uses the page well for a short resume", async () => {
    const { validation } = await renderResumePdf(resume([3, 2, 2]), template);
    expect(validation.pageCount).toBe(1);
    expect(validation.ok).toBe(true);
  });
});
