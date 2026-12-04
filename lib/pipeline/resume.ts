/**
 * The internal resume document: every bullet keeps its id, its supporting
 * experience records, the requirements it is meant to demonstrate and its
 * evidence status. `toLegacyResume` flattens it into the shape the UI, PDF
 * templates, cover letter and interview-answer routes already use.
 */
import type { CandidateFacts } from "./candidate";
import type { ExperienceRecord } from "./schemas";

export type EvidenceStatus = "confirmed" | "inferred" | "hypothetical";

export interface ResumeBullet {
  id: string; // E1-B1
  text: string;
  recordIds: string[];
  responsibilityIds: string[];
  metricIds: string[];
  evidence: EvidenceStatus;
  origin: "writer" | "review-patch";
}

export interface ResumeRole {
  employerId: string;
  title: string;
  company: string;
  startDate: string;
  endDate: string;
  location: string;
  bullets: ResumeBullet[];
}

export interface ResumeDocument {
  name: string;
  email: string;
  phone: string;
  location: string;
  linkedin: string;
  summary: { text: string; recordIds: string[]; origin: "writer" | "review-patch" | "fallback" };
  roles: ResumeRole[];
  skills: Array<{ category: string; items: string[] }>;
  education: Array<{ degree: string; school: string; graduationDate: string }>;
  certifications: string[];
}

export interface LegacyResume {
  name: string;
  email: string;
  phone: string;
  location: string;
  linkedin: string;
  summary: string;
  experience: Array<{
    title: string;
    company: string;
    startDate: string;
    endDate: string;
    location: string;
    achievements: string[];
  }>;
  hardSkills: Record<string, string[]>;
  softSkills: string[];
  education: Array<{ degree: string; school: string; graduationDate: string }>;
  certifications: string[];
  projects: never[];
}

const EVIDENCE_RANK: Record<EvidenceStatus, number> = { confirmed: 2, inferred: 1, hypothetical: 0 };

/** A bullet is only as strong as its weakest supporting record. */
export function evidenceFor(recordIds: string[], records: Map<string, ExperienceRecord>): EvidenceStatus {
  const statuses = recordIds.map((id) => records.get(id)?.evidenceStatus).filter(Boolean) as EvidenceStatus[];
  if (!statuses.length) return "hypothetical";
  return statuses.reduce((weakest, s) => (EVIDENCE_RANK[s] < EVIDENCE_RANK[weakest] ? s : weakest));
}

/** Skeleton with ground-truth employment and contact data from the profile. */
export function emptyDocument(candidate: CandidateFacts): ResumeDocument {
  return {
    name: candidate.name,
    email: candidate.email,
    phone: candidate.phone,
    location: candidate.location,
    linkedin: candidate.linkedin,
    summary: { text: "", recordIds: [], origin: "writer" },
    roles: candidate.employers.map((e) => ({
      employerId: e.id,
      title: e.title,
      company: e.company,
      startDate: e.startDate,
      endDate: e.endDate,
      location: e.location,
      bullets: [],
    })),
    skills: [],
    education: candidate.education,
    certifications: candidate.certifications,
  };
}

export function allBullets(doc: ResumeDocument): ResumeBullet[] {
  return doc.roles.flatMap((r) => r.bullets);
}

export function toLegacyResume(doc: ResumeDocument): LegacyResume {
  return {
    name: doc.name,
    email: doc.email,
    phone: doc.phone,
    location: doc.location,
    linkedin: doc.linkedin,
    summary: doc.summary.text,
    experience: doc.roles.map((r) => ({
      title: r.title,
      company: r.company,
      startDate: r.startDate,
      endDate: r.endDate,
      location: r.location,
      achievements: r.bullets.map((b) => b.text),
    })),
    hardSkills: Object.fromEntries(doc.skills.map((s) => [s.category, s.items])),
    softSkills: [],
    education: doc.education,
    certifications: doc.certifications,
    projects: [],
  };
}

export function cloneDocument(doc: ResumeDocument): ResumeDocument {
  return JSON.parse(JSON.stringify(doc));
}
