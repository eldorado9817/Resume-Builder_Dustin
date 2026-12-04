import { NextRequest, NextResponse } from "next/server";
import { promises as fs } from "fs";
import path from "path";
import { normalizeCompanyName } from "@/lib/job-intelligence";

interface CompanyHistoryEntry {
  company: string;
  normalizedCompany: string;
  jobRole?: string;
  appliedAt: string;
  source?: string;
}

const historyPath = path.join(process.cwd(), "data", "company-history.json");
let writeQueue: Promise<void> = Promise.resolve();

async function readHistory(): Promise<CompanyHistoryEntry[]> {
  try {
    const raw = await fs.readFile(historyPath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed as CompanyHistoryEntry[] : [];
  } catch (error: unknown) {
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? String((error as { code?: unknown }).code)
        : "";
    if (code === "ENOENT") return [];
    throw error;
  }
}

async function writeHistory(history: CompanyHistoryEntry[]) {
  await fs.mkdir(path.dirname(historyPath), { recursive: true });
  const tempPath = `${historyPath}.tmp`;
  await fs.writeFile(tempPath, `${JSON.stringify(history, null, 2)}\n`, "utf8");
  await fs.rename(tempPath, historyPath);
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json() as {
      company?: unknown;
      jobRole?: unknown;
      appliedAt?: unknown;
      source?: unknown;
    };

    const company =
      typeof body.company === "string"
        ? body.company.trim().replace(/[.;:]+$/, "").trim()
        : "";
    const jobRole = typeof body.jobRole === "string" ? body.jobRole.trim() : "";
    const source = typeof body.source === "string" ? body.source.trim() : "";
    const normalizedCompany = normalizeCompanyName(company);

    if (!company || !normalizedCompany) {
      return NextResponse.json(
        { error: "A valid company name is required." },
        { status: 400 }
      );
    }

    const parsedDate =
      typeof body.appliedAt === "string" ? Date.parse(body.appliedAt) : NaN;
    const appliedAt = Number.isFinite(parsedDate)
      ? new Date(parsedDate).toISOString()
      : new Date().toISOString();

    let savedEntry: CompanyHistoryEntry | null = null;

    const operation = async () => {
      const history = await readHistory();
      const fiveMinutesAgo = Date.now() - 5 * 60 * 1000;

      const recent = history.find(
        (entry) =>
          normalizeCompanyName(entry.company) === normalizedCompany &&
          Date.parse(entry.appliedAt) >= fiveMinutesAgo
      );

      if (recent) {
        savedEntry = recent;
        return;
      }

      savedEntry = {
        company,
        normalizedCompany,
        ...(jobRole ? { jobRole } : {}),
        appliedAt,
        ...(source ? { source } : {}),
      };

      history.push(savedEntry);
      await writeHistory(history);
    };

    const queued = writeQueue.then(operation, operation);
    writeQueue = queued.catch(() => undefined);
    await queued;

    return NextResponse.json({ success: true, entry: savedEntry });
  } catch (error) {
    console.error("Unable to save company history:", error);
    return NextResponse.json(
      { error: "Unable to save company application history." },
      { status: 500 }
    );
  }
}
