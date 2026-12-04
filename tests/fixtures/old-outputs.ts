/**
 * Excerpts of resumes produced by the previous generator for the reviewed
 * Motion, Cato Networks, Minutehouse and BCD applications. Text is verbatim
 * from the exported PDFs (contact details removed). Each one is a known
 * failure the new pipeline must detect and must never produce.
 */
import type { ResumeDocument } from "@/lib/pipeline/resume";

function doc(partial: {
  summary: string;
  titles?: [string, string, string];
  bullets: [string[], string[], string[]];
  skills?: Array<{ category: string; items: string[] }>;
}): ResumeDocument {
  const titles = partial.titles || ["Senior Software Engineer", "Software Engineer", "Junior Developer"];
  const employers = [
    { id: "E1", company: "Luma Health", startDate: "03/2022", endDate: "Present", location: "Remote / US" },
    { id: "E2", company: "Kintsugi", startDate: "10/2019", endDate: "02/2022", location: "California, US" },
    { id: "E3", company: "Happier Living", startDate: "05/2018", endDate: "09/2019", location: "California, US" },
  ];
  return {
    name: "Test Candidate",
    email: "candidate@example.com",
    phone: "+1 555 010 0000",
    location: "California, US",
    linkedin: "",
    summary: { text: partial.summary, recordIds: [], origin: "writer" },
    roles: employers.map((e, i) => ({
      employerId: e.id,
      title: titles[i],
      company: e.company,
      startDate: e.startDate,
      endDate: e.endDate,
      location: e.location,
      bullets: partial.bullets[i].map((text, j) => ({
        id: `${e.id}-B${j + 1}`,
        text,
        recordIds: [],
        responsibilityIds: [],
        metricIds: [],
        evidence: "hypothetical" as const,
        origin: "writer" as const,
      })),
    })),
    skills: partial.skills || [],
    education: [{ degree: "Bachelor's Degree of Computer Science", school: "Arizona State University", graduationDate: "May 2018" }],
    certifications: [],
  };
}

export const OLD_MOTION = doc({
  // The old sentence splitter cut "Node.js" and dropped the fragment.
  summary:
    "Senior Software Engineer with 8+ years of experience building web applications for patient engagement, behavioral health, and sales tax compliance. js services, including waitlist scheduling and AI-assisted intake drafts that clinic staff review before use. Builds integrations that recover from failed EHR updates without sending patients duplicate reminders.",
  bullets: [
    [
      "Implemented idempotent endpoints in Node.js and Express to prevent duplicate reminders when messaging providers retried delivery callbacks.",
      "Reduced waitlist lookup latency by tuning PostgreSQL indexes and removing per-patient queries from the GraphQL resolver.",
    ],
    ["Fixed duplicate tax entries by reconciling refunds against original transaction IDs in PostgreSQL."],
    ["Fixed a JavaScript time zone conversion that showed teletherapy visit times incorrectly for patients traveling out of state."],
  ],
  skills: [
    { category: "Languages", items: ["TypeScript", "JavaScript", "Generics", "Type Safety"] },
    { category: "Backend", items: ["Node.js", "Express", "GraphQL", "Schema Design", "Resolvers"] },
  ],
});

export const OLD_CATO = doc({
  summary:
    "Senior Site Reliability Engineer with 7+ years of experience supporting healthcare, tax compliance, and behavioral health platforms. At Luma Health, led production operations for patient engagement Distributed Systems, improving availability, Observability, and deployment safety with Kubernetes, AWS, Terraform, Prometheus, and Grafana. Experience includes Incident Response, Root Cause Analysis, NIST and STIG control alignment, ATO readiness evidence, compliance automation, secure CI/CD, and Disaster Recovery exercises. Earlier work at Kintsugi and Happier Living built a foundation in Python, Go, Bash, APIs, testing, and reliable customer-facing workflows.",
  titles: ["Senior Site Reliability Engineer", "Software Engineer", "Junior Developer"],
  bullets: [
    [
      "Scaled production operations for patient scheduling and communications Distributed Systems, improving availability and latency through capacity planning, health checks, and service-level monitoring.",
      "Architected highly available AWS infrastructure for patient engagement services, applying Kubernetes and Linux hardening practices to support IL4-aligned regulated-environment readiness.",
      "Led Incident Response and Root Cause Analysis for patient messaging disruptions, coordinating postmortems and remediation that reduced repeat incidents by roughly 22%.",
      "Operationalized NIST control mapping and STIG configuration baselines across Kubernetes, Linux, and container runtimes, strengthening secure configuration management for healthcare workflows.",
      "Prepared ATO readiness evidence for patient operations services, coordinating audit preparation, vulnerability tracking, control assessments, and continuous monitoring with security stakeholders.",
      "Implemented secure CI/CD pipelines with Terraform and Infrastructure as Code, standardizing reviewed deployments and reducing release rollback frequency by 18%.",
    ],
    ["Added tests and configuration checks to tax reporting services, documenting NIST-related security considerations and improving the consistency of code reviews."],
    ["Updated teletherapy APIs and data models, applying basic System Design practices to keep patient, clinician, and appointment records consistent."],
  ],
});

