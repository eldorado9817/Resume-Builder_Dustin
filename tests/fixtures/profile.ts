import fs from "fs";
import path from "path";
import type { ProfileData } from "@/lib/pipeline/candidate";

/**
 * Same employment shape as the real profile (three employers, official titles,
 * dates and product descriptions, no highlights), with synthetic contact data
 * so no personal details live in the test suite.
 */
export const PROFILE: ProfileData = {
  default_resume: {
    name: "Test Candidate",
    email: "candidate@example.com",
    phone: "+1 555 010 0000",
    location: "California, US",
    linkedin: "",
    education: [{ degree: "Bachelor's Degree of Computer Science", school: "Arizona State University", graduationDate: "May 2018" }],
    skills: {},
    certifications: [],
    projects: [],
  },
  company_1: {
    title: "Senior Software Engineer",
    company: "Luma Health",
    startDate: "03/2022",
    endDate: "Present",
    location: "Remote / US",
    description:
      "Luma Health's main product is a patient engagement and healthcare operations platform. It helps healthcare organizations manage appointment scheduling, reminders, patient communications, digital intake, waitlists, and follow-up care while integrating with existing EHR systems",
  },
  company_2: {
    title: "Software Engineer",
    company: "Kintsugi",
    startDate: "10/2019",
    endDate: "02/2022",
    location: "California, US",
    description:
      "Kintsugi's main product is an AI-powered sales tax automation and compliance platform. It helps e-commerce businesses, SaaS companies, and other organizations automate sales tax calculations, monitor tax obligations across different jurisdictions, manage tax registrations, file tax returns, and remit payments, integrating with Shopify, Stripe, QuickBooks and NetSuite.",
  },
  company_3: {
    title: "Junior Developer",
    company: "Happier Living",
    startDate: "05/2018",
    endDate: "09/2019",
    location: "California, US",
    description:
      "Happier Living's main product is a behavioral health and teletherapy service. It connects patients with therapists, psychologists, psychiatrists, and other clinicians for personalized treatment through virtual and in-person care.",
  },
};

/** Same profile plus confirmed facts for the most recent role. */
export const PROFILE_WITH_EVIDENCE: ProfileData = {
  ...PROFILE,
  company_1: {
    ...PROFILE.company_1!,
    highlights: [
      "Rebuilt the reminder dispatch worker on SQS with idempotent consumers; p95 send delay dropped from 40s to 6s",
      "Owned the EHR webhook integration used by 120 clinics",
    ],
    technologies: "TypeScript, Node.js, PostgreSQL, AWS, SQS",
  },
};

/** Fixed "now" so experience-year assertions are stable: 05/2018 → 12/2026 = 8 years 8 months. */
export const NOW = new Date(2026, 11, 4);

export function readJd(name: "motion" | "cato-sre" | "minutehouse" | "bcd"): string {
  return fs.readFileSync(path.join(__dirname, "jds", `${name}.jd`), "utf8");
}
