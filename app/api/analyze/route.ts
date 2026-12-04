import { NextRequest, NextResponse } from "next/server";
import { extractJobInfo } from "@/lib/job-intelligence";
import { saveResumePdf } from "@/lib/save-resume-file";
import { generateResume } from "@/lib/pipeline/generate";
import { ApiProvider, isProviderConfigured, ProviderError, StructuredOutputError } from "@/lib/pipeline/llm";
import { resolveMode } from "@/lib/pipeline/config";

// Three AI calls plus PDF rendering can take a few minutes on slower models.
export const maxDuration = 600;
export const runtime = "nodejs";

const PROVIDERS: ApiProvider[] = ["openai", "openrouter", "anthropic"];

/**
 * Generates a tailored resume. Every provider and both templates go through
 * the same pipeline in lib/pipeline/generate.ts; this handler only parses the
 * request, files the PDF, and maps errors to HTTP responses.
 */
export async function POST(request: NextRequest) {
  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be JSON" }, { status: 400 });
  }

  const {
    jd,
    template: requestedTemplate,
    profileData,
    apiProvider: requestedProvider = "openai",
    jobRole: requestedJobRole,
    companyName: requestedCompanyName,
    mode: requestedMode,
  } = body || {};

  if (!jd || typeof jd !== "string" || !jd.trim()) {
    return NextResponse.json({ error: "Job description is required" }, { status: 400 });
  }
  if (!profileData || typeof profileData !== "object") {
    return NextResponse.json({ error: "Profile data is required. Fill in the Profile page first." }, { status: 400 });
  }

  const apiProvider: ApiProvider = PROVIDERS.includes(requestedProvider) ? requestedProvider : "openai";
  const configured = isProviderConfigured(apiProvider);
  if (!configured.ok) return NextResponse.json({ error: configured.message }, { status: 500 });

  // A value typed in the form wins over the parser.
  const detected = extractJobInfo(jd);
  const jobRole = (typeof requestedJobRole === "string" ? requestedJobRole.trim() : "") || detected.jobRole;
  const companyName = (typeof requestedCompanyName === "string" ? requestedCompanyName.trim() : "") || detected.companyName;
  const template = typeof requestedTemplate === "string" && requestedTemplate ? requestedTemplate : "standard";
  const mode = resolveMode(requestedMode);

  try {
    const result = await generateResume({
      jd,
      profile: profileData,
      provider: apiProvider,
      mode,
      jobRole,
      companyName,
      template,
    });

    const { report } = result;
    console.log(
      `[RESUME] ${report.mode} mode, ${report.ai.callCount} AI call(s), ${report.ai.inputTokens}+${report.ai.outputTokens} tokens, ` +
        `${report.timings.total}ms; readiness=${report.readiness.status}; internal estimate ${report.scores.firstPass.overall} -> ${report.scores.final.overall}`
    );

    let savedPath: string | undefined;
    let saveError: string | undefined;
    if (result.pdfBase64) {
      try {
        const saved = await saveResumePdf({
          pdfBase64: result.pdfBase64,
          jobRole,
          companyName,
          candidateName: result.resume.name,
          jobDescription: jd,
          report,
        });
        savedPath = saved.path;
      } catch (writeErr) {
        saveError = writeErr instanceof Error ? writeErr.message : "Failed to save the PDF";
        console.error("[SAVE] Could not write resume PDF:", writeErr);
      }
    }

    return NextResponse.json({
      resume: result.resume,
      report,
      ...(result.pdfBase64 && { pdfBase64: result.pdfBase64 }),
      ...(result.pdfError && { pdfError: result.pdfError }),
      ...(savedPath && { savedPath }),
      ...(saveError && { saveError }),
    });
  } catch (error) {
    console.error("Error generating resume:", error);
    if (error instanceof ProviderError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof StructuredOutputError) {
      return NextResponse.json(
        { error: `The AI returned an unusable response at the "${error.label}" step after a retry. Please try again.` },
        { status: 502 }
      );
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "An error occurred while generating the resume" },
      { status: 500 }
    );
  }
}
