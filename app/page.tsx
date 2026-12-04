"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import ResumeForm from "@/components/ResumeForm";
import ResultDisplay from "@/components/ResultDisplay";

export interface ResumeExperience {
  title: string;
  company: string;
  startDate: string;
  endDate: string;
  /** Shown after the company name in the PDF, e.g. "Remote / US". */
  location?: string;
  description?: string;
  achievements?: string[];
  /** Confirmed accomplishments or facts, one per line. The only source of metrics. */
  highlights?: string;
  /** Technologies the candidate confirms using in this role, comma separated. */
  technologies?: string;
}

export interface ResumeEducation {
  degree: string;
  school: string;
  location?: string;
  graduationDate: string;
  gpa?: string;
}

export interface ResumeProject {
  name: string;
  description?: string;
  technologies?: string[];
}

export interface UpdatedResume {
  name?: string;
  email?: string;
  phone?: string;
  location?: string;
  linkedin?: string;
  summary?: string;
  experience?: ResumeExperience[];
  skills?: Record<string, string[]>;
  education?: ResumeEducation[];
  certifications?: string[];
  projects?: ResumeProject[];
}

export type AnalysisResult = UpdatedResume;

export type { GenerationReport } from "@/lib/pipeline/generate";
import type { GenerationReport } from "@/lib/pipeline/generate";

export type ApiProviderName = "anthropic" | "openai" | "openrouter";
export type GenerationModeName = "maximum" | "standard";

interface AnalysisResponse {
  resume: UpdatedResume;
  report?: GenerationReport;
  pdfBase64?: string;
  pdfError?: string;
  /** Repo-relative path the backend wrote the PDF to. */
  savedPath?: string;
  saveError?: string;
}

interface ResumeTabState {
  id: string;
  label: string;
  result: AnalysisResult | null;
  report?: GenerationReport;
  pdfBase64?: string;
  pdfError?: string;
  savedPath?: string;
  saveError?: string;
  loading: boolean;
  error: string | null;
  currentJobRole: string;
  currentCompanyName: string;
  currentApiProvider: ApiProviderName;
  questionsText: string;
  lastJd: string;
}

function createTab(
  index: number,
  provider: ApiProviderName = "openai"
): ResumeTabState {
  return {
    id: `tab-${index}`,
    label: `Resume ${index}`,
    result: null,
    report: undefined,
    pdfBase64: undefined,
    pdfError: undefined,
    savedPath: undefined,
    saveError: undefined,
    loading: false,
    error: null,
    currentJobRole: "",
    currentCompanyName: "",
    currentApiProvider: provider,
    questionsText: "",
    lastJd: "",
  };
}


async function recordCompanyApplication(
  companyName: string,
  jobRole: string
): Promise<void> {
  const cleanCompany = companyName.trim();

  if (!cleanCompany) return;

  const response = await fetch("/api/company-history", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      company: cleanCompany,
      jobRole: jobRole.trim(),
      appliedAt: new Date().toISOString(),
      source: "resume-generated",
    }),
  });

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || "Failed to save company history.");
  }
}

