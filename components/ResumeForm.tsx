"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import type { ResumeExperience, UpdatedResume } from "@/app/page";

interface ResumeFormProps {
  onSubmit: (
    jd: string,
    resumeContent: string,
    template?: string,
    profileData?: unknown,
    jobRole?: string,
    companyName?: string
  ) => void | Promise<void>;
  loading: boolean;
  timelineDays: number;
  onTimelineDaysChange: (days: number) => void;
}

interface DuplicateMatch {
  company: string;
  appliedAt: string;
  source?: string;
}

interface JobIntelligenceResponse {
  jobRole: string;
  companyName: string;
  requiresClearance: boolean;
  clearanceMatches: string[];
  companyAllowed: boolean;
  duplicateMatch: DuplicateMatch | null;
  timelineDays: number;
  canAutoGenerate: boolean;
  error?: string;
}

const PROFILE_CACHE_KEY = "resumeBuilderProfile";
const RESUME_CONTENT_CACHE_KEY = "resumeBuilderResumeContent";


function hasProfileContent(preferences: any): boolean {
  if (!preferences || typeof preferences !== "object") return false;
  const resume = preferences.default_resume || {};
  return Boolean(
    [resume.name, resume.email, resume.phone, resume.location, resume.linkedin]
      .some((value) => typeof value === "string" && value.trim()) ||
      (Array.isArray(resume.education) && resume.education.length) ||
      (Array.isArray(resume.certifications) && resume.certifications.length) ||
      (Array.isArray(resume.projects) && resume.projects.length) ||
      (resume.skills && Object.values(resume.skills).some((value: any) =>
        Array.isArray(value) ? value.length > 0 : Boolean(value)
      )) ||
      preferences.company_1 || preferences.company_2 || preferences.company_3
  );
}

const TIMELINE_OPTIONS = [
  { label: "10 days", days: 10 },
  { label: "2 weeks", days: 14 },
  { label: "3 weeks", days: 21 },
  { label: "1 month", days: 30 },
] as const;

function SettingsIcon() {
  return (
    <svg
      aria-hidden="true"
      className="h-5 w-5"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M10.4 2.8h3.2l.6 2.1a7.5 7.5 0 0 1 1.6.9l2.1-.6 1.6 2.8-1.5 1.5c.1.5.2 1.1.2 1.7s-.1 1.2-.2 1.7l1.5 1.5-1.6 2.8-2.1-.6a7.5 7.5 0 0 1-1.6.9l-.6 2.1h-3.2l-.6-2.1a7.5 7.5 0 0 1-1.6-.9l-2.1.6-1.6-2.8L6 12.9a7.7 7.7 0 0 1 0-3.4L4.5 8l1.6-2.8 2.1.6a7.5 7.5 0 0 1 1.6-.9l.6-2.1Z"
      />
      <circle cx="12" cy="11.2" r="2.7" />
    </svg>
  );
}

function AllowIcon() {
  return (
    <svg
      aria-hidden="true"
      className="h-5 w-5"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
    >
      <circle cx="12" cy="12" r="9" />
      <path strokeLinecap="round" strokeLinejoin="round" d="m8.5 12 2.2 2.2 4.9-5" />
    </svg>
  );
}

function BlockIcon() {
  return (
    <svg
      aria-hidden="true"
      className="h-5 w-5"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
    >
      <circle cx="12" cy="12" r="9" />
      <path strokeLinecap="round" d="m8.6 8.6 6.8 6.8" />
    </svg>
  );
}

function buildResumeContent(preferences: any): string {
  if (!preferences) return "";

  const defaultResume: UpdatedResume = preferences.default_resume || {};
  const companies: ResumeExperience[] = [
    preferences.company_1,
    preferences.company_2,
    preferences.company_3,
  ].filter(Boolean) as ResumeExperience[];

  let content = "";

  if (defaultResume.name) content += `Name: ${defaultResume.name}\n`;
  if (defaultResume.email) content += `Email: ${defaultResume.email}\n`;
  if (defaultResume.phone) content += `Phone: ${defaultResume.phone}\n`;
  if (defaultResume.location) content += `Location: ${defaultResume.location}\n`;
  if (defaultResume.linkedin) content += `LinkedIn: ${defaultResume.linkedin}\n`;
  // Summary and achievement bullets are generated from the job description and
  // each company description, so only the timeline and descriptions go in.
  if (companies.length) {
    content += "\nExperience:\n";
    companies.forEach((company) => {
      content += `\n${company.title} at ${company.company} (${company.startDate} - ${company.endDate})\n`;
      if (company.description) content += `Company description: ${company.description}\n`;
    });
  }

  if (defaultResume.education?.length) {
    content += "\nEducation:\n";
    defaultResume.education.forEach((education) => {
      content += `${education.degree} from ${education.school} (${education.graduationDate})`;
      if (education.gpa) content += ` - GPA: ${education.gpa}`;
      content += "\n";
    });
  }

  if (defaultResume.skills) {
    content += "\nSkills:\n";
    Object.entries(defaultResume.skills).forEach(([category, skills]) => {
      if (Array.isArray(skills)) content += `${category}: ${skills.join(", ")}\n`;
    });
  }

  if (defaultResume.certifications?.length) {
    content += "\nCertifications:\n";
    defaultResume.certifications.forEach((certification) => {
      content += `- ${certification}\n`;
    });
  }

  if (defaultResume.projects?.length) {
    content += "\nProjects:\n";
    defaultResume.projects.forEach((project) => {
      content += project.name;
      if (project.description) content += `: ${project.description}`;
      if (project.technologies?.length) {
        content += ` (${project.technologies.join(", ")})`;
      }
      content += "\n";
    });
  }

  return content.trim();
}

