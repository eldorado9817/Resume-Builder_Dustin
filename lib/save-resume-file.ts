import fs from "fs/promises";
import path from "path";

export interface SaveResumeParams {
  pdfBase64: string;
  jobRole?: string;
  companyName?: string;
  /** Used for the PDF filename; falls back to "resume". */
  candidateName?: string;
  /** Written alongside the PDF as job_description.txt when present. */
  jobDescription?: string;
  /**
   * Generation report, written as generation_report.json. It holds selection
   * statistics and reasons, never the full temporary experience pool.
   */
  report?: unknown;
}

export interface SaveResumeResult {
  /** Repo-relative path of the written PDF, e.g. resume/Role_Company/Name.pdf */
  path: string;
  folder: string;
  fileName: string;
}

/**
 * Strips characters that are illegal in Windows and POSIX path segments.
 *
 * Order matters: whitespace is collapsed and trimmed first, so that leading or
 * trailing dots are actually at the edges when they are stripped. Windows also
 * refuses directory names that end in a dot.
 */
function sanitizeSegment(value: string): string {
  return value
    .replace(/[/\\:*?"<>|]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+|\.+$/g, "")
    .trim();
}

/**
 * Longest acceptable role or company name. Real job titles and company names
 * are comfortably under this; anything longer means the JD parser fell back to
 * a sentence, which would otherwise become the folder name.
 */
const MAX_SEGMENT_LENGTH = 60;

/**
 * Word cap for a role or company name. The JD parser falls back to the first
 * line of the posting when it cannot find a title, so without this a sentence
 * like "We need someone to build and scale backend services" (under the
 * character cap) becomes the folder name.
 */
const MAX_SEGMENT_WORDS = 8;

/** Rejects parser output that is clearly prose rather than a name. */
function usableSegment(value: string | undefined): string {
  const cleaned = sanitizeSegment(value || "");
  if (!cleaned) return "";
  if (cleaned.length > MAX_SEGMENT_LENGTH) return "";
  if (cleaned.split(" ").filter(Boolean).length > MAX_SEGMENT_WORDS) return "";
  return cleaned;
}

/**
 * Builds the `<role>_<company>` folder name.
 *
 * Both halves fall back rather than failing: generation no longer requires the
 * parser to find a company or role, so a blank half must not stop the file
 * being written. Losing a generated resume is worse than an imperfect folder
 * name, which the user can rename.
 */
/**
 * Base directory for generated applications. RESUME_OUTPUT_DIR lets test and
 * benchmark runs write elsewhere so they never overwrite real applications.
 */
export function resumeOutputDir(): string {
  const configured = (process.env.RESUME_OUTPUT_DIR || "").trim();
  return configured || "resume";
}

export function resumeFolderName(jobRole?: string, companyName?: string): string {
  const role = usableSegment(jobRole) || "Resume";
  const company = usableSegment(companyName) || "Unknown Company";
  return `${role}_${company}`;
}

/**
 * Filename stem for a candidate's documents, e.g. "Leonard_Beadle".
 *
 * Underscores, matching the files already in resume/. Shared so the resume and
 * the cover letter for one application are named consistently.
 */
export function candidateFileSlug(candidateName?: string): string {
  return (
    (candidateName || "").replace(/[^a-z0-9]/gi, "_").replace(/^_+|_+$/g, "") ||
    "resume"
  );
}

/**
 * Writes a generated resume PDF to `resume/<role>_<company>/` in the project
 * root, together with the job description it was tailored to.
 *
 * This runs on the server as part of generation. It is not triggered from the
 * browser: the file belongs next to the job description that produced it, and
 * that should not depend on the user clicking anything.
 */
export async function saveResumePdf(
  params: SaveResumeParams
): Promise<SaveResumeResult> {
  const { pdfBase64, jobRole, companyName, candidateName, jobDescription, report } = params;

  if (!pdfBase64 || typeof pdfBase64 !== "string" || !pdfBase64.trim()) {
    throw new Error("PDF data is required");
  }

  const folder = resumeFolderName(jobRole, companyName);
  const fileName = `${candidateFileSlug(candidateName)}.pdf`;

  const base = resumeOutputDir();
  const resumeDir = path.resolve(process.cwd(), base, folder);
  await fs.mkdir(resumeDir, { recursive: true });

  let base64Data = pdfBase64.trim();
  if (base64Data.includes(",")) {
    base64Data = base64Data.split(",")[1] ?? base64Data;
  }

  await fs.writeFile(path.join(resumeDir, fileName), Buffer.from(base64Data, "base64"));

  const jdText = typeof jobDescription === "string" ? jobDescription.trim() : "";
  if (jdText) {
    await fs.writeFile(
      path.join(resumeDir, "job_description.txt"),
      jdText,
      "utf8"
    );
  }

  if (report) {
    await fs.writeFile(
      path.join(resumeDir, "generation_report.json"),
      JSON.stringify(report, null, 2),
      "utf8"
    );
  }

  return { path: `${base.split("\\").join("/")}/${folder}/${fileName}`, folder, fileName };
}
