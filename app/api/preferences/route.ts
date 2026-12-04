import { promises as fs } from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const profilePath = path.join(process.cwd(), "data", "resume-profile.json");

const emptyPreferences = {
  default_resume: {
    name: "",
    email: "",
    phone: "",
    location: "",
    linkedin: "",
    education: [],
    skills: {},
    certifications: [],
    projects: [],
  },
  company_1: null,
  company_2: null,
  company_3: null,
};

async function ensureProfileFile() {
  await fs.mkdir(path.dirname(profilePath), { recursive: true });
  try {
    await fs.access(profilePath);
  } catch {
    await fs.writeFile(profilePath, JSON.stringify(emptyPreferences, null, 2) + "\n", "utf8");
  }
}

export async function GET() {
  try {
    await ensureProfileFile();
    const raw = await fs.readFile(profilePath, "utf8");
    return NextResponse.json({ preferences: JSON.parse(raw) });
  } catch (error) {
    console.error("Unable to read local profile:", error);
    return NextResponse.json({ error: "Unable to read local profile." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const preferences = {
      default_resume: body.default_resume ?? emptyPreferences.default_resume,
      company_1: body.company_1 ?? null,
      company_2: body.company_2 ?? null,
      company_3: body.company_3 ?? null,
    };

    await fs.mkdir(path.dirname(profilePath), { recursive: true });
    const temporaryPath = `${profilePath}.tmp`;
    await fs.writeFile(temporaryPath, JSON.stringify(preferences, null, 2) + "\n", "utf8");
    await fs.rename(temporaryPath, profilePath);

    return NextResponse.json({ success: true, preferences });
  } catch (error) {
    console.error("Unable to save local profile:", error);
    return NextResponse.json({ error: "Unable to save local profile." }, { status: 500 });
  }
}