export default function ResumeForm({
  onSubmit,
  loading,
  timelineDays,
  onTimelineDaysChange,
}: ResumeFormProps) {
  const [jd, setJd] = useState("");
  // Keep the server render and the browser's first render identical.
  // Browser storage is restored only after hydration in the effect below.
  const [profileData, setProfileData] = useState<any>(null);
  const [resumeContent, setResumeContent] = useState("");
  const [loadingPrefs, setLoadingPrefs] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [jobInfo, setJobInfo] = useState<JobIntelligenceResponse | null>(null);
  const [checkingJob, setCheckingJob] = useState(false);
  const [jobCheckError, setJobCheckError] = useState("");

  // Hand-typed role and company. `null` means "use whatever was detected"; an
  // empty string is a deliberate clear, so these cannot be plain strings or the
  // field would snap back to the detected value the moment it was emptied.
  const [roleOverride, setRoleOverride] = useState<string | null>(null);
  const [companyOverride, setCompanyOverride] = useState<string | null>(null);

  const analysisRequestIdRef = useRef(0);

  useEffect(() => {
    let cancelled = false;

    const loadPreferences = async () => {
      let manualCache = "";

      // Restore browser cache after hydration. This avoids server/client markup
      // differences while still making repeat visits feel immediate.
      try {
        manualCache = window.localStorage.getItem(RESUME_CONTENT_CACHE_KEY) || "";
        const profileCache = window.localStorage.getItem(PROFILE_CACHE_KEY);
        const cachedProfile = profileCache ? JSON.parse(profileCache) : null;

        if (!cancelled && cachedProfile) {
          setProfileData(cachedProfile);
          setResumeContent(manualCache || buildResumeContent(cachedProfile));
          setLoadingPrefs(false);
        } else if (!cancelled && manualCache) {
          setResumeContent(manualCache);
          setLoadingPrefs(false);
        }
      } catch (error) {
        console.error("Error restoring cached profile:", error);
      }

      try {
        const response = await fetch("/api/preferences", { cache: "no-store" });

        if (!response.ok) {
          throw new Error(`Preferences request failed: ${response.status}`);
        }

        const { preferences } = await response.json();

        // Startup is read-only. The local JSON profile is changed exclusively
        // by the Save button on the Profile page.
        const builtContent = buildResumeContent(preferences);
        if (cancelled) return;

        if (hasProfileContent(preferences)) {
          setProfileData(preferences);
          window.localStorage.setItem(PROFILE_CACHE_KEY, JSON.stringify(preferences));
        }

        // Preserve resume text manually edited in the browser. Otherwise use
        // the latest content generated from the local JSON profile.
        if (!manualCache && builtContent) {
          setResumeContent(builtContent);
        }
      } catch (error) {
        console.error("Error loading local preferences:", error);
      } finally {
        if (!cancelled) setLoadingPrefs(false);
      }
    };

    void loadPreferences();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const trimmedJd = jd.trim();

    if (!trimmedJd) {
      // Invalidate any in-flight check, then clear its results outside the
      // effect body.
      analysisRequestIdRef.current += 1;
      const reset = window.setTimeout(() => {
        setJobInfo(null);
        setJobCheckError("");
        setCheckingJob(false);
      }, 0);
      return () => window.clearTimeout(reset);
    }

    const requestId = ++analysisRequestIdRef.current;
    const controller = new AbortController();

    const timer = window.setTimeout(async () => {
      setCheckingJob(true);
      setJobCheckError("");

      try {
        const response = await fetch("/api/job-intelligence", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            jd: trimmedJd,
            timelineDays,
            // Hand-typed values, so the duplicate check runs against the name
            // the user actually intends to apply under.
            jobRole: roleOverride ?? "",
            companyName: companyOverride ?? "",
          }),
        });

        const data = (await response.json()) as JobIntelligenceResponse;

        if (!response.ok) {
          throw new Error(data.error || "Unable to analyze job description.");
        }

        if (analysisRequestIdRef.current === requestId) setJobInfo(data);
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;

        if (analysisRequestIdRef.current === requestId) {
          setJobInfo(null);
          setJobCheckError(
            error instanceof Error
              ? error.message
              : "Unable to analyze job description."
          );
        }
      } finally {
        if (analysisRequestIdRef.current === requestId) setCheckingJob(false);
      }
    }, 700);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [jd, timelineDays, roleOverride, companyOverride]);

  // Generation runs only when the user clicks Generate. The clearance and
  // duplicate-application checks below are advisory: they warn, they do not
  // block, so an unparsed company name never traps an otherwise valid job.
  const effectiveRole = (roleOverride ?? jobInfo?.jobRole ?? "").trim();
  const effectiveCompany = (companyOverride ?? jobInfo?.companyName ?? "").trim();

  const submitResume = useCallback(() => {
    if (loading || !jd.trim() || !resumeContent.trim()) return;

    void onSubmit(
      jd.trim(),
      resumeContent.trim(),
      "standard",
      profileData,
      effectiveRole || undefined,
      effectiveCompany || undefined
    );
  }, [
    jd,
    loading,
    onSubmit,
    profileData,
    resumeContent,
    effectiveRole,
    effectiveCompany,
  ]);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    submitResume();
  };

  const companyState: "unknown" | "allowed" | "blocked" =
    !jobInfo?.companyName
      ? "unknown"
      : jobInfo.companyAllowed
        ? "allowed"
        : "blocked";

  const generationReady =
    Boolean(jd.trim()) && Boolean(resumeContent.trim()) && !loadingPrefs;

  const fieldClass =
    "w-full resize-none rounded-2xl border border-slate-200 bg-slate-50/70 px-4 py-3 text-sm leading-6 text-slate-800 shadow-inner outline-none transition placeholder:text-slate-400 focus:border-indigo-400 focus:bg-white focus:ring-4 focus:ring-indigo-100";

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setSettingsOpen((current) => !current)}
          className={`group inline-flex items-center gap-3 rounded-xl border px-4 py-2.5 text-sm font-semibold shadow-sm transition-all ${
            settingsOpen
              ? "border-indigo-200 bg-indigo-50 text-indigo-700 ring-4 ring-indigo-50"
              : "border-slate-200 bg-white text-slate-700 hover:-translate-y-0.5 hover:border-indigo-200 hover:text-indigo-700 hover:shadow-md"
          }`}
          aria-expanded={settingsOpen}
        >
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-slate-100 text-slate-600 transition group-hover:bg-indigo-100 group-hover:text-indigo-700">
            <SettingsIcon />
          </span>
          <span className="text-left">
            <span className="block leading-4">Application settings</span>
            <span className="mt-0.5 block text-[11px] font-medium text-slate-400">
              Duplicate window: {timelineDays} days
            </span>
          </span>
          <svg
            aria-hidden="true"
            className={`ml-1 h-4 w-4 transition-transform ${
              settingsOpen ? "rotate-180" : ""
            }`}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="m7 10 5 5 5-5" />
          </svg>
        </button>
      </div>

      {settingsOpen && (
        <div className="rounded-2xl border border-indigo-100 bg-gradient-to-br from-indigo-50/90 to-white p-4 shadow-sm">
          <div className="mb-3">
            <p className="text-sm font-semibold text-slate-800">
              Duplicate-company window
            </p>
            <p className="mt-1 text-xs leading-5 text-slate-500">
              Block automatic generation when this company was used recently.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {TIMELINE_OPTIONS.map((option) => (
              <button
                key={option.days}
                type="button"
                onClick={() => onTimelineDaysChange(option.days)}
                className={`rounded-xl px-3 py-2.5 text-sm font-semibold transition ${
                  timelineDays === option.days
                    ? "bg-slate-950 text-white shadow-md"
                    : "border border-slate-200 bg-white text-slate-600 hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700"
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div>
        <div className="mb-2 flex items-center justify-between">
          <label htmlFor="jd" className="text-sm font-semibold text-slate-700">
            Job description
          </label>
          <span className="text-xs font-medium text-slate-400">Paste full JD</span>
        </div>
        <textarea
          id="jd"
          value={jd}
          onChange={(event) => {
            setJd(event.target.value);
            // A different posting means the previous hand-typed role and
            // company no longer apply.
            setRoleOverride(null);
            setCompanyOverride(null);
          }}
          placeholder="Paste the complete job description here..."
          className={fieldClass}
          rows={8}
          required
        />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-400">
            Job role
          </p>
          <input
            type="text"
            value={roleOverride ?? jobInfo?.jobRole ?? ""}
            onChange={(event) => setRoleOverride(event.target.value)}
            placeholder={checkingJob ? "Extracting..." : "Not detected — type it in"}
            className="mt-2 w-full rounded-lg border border-transparent bg-transparent px-1 py-0.5 text-sm font-bold text-slate-900 outline-none transition placeholder:font-medium placeholder:text-slate-400 hover:border-slate-200 focus:border-indigo-400 focus:bg-white focus:ring-2 focus:ring-indigo-100"
          />
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-400">
            Company
          </p>
          <div className="mt-2 flex min-h-6 items-center gap-2">
            <input
              type="text"
              value={companyOverride ?? jobInfo?.companyName ?? ""}
              onChange={(event) => setCompanyOverride(event.target.value)}
              placeholder={
                checkingJob ? "Extracting..." : "Not detected — type it in"
              }
              className="w-full min-w-0 rounded-lg border border-transparent bg-transparent px-1 py-0.5 text-sm font-bold text-slate-900 outline-none transition placeholder:font-medium placeholder:text-slate-400 hover:border-slate-200 focus:border-indigo-400 focus:bg-white focus:ring-2 focus:ring-indigo-100"
            />
            {companyState === "allowed" && (
              <span
                className="ml-auto inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-700"
                title="Company allowed"
              >
                <AllowIcon />
              </span>
            )}
            {companyState === "blocked" && (
              <span
                className="ml-auto inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-1 text-xs font-semibold text-rose-700"
                title="Company recently used"
              >
                <BlockIcon />
              </span>
            )}
          </div>

          {jobInfo?.duplicateMatch && (
            <p className="mt-2 text-xs font-medium text-rose-600">
              Used on{" "}
              {new Date(jobInfo.duplicateMatch.appliedAt).toLocaleDateString()}
            </p>
          )}
        </div>
      </div>

      <div
        className={`flex items-center gap-3 rounded-2xl border px-4 py-3.5 ${
          jobInfo?.requiresClearance
            ? "border-rose-200 bg-rose-50 text-rose-700"
            : "border-emerald-200 bg-emerald-50 text-emerald-700"
        }`}
      >
        <span
          className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${
            jobInfo?.requiresClearance
              ? "bg-rose-100"
              : "bg-emerald-100"
          }`}
        >
          {jobInfo?.requiresClearance ? <BlockIcon /> : <AllowIcon />}
        </span>
        <span className="text-sm font-bold">
          {checkingJob
            ? "Checking clearance..."
            : jobInfo?.requiresClearance
              ? "Clearance detected"
              : "No clearance"}
        </span>
      </div>

      {jobCheckError && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-3 text-sm font-medium text-rose-700">
          {jobCheckError}
        </div>
      )}

      <div>
        <div className="mb-2 flex items-center justify-between">
          <label
            htmlFor="resumeContent"
            className="text-sm font-semibold text-slate-700"
          >
            Resume content
          </label>
          {loadingPrefs && (
            <span className="text-xs font-medium text-slate-400">
              Loading profile...
            </span>
          )}
        </div>

        <textarea
          id="resumeContent"
          value={resumeContent}
          onChange={(event) => {
            const value = event.target.value;
            setResumeContent(value);
            window.localStorage.setItem(RESUME_CONTENT_CACHE_KEY, value);
          }}
          placeholder="Your saved resume content appears here automatically."
          className={fieldClass}
          rows={7}
          required
        />
      </div>

      <div className="flex items-center gap-3 rounded-2xl border border-indigo-100 bg-indigo-50/70 px-4 py-3 text-sm text-indigo-800">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-white shadow-sm">
          <svg
            aria-hidden="true"
            className="h-4 w-4"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4l3 2" />
            <circle cx="12" cy="12" r="9" />
          </svg>
        </span>
        <p className="leading-5">
          Click Generate when you are ready. The checks above are advisory —
          they flag repeat applications and clearance requirements but never
          block generation.
        </p>
      </div>

      <button
        type="submit"
        disabled={loading || !generationReady}
        className="w-full rounded-2xl bg-slate-950 px-5 py-3.5 text-sm font-bold text-white shadow-lg shadow-slate-200 transition hover:-translate-y-0.5 hover:bg-indigo-700 hover:shadow-indigo-200 disabled:cursor-not-allowed disabled:translate-y-0 disabled:bg-slate-300 disabled:shadow-none"
      >
        {loading
          ? "Generating..."
          : generationReady
            ? "Generate resume"
            : !jd.trim()
              ? "Paste a job description"
              : "Add resume content"}
      </button>
    </form>
  );
}