export const OLD_MINUTEHOUSE = doc({
  summary:
    "Senior Software Engineer with 8 years of experience developing web applications for patient engagement, sales tax compliance, and teletherapy. Builds React screens from written specs, develops Node.js API endpoints in TypeScript, and connects scheduling workflows to EHR systems through webhooks and Python reconciliation.",
  bullets: [
    [
      "Built React scheduling screens from short written specs using HTML and CSS, giving clinic staff a single view to review appointment openings and waitlist requests.",
      "Implemented Node.js API endpoints in TypeScript for digital intake, validating required fields before submitting forms and returning field-level errors patients could correct without restarting.",
      "Connected patient scheduling to EHR systems through API calls and webhooks, using Python to reconcile appointment updates and prevent duplicate events from triggering repeat reminders.",
      "Enforced role-based permission checks on patient communications, restricting message histories to clinic staff authorized to view them and testing access across clinic boundaries.",
      "Optimised SQL queries and delivered PostgreSQL schema migrations for waitlist records, indexing clinic and appointment status fields so staff could find eligible patients without scanning inactive entries.",
      "Resolved support tickets for missed reminders with the support team, tracing webhook delivery logs and verifying that corrected notifications reached patients after appointment changes.",
      "Added JavaScript regression tests for rescheduling and intake changes, using Git pull requests to document edge cases and make expected behavior clear to reviewers.",
      "Standardised Docker environments for scheduling and intake services, making database changes and integration tests reproducible before deployment and reducing discrepancies between local and shared environments.",
      "Prototyped reminder copy suggestions by calling a language model API from Python with synthetic appointment examples, keeping patient information out of requests during evaluation.",
    ],
    ["Built React screens with HTML and CSS that let merchants review sales tax obligations by jurisdiction and see which registrations still needed attention."],
    ["Built React components with HTML and CSS for teletherapy appointment selection, making available times and appointment types easier for patients to compare on mobile devices."],
  ],
});

export const OLD_BCD = doc({
  summary:
    "Senior AWS Cloud Engineer with 8 years of experience since May 2018. This draft targets platform engineering for healthcare operations, sales tax automation, and teletherapy products. Proposed experience includes AWS infrastructure, Infrastructure as Code, Terraform, CI/CD, Kubernetes, Observability, and cross-functional platform delivery. The profile did not provide achievement bullets or a skills history, so every marked experience claim and the skills below require candidate verification before use. Confirm the target title separately if it differs from the official title.",
  titles: ["Senior AWS Cloud Engineer", "Software Engineer", "Junior Developer"],
  bullets: [
    [
      "Led [verify] the platform engineering strategy and roadmap for patient engagement, using Stakeholder Management to align delivery, adoption, productivity, deployment efficiency, and operational maturity KPIs.",
      "Established [verify] Infrastructure as Code frameworks with Terraform, CDK, and CloudFormation, creating reusable, versioned modules and standardized environments for healthcare applications.",
      "Standardised [verify] CI/CD templates and golden paths across Jenkins, GitHub Actions, and GitLab, onboarding application teams to improve their developer experience.",
      "Designed [verify] Microservices, Event-Driven Architecture, and Serverless integration patterns with architects for EHR data flows; mentored engineers and promoted Cross-Functional Collaboration across platform teams.",
    ],
    ["Built [verify] Python services for sales tax calculations and jurisdiction data, maintaining application features used in compliance workflows."],
    ["Maintained [verify] APIs and data models for therapist matching, addressing defects found during code review and testing."],
  ],
});
