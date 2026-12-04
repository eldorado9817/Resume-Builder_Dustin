import { NextRequest, NextResponse } from "next/server";
import { promises as fs } from "fs";
import path from "path";
import {
  extractJobInfo,
  normalizeCompanyName,
} from "@/lib/job-intelligence";

export const dynamic = "force-dynamic";
export const revalidate = 0;

interface RawCompanyHistoryEntry {
  company?: unknown;
  companyName?: unknown;
  normalizedCompany?: unknown;
  appliedAt?: unknown;
  applicationDate?: unknown;
  createdAt?: unknown;
  date?: unknown;
  timestamp?: unknown;
  jobRole?: unknown;
  source?: unknown;
}

interface CompanyHistoryEntry {
  company: string;
  appliedAt: string;
  jobRole?: string;
  source?: string;
}

const ALLOWED_TIMELINES = new Set([10, 14, 21, 30]);

function resolveCompany(entry: RawCompanyHistoryEntry): string {
  const value =
    typeof entry.company === "string"
      ? entry.company
      : typeof entry.companyName === "string"
        ? entry.companyName
        : "";

  return value.trim();
}

function resolveAppliedAt(entry: RawCompanyHistoryEntry): string {
  const candidates = [
    entry.appliedAt,
    entry.applicationDate,
    entry.createdAt,
    entry.date,
    entry.timestamp,
  ];

  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) {
      const timestamp = Date.parse(candidate);

      if (Number.isFinite(timestamp)) {
        return new Date(timestamp).toISOString();
      }
    }

    if (typeof candidate === "number" && Number.isFinite(candidate)) {
      const timestamp =
        candidate < 10_000_000_000 ? candidate * 1000 : candidate;

      const parsed = new Date(timestamp);

      if (Number.isFinite(parsed.getTime())) {
        return parsed.toISOString();
      }
    }
  }

  return "";
}

async function readCompanyHistory(): Promise<CompanyHistoryEntry[]> {
  const filePath = path.join(
    process.cwd(),
    "data",
    "company-history.json"
  );

  try {
    const raw = await fs.readFile(filePath, "utf8");
    const parsed: unknown = JSON.parse(raw);

    if (!Array.isArray(parsed)) {
      console.warn("company-history.json must contain a JSON array.");
      return [];
    }

    return parsed.flatMap((rawEntry) => {
      if (!rawEntry || typeof rawEntry !== "object") {
        return [];
      }

      const entry = rawEntry as RawCompanyHistoryEntry;
      const company = resolveCompany(entry);
      const appliedAt = resolveAppliedAt(entry);

      if (!company || !appliedAt) {
        console.warn("Skipping invalid company-history entry:", rawEntry);
        return [];
      }

      return [
        {
          company,
          appliedAt,
          ...(typeof entry.jobRole === "string"
            ? { jobRole: entry.jobRole }
            : {}),
          ...(typeof entry.source === "string"
            ? { source: entry.source }
            : {}),
        },
      ];
    });
  } catch (error: unknown) {
    const code =
      typeof error === "object" &&
      error !== null &&
      "code" in error
        ? String((error as { code?: unknown }).code)
        : "";

    if (code === "ENOENT") {
      return [];
    }

    throw error;
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      jd?: unknown;
      timelineDays?: unknown;
      /** Optional hand-typed values from the form, used in place of parsing. */
      jobRole?: unknown;
      companyName?: unknown;
    };

    const jd =
      typeof body.jd === "string" ? body.jd.trim() : "";

    if (!jd) {
      return NextResponse.json(
        { error: "Job description is required." },
        {
          status: 400,
          headers: { "Cache-Control": "no-store" },
        }
      );
    }

    const requestedTimeline = Number(body.timelineDays);
    const timelineDays = ALLOWED_TIMELINES.has(requestedTimeline)
      ? requestedTimeline
      : 14;

    const extracted = extractJobInfo(jd);

    // The form lets the user type a role or company when the parser misses
    // them. Those values must drive the duplicate check too, otherwise the
    // "already applied" badge reports on a name the user has replaced.
    const overrideCompany =
      typeof body.companyName === "string" ? body.companyName.trim() : "";
    const overrideRole =
      typeof body.jobRole === "string" ? body.jobRole.trim() : "";
    const effectiveCompany = overrideCompany || extracted.companyName;
    const effectiveRole = overrideRole || extracted.jobRole;

    const companyHistory = await readCompanyHistory();

    const normalizedExtractedCompany = normalizeCompanyName(effectiveCompany);

    const now = Date.now();
    const cutoff =
      now - timelineDays * 24 * 60 * 60 * 1000;

    const duplicateMatch = normalizedExtractedCompany
      ? companyHistory.find((entry) => {
          const applicationTimestamp = Date.parse(entry.appliedAt);
          const normalizedHistoryCompany = normalizeCompanyName(
            entry.company
          );

          return (
            Number.isFinite(applicationTimestamp) &&
            applicationTimestamp >= cutoff &&
            applicationTimestamp <= now + 5 * 60 * 1000 &&
            normalizedHistoryCompany === normalizedExtractedCompany
          );
        }) || null
      : null;

    const companyAllowed = Boolean(effectiveCompany) && duplicateMatch === null;

    const canAutoGenerate =
      Boolean(effectiveRole) &&
      Boolean(effectiveCompany) &&
      companyAllowed &&
      !extracted.requiresClearance;

    return NextResponse.json(
      {
        ...extracted,
        // Echo back what was actually used, so the client and the duplicate
        // badge agree on which name the verdict refers to.
        companyName: effectiveCompany,
        jobRole: effectiveRole,
        companyAllowed,
        duplicateMatch,
        timelineDays,
        canAutoGenerate,
        duplicateDebug: {
          normalizedExtractedCompany,
          historyCount: companyHistory.length,
          cutoffIso: new Date(cutoff).toISOString(),
        },
      },
      {
        headers: {
          "Cache-Control":
            "no-store, no-cache, must-revalidate, proxy-revalidate",
        },
      }
    );
  } catch (error) {
    console.error("Job intelligence error:", error);

    return NextResponse.json(
      { error: "Unable to analyze the job description." },
      {
        status: 500,
        headers: { "Cache-Control": "no-store" },
      }
    );
  }
}
