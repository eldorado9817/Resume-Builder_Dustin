import { NextRequest, NextResponse } from "next/server";
import { saveResumePdf } from "@/lib/save-resume-file";

/**
 * Manual re-save of a resume PDF.
 *
 * Generation already writes the PDF to resume/<role>_<company>/ server-side, so
 * this endpoint exists only for re-filing an existing PDF (for example after
 * correcting a misparsed company name). It shares one implementation with the
 * generate path so both produce identical folder names.
 */
export async function POST(request: NextRequest) {
  try {
    const { pdfBase64, jobRole, companyName, fileName, jobDescription } =
      await request.json();

    const saved = await saveResumePdf({
      pdfBase64,
      jobRole,
      companyName,
      // Older callers pass a full filename; strip the extension for the shared
      // helper, which appends .pdf itself.
      candidateName:
        typeof fileName === "string" ? fileName.replace(/.pdf$/i, "") : undefined,
      jobDescription,
    });

    return NextResponse.json({ success: true, path: saved.path });
  } catch (error) {
    console.error("Error saving resume PDF:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to save PDF" },
      { status: 500 }
    );
  }
}
