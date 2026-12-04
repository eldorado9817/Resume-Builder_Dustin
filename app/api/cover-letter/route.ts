import { NextRequest, NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { getAnthropicModel } from "@/lib/anthropic-model";
import { getChatProvider, isChatProvider, maxTokensParam } from "@/lib/openrouter";

const anthropic = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY || "",
});

export async function POST(request: NextRequest) {
  try {
    const { resume, jd, apiProvider = "openai" } = await request.json();

    if (!resume || typeof resume !== "object") {
      return NextResponse.json(
        { error: "Resume data is required" },
        { status: 400 }
      );
    }

    if (isChatProvider(apiProvider) && !getChatProvider(apiProvider).configured) {
      const { label, keyVar } = getChatProvider(apiProvider);
      return NextResponse.json(
        { error: `${label} API key is not configured (${keyVar})` },
        { status: 500 }
      );
    }

    if (apiProvider === "anthropic" && !process.env.ANTHROPIC_API_KEY) {
      return NextResponse.json(
        { error: "Anthropic API key is not configured" },
        { status: 500 }
      );
    }

    const resumeJson = JSON.stringify(resume, null, 2);
    const jobDesc = typeof jd === "string" && jd.trim() ? jd.trim() : "this role";
    const candidateName = (resume.name && String(resume.name).trim()) || "Candidate";

    const coverLetterInstructions = `You are writing a short cover letter for a job application. Given the candidate's resume (JSON) and the job context, write a cover letter.

STRICT FORMAT REQUIREMENTS:
1. The letter MUST start with exactly: "Dear Hiring Team,"
2. After that, write 3 to 4 sentences in the body. Be professional and concise. Use only information from the resume.
3. The letter MUST end with exactly (on separate lines):
   "Best Regards."
   (blank line)
   the candidate's name from the resume

Return ONLY the full cover letter text with the greeting and sign-off as specified. No JSON, no labels.`;

    const userPrompt = `Resume (JSON):
${resumeJson}

Job context:
${jobDesc}

Candidate name for sign-off: ${candidateName}`;

    let coverLetter = "";

    if (isChatProvider(apiProvider)) {
      const { client, model } = getChatProvider(apiProvider);
      const response = await client.chat.completions.create({
        model,
        messages: [
          { role: "system", content: coverLetterInstructions },
          { role: "user", content: userPrompt },
        ],
        ...maxTokensParam(apiProvider, 320),
      });
      coverLetter = response.choices[0]?.message?.content?.trim() || "";
    } else {
      const message = await anthropic.messages.create({
        model: getAnthropicModel(),
        max_tokens: 320,
        system: [
          {
            type: "text",
            text: coverLetterInstructions,
            cache_control: { type: "ephemeral", ttl: "1h" },
          },
        ],
        messages: [{ role: "user", content: userPrompt }],
      });

      const content = message.content[0];
      if (content.type !== "text") {
        throw new Error("Unexpected response type from Anthropic");
      }
      console.log(`Anthropic cache stats - Input: ${message.usage?.input_tokens ?? 0}, Cache creation: ${(message.usage as any)?.cache_creation_input_tokens ?? 0}, Cache read: ${(message.usage as any)?.cache_read_input_tokens ?? 0}`);
      coverLetter = content.text.trim();
    }

    if (!coverLetter) {
      throw new Error("Cover letter response was empty");
    }

    if (!coverLetter.startsWith("Dear Hiring Team")) {
      coverLetter = "Dear Hiring Team,\n\n" + coverLetter;
    }
    if (!coverLetter.includes("Best Regards")) {
      coverLetter = coverLetter + "\n\nBest Regards.\n\n" + candidateName;
    }

    return NextResponse.json({ coverLetter });
  } catch (error) {
    console.error("Error generating cover letter:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to generate cover letter",
      },
      { status: 500 }
    );
  }
}