export default function Home() {
  const [lastSelectedApiProvider, setLastSelectedApiProvider] = useState<
    ApiProviderName
  >("openai");
  const [tabs, setTabs] = useState<ResumeTabState[]>([
    createTab(1, "openai"),
  ]);
  const [activeTabId, setActiveTabId] = useState<string>("tab-1");
  const [generationMode, setGenerationMode] = useState<GenerationModeName>("maximum");
  const [nextTabIndex, setNextTabIndex] = useState<number>(2);
  const [companyTimelineDays, setCompanyTimelineDays] = useState<number>(() => {
    if (typeof window === "undefined") return 14;

    const stored = Number(
      window.localStorage.getItem("resumeCompanyTimelineDays")
    );

    return [10, 14, 21, 30].includes(stored) ? stored : 14;
  });

  const handleCompanyTimelineChange = useCallback((days: number) => {
    if (![10, 14, 21, 30].includes(days)) return;

    setCompanyTimelineDays(days);
    window.localStorage.setItem(
      "resumeCompanyTimelineDays",
      String(days)
    );
  }, []);

  const patchTab = useCallback((tabId: string, patch: Partial<ResumeTabState>) => {
    setTabs((prev) =>
      prev.map((tab) => (tab.id === tabId ? { ...tab, ...patch } : tab))
    );
  }, []);

  const activeTab = tabs.find((tab) => tab.id === activeTabId) || tabs[0];
  const isOpenAiTab = activeTab?.currentApiProvider !== "openrouter";
  const providerLabel =
    activeTab?.currentApiProvider === "anthropic"
      ? "Anthropic"
      : activeTab?.currentApiProvider === "openrouter"
      ? "OpenRouter"
      : "OpenAI";

  const handleCreateNextResumeTab = useCallback(() => {
    const newTab = createTab(nextTabIndex, lastSelectedApiProvider);
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(newTab.id);
    setNextTabIndex((prev) => prev + 1);
  }, [nextTabIndex, lastSelectedApiProvider]);

  const handleCloseTab = useCallback(
    (tabId: string) => {
      if (tabs.length <= 1) return;

      let nextActiveId: string | undefined;
      setTabs((prev) => {
        if (prev.length <= 1) return prev;
        const closingIndex = prev.findIndex((tab) => tab.id === tabId);
        if (closingIndex < 0) return prev;

        const updated = prev.filter((tab) => tab.id !== tabId);
        if (activeTabId === tabId) {
          nextActiveId = updated[Math.min(closingIndex, updated.length - 1)]?.id;
        }
        return updated;
      });

      if (nextActiveId) {
        setActiveTabId(nextActiveId);
      }
    },
    [tabs.length, activeTabId]
  );

  const handleSubmit = useCallback(
    async (
      tabId: string,
      jd: string,
      resumeContent: string,
      template?: string,
      profileData?: any,
      apiProvider?: ApiProviderName,
      jobRole?: string,
      companyName?: string
    ) => {
      const cleanRole = jobRole?.trim() ?? "";
      const cleanCompany = companyName?.trim() ?? "";
      const selectedProvider = apiProvider || "openai";
      const derivedLabel =
        cleanRole && cleanCompany
          ? `${cleanRole} - ${cleanCompany}`
          : cleanRole || cleanCompany || undefined;

      setLastSelectedApiProvider(selectedProvider);

      setTabs((prev) =>
        prev.map((tab) =>
          tab.id === tabId
            ? {
                ...tab,
                loading: true,
                error: null,
                result: null,
                report: undefined,
                pdfBase64: undefined,
                pdfError: undefined,
                savedPath: undefined,
                saveError: undefined,
                currentJobRole: cleanRole,
                currentCompanyName: cleanCompany,
                currentApiProvider: selectedProvider,
                lastJd: jd ?? "",
                label: derivedLabel || tab.label,
              }
            : tab
        )
      );

      // Stay on the generating tab so the result, its ATS report and the saved
      // path appear where the user is already looking. Use "Next Resume" to
      // start another one.

      try {
        const response = await fetch("/api/analyze", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            jd,
            resumeContent,
            template,
            profileData,
            apiProvider: selectedProvider,
            mode: generationMode,
            // May be typed by hand when the parser cannot find them; the
            // server prefers these over its own extraction.
            jobRole: cleanRole,
            companyName: cleanCompany,
          }),
        });

        if (!response.ok) {
          let errorMessage = "Failed to generate resume";
          try {
            const errorData = await response.json();
            errorMessage = errorData.error || errorMessage;
          } catch {
            try {
              const errorText = await response.text();
              errorMessage = errorText || errorMessage;
            } catch {
              errorMessage = `HTTP ${response.status}: ${response.statusText}`;
            }
          }
          throw new Error(errorMessage);
        }

        const data: AnalysisResponse = await response.json();
        const base64Str = data.pdfBase64 ? String(data.pdfBase64).trim() : undefined;

        // Save the application only after resume generation succeeds.
        if (cleanCompany) {
          await recordCompanyApplication(cleanCompany, cleanRole);
        }

        patchTab(tabId, {
          result: data.resume,
          report: data.report,
          pdfBase64: base64Str && base64Str.length > 0 ? base64Str : undefined,
          pdfError: data.pdfError,
          savedPath: data.savedPath,
          saveError: data.saveError,
          error: null,
          loading: false,
        });
      } catch (err) {
        patchTab(tabId, {
          error: err instanceof Error ? err.message : "An error occurred",
          loading: false,
        });
      }
    },
    [patchTab, generationMode]
  );

  return (
    <main className="min-h-screen bg-[radial-gradient(circle_at_top_left,_#eef2ff_0,_#f8fafc_38%,_#f1f5f9_100%)] text-slate-900">
      <div className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/85 shadow-sm backdrop-blur-xl">
        <div className="mx-auto max-w-[1500px] px-4 py-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center">
            <div>
              <h1 className="bg-gradient-to-r from-slate-950 via-indigo-700 to-violet-700 bg-clip-text text-3xl font-extrabold tracking-tight text-transparent">
                Resume Generator
              </h1>
              <p className="mt-1 text-sm text-slate-500">
                AI-powered resume optimization for your dream job
              </p>
            </div>
            <div className="flex items-center gap-3">
              <Link
                href="/profile"
                className="rounded-xl border border-indigo-500/20 bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:-translate-y-0.5 hover:bg-indigo-700 hover:shadow-md"
              >
                Profile
              </Link>
            </div>
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-[1500px] px-4 py-6 sm:px-6 lg:px-8">
        <div className={`mb-5 rounded-2xl border p-4 shadow-sm backdrop-blur ${
          isOpenAiTab
            ? "border-emerald-200/80 bg-emerald-50/80"
            : "border-violet-200/80 bg-violet-50/80"
        }`}>
          <div className="flex flex-wrap items-center gap-3">
            <span
              className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold tracking-wide ${
                isOpenAiTab
                  ? "bg-white text-emerald-700 shadow-sm ring-1 ring-emerald-200"
                  : "bg-white text-violet-700 shadow-sm ring-1 ring-violet-200"
              }`}
            >
              {providerLabel.toUpperCase()} MODE
            </span>
            <p className="text-sm font-medium text-gray-800">
              Current tab provider: {providerLabel}
            </p>
            <div className="ml-auto flex items-center gap-2 text-sm">
              <label htmlFor="generation-mode" className="font-medium text-gray-700">
                Quality
              </label>
              <select
                id="generation-mode"
                value={generationMode}
                onChange={(e) => setGenerationMode(e.target.value as GenerationModeName)}
                className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm"
              >
                <option value="maximum">Maximum (3 AI calls, independent review)</option>
                <option value="standard">Standard (2 AI calls, repair only if needed)</option>
              </select>
            </div>
          </div>
        </div>

        <div className="mb-7 rounded-2xl border border-slate-200/80 bg-white/90 p-3 shadow-[0_12px_35px_rgba(15,23,42,0.07)] backdrop-blur">
          <div className="flex flex-wrap items-center gap-3">
            {tabs.map((tab) => (
              <div
                key={tab.id}
                className={`inline-flex min-h-14 items-stretch overflow-hidden rounded-xl border shadow-sm transition-all ${
                  activeTabId === tab.id
                    ? "border-indigo-600 bg-indigo-600 text-white shadow-indigo-200/70"
                    : "border-slate-200 bg-white text-slate-700 hover:border-indigo-200 hover:bg-indigo-50/50"
                }`}
                title={tab.label}
              >
                <button
                  type="button"
                  onClick={() => setActiveTabId(tab.id)}
                  className="flex min-h-14 items-center px-5 py-3 text-sm font-semibold"
                >
                  <span className="inline-flex items-center gap-2">
                    <span className="max-w-[240px] truncate">{tab.label}</span>
                    {tab.loading && (
                      <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-emerald-300 shadow-[0_0_0_4px_rgba(110,231,183,0.16)]" />
                    )}
                  </span>
                </button>
                {tabs.length > 1 && (
                  <button
                    type="button"
                    onClick={() => handleCloseTab(tab.id)}
                    className={`flex w-12 items-center justify-center border-l text-xl font-light transition-colors ${
                      activeTabId === tab.id
                        ? "border-indigo-400/80 hover:bg-indigo-700"
                        : "border-slate-200 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    }`}
                    aria-label={`Close ${tab.label}`}
                    title={`Close ${tab.label}`}
                  >
                    ×
                  </button>
                )}
              </div>
            ))}
            <button
              type="button"
              onClick={handleCreateNextResumeTab}
              className="ml-auto inline-flex min-h-12 items-center gap-2 rounded-xl bg-slate-950 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:-translate-y-0.5 hover:bg-indigo-700 hover:shadow-md"
            >
              <svg
                aria-hidden="true"
                className="h-4 w-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 5v14M5 12h14" />
              </svg>
              Next Resume
            </button>
          </div>
        </div>

        {tabs.map((tab) => (
          <div key={tab.id} className={activeTabId === tab.id ? "block" : "hidden"}>
            <div className="grid gap-7 xl:grid-cols-2">
              <div className="rounded-3xl border border-white/80 bg-white/95 p-6 shadow-[0_20px_55px_rgba(15,23,42,0.09)] backdrop-blur lg:p-8">
                <div className="mb-6">
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <h2 className="mb-2 text-2xl font-bold tracking-tight text-slate-900">
                        Generate Your Resume
                      </h2>
                      <p className="text-slate-600">
                        Enter the job description and your resume will be optimized
                        automatically
                      </p>
                    </div>
                    <div className="w-full sm:w-80">
                      <p className="block text-sm font-medium text-gray-700 mb-2">
                        AI Model
                      </p>
                      <div className="inline-flex w-full rounded-xl border border-slate-200 bg-slate-100/80 p-1.5 shadow-inner">
                        <button
                          type="button"
                          onClick={() => {
                            patchTab(tab.id, { currentApiProvider: "openai" });
                            setLastSelectedApiProvider("openai");
                          }}
                          className={`flex-1 rounded-md px-3 py-2 text-sm font-medium transition-colors ${
                            tab.currentApiProvider === "openai"
                              ? "bg-white text-emerald-700 shadow-sm ring-1 ring-emerald-200"
                              : "text-gray-700 hover:bg-gray-100"
                          }`}
                          aria-pressed={tab.currentApiProvider === "openai"}
                        >
                          OpenAI
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            patchTab(tab.id, { currentApiProvider: "openrouter" });
                            setLastSelectedApiProvider("openrouter");
                          }}
                          className={`flex-1 rounded-md px-3 py-2 text-sm font-medium transition-colors ${
                            tab.currentApiProvider === "openrouter"
                              ? "bg-white text-violet-700 shadow-sm ring-1 ring-violet-200"
                              : "text-gray-700 hover:bg-gray-100"
                          }`}
                          aria-pressed={tab.currentApiProvider === "openrouter"}
                        >
                          OpenRouter
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            patchTab(tab.id, { currentApiProvider: "anthropic" });
                            setLastSelectedApiProvider("anthropic");
                          }}
                          className={`flex-1 rounded-md px-3 py-2 text-sm font-medium transition-colors ${
                            tab.currentApiProvider === "anthropic"
                              ? "bg-white text-amber-700 shadow-sm ring-1 ring-amber-200"
                              : "text-gray-700 hover:bg-gray-100"
                          }`}
                          aria-pressed={tab.currentApiProvider === "anthropic"}
                        >
                          Anthropic
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
                <ResumeForm
                  onSubmit={(
                    jd,
                    resumeContent,
                    template,
                    profileData,
                    jobRole,
                    companyName
                  ) =>
                    handleSubmit(
                      tab.id,
                      jd,
                      resumeContent,
                      template,
                      profileData,
                      tab.currentApiProvider,
                      jobRole,
                      companyName
                    )
                  }
                  loading={tab.loading}
                  timelineDays={companyTimelineDays}
                  onTimelineDaysChange={handleCompanyTimelineChange}
                />
              </div>

              <div className="rounded-3xl border border-white/80 bg-white/95 p-6 shadow-[0_20px_55px_rgba(15,23,42,0.09)] backdrop-blur lg:p-8">
                <div className="mb-6">
                  <h2 className="mb-2 text-2xl font-bold tracking-tight text-slate-900">
                    Your Resume
                  </h2>
                  <p className="text-slate-600">
                    Download your optimized resume once it&apos;s generated
                  </p>
                </div>

                {tab.error && (
                  <div className="mb-4 p-4 bg-red-50 border-2 border-red-200 rounded-lg">
                    <div className="flex items-center gap-2">
                      <svg
                        className="w-5 h-5 text-red-600"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                        />
                      </svg>
                      <p className="text-red-800 font-medium">{tab.error}</p>
                    </div>
                  </div>
                )}

                {tab.loading && (
                  <div className="flex flex-col items-center justify-center min-h-[400px]">
                    <div className="animate-spin rounded-full h-16 w-16 border-4 border-indigo-200 border-t-indigo-600 mb-4"></div>
                    <p className="text-gray-600 font-medium">
                      Generating your optimized resume...
                    </p>
                    <p className="text-sm text-gray-500 mt-2">
                      This may take a few moments
                    </p>
                  </div>
                )}

                {tab.result && !tab.loading && (
                  <ResultDisplay
                    result={tab.result}
                    report={tab.report}
                    pdfBase64={tab.pdfBase64}
                    pdfError={tab.pdfError}
                    savedPath={tab.savedPath}
                    saveError={tab.saveError}
                    apiProvider={tab.currentApiProvider}
                    jobRole={tab.currentJobRole}
                    companyName={tab.currentCompanyName}
                    questionsText={tab.questionsText}
                    setQuestionsText={(value) =>
                      patchTab(tab.id, { questionsText: value })
                    }
                    lastJd={tab.lastJd}
                  />
                )}

                {!tab.result && !tab.loading && !tab.error && (
                  <div className="flex flex-col w-full max-w-2xl space-y-6">
                    <div className="flex flex-col items-center justify-center min-h-[280px] text-center">
                      <div className="w-24 h-24 bg-gradient-to-br from-indigo-100 to-purple-100 rounded-full flex items-center justify-center mb-6">
                        <svg
                          className="w-12 h-12 text-indigo-600"
                          fill="none"
                          stroke="currentColor"
                          viewBox="0 0 24 24"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth={2}
                            d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
                          />
                        </svg>
                      </div>
                      <h3 className="text-xl font-semibold text-gray-800 mb-2">
                        Ready to Generate
                      </h3>
                      <p className="text-gray-600 max-w-sm">
                        Fill out the form on the left and click &quot;Generate Resume&quot;
                        to create your optimized resume
                      </p>
                    </div>
                    <div className="bg-white p-6 rounded-xl border-2 border-gray-200 shadow-lg w-full">
                      <h3 className="text-lg font-semibold text-gray-800 mb-2">
                        Questions from job
                      </h3>
                      <p className="text-sm text-gray-500 mb-3">
                        Enter interview questions (one per line). Generate a resume
                        first, then click &quot;Get answers&quot; to see answers based on
                        your resume.
                      </p>
                      <textarea
                        value={tab.questionsText}
                        onChange={(e) =>
                          patchTab(tab.id, { questionsText: e.target.value })
                        }
                        placeholder={
                          "e.g. Tell me about a time you led a project.\nWhat are your strengths?\nWhy do you want to join us?"
                        }
                        className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-transparent resize-y min-h-[120px]"
                        rows={5}
                      />
                      <button
                        type="button"
                        disabled
                        className="mt-3 w-full px-4 py-3 bg-gray-300 text-gray-500 rounded-lg font-medium cursor-not-allowed"
                      >
                        Get answers (generate resume first)
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
    </main>
  );
}
