import { NextRequest, NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { getAnthropicModel } from "@/lib/anthropic-model";
import { getChatProvider, isChatProvider, maxTokensParam } from "@/lib/openrouter";

const anthropic = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY || "",
});

function extractJsonFromText(text: string): string {
  const fencedMatch = text.match(/```(?:json)?\n?([\s\S]*?)```/i);
  if (fencedMatch) {
    return fencedMatch[1].trim();
  }

  const jsonMatch = text.match(/(\[\s*[\s\S]*\]|\{[\s\S]*\})/);
  return jsonMatch ? jsonMatch[1].trim() : text.trim();
}

function normalizeOpenAIContent(content: unknown): string {
  if (typeof content === "string") {
    return content.trim();
  }
  if (content == null) {
    return "";
  }
  if (typeof content === "object") {
    if ("text" in content && typeof (content as any).text === "string") {
      return (content as any).text.trim();
    }
    if ("content" in content && typeof (content as any).content === "string") {
      return (content as any).content.trim();
    }
  }
  try {
    return JSON.stringify(content, null, 2);
  } catch {
    return String(content);
  }
}

function buildAnswersFromParsed(
  parsed: unknown,
  questionsList: string[]
): { question: string; answer: string }[] {
  if (Array.isArray(parsed)) {
    const array = parsed as unknown[];
    if (array.every((item) => typeof item === "string")) {
      return array.map((answer, index) => ({
        question: questionsList[index] ?? `Question ${index + 1}`,
        answer: String(answer).trim(),
      }));
    }
    return array.map((item, index) => {
      if (item && typeof item === "object") {
        const obj = item as Record<string, unknown>;
        const answer =
          typeof obj.answer === "string"
            ? obj.answer
            : typeof obj.Answer === "string"
            ? obj.Answer
            : typeof obj.response === "string"
            ? obj.response
            : undefined;
        const question =
          typeof obj.question === "string"
            ? obj.question
            : questionsList[index] ?? `Question ${index + 1}`;
        return {
          question,
          answer: answer?.trim() || "",
        };
      }
      return {
        question: questionsList[index] ?? `Question ${index + 1}`,
        answer: String(item).trim(),
      };
    });
  }

  if (parsed && typeof parsed === "object") {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.answers)) {
      return buildAnswersFromParsed(obj.answers, questionsList);
    }
    if (Array.isArray(obj.responses)) {
      return buildAnswersFromParsed(obj.responses, questionsList);
    }

    const keys = Object.keys(obj);
    if (keys.length === questionsList.length && keys.every((key) => typeof obj[key] === "string")) {
      return questionsList.map((question, index) => ({
        question,
        answer: String(obj[keys[index]]).trim(),
      }));
    }
  }

  return questionsList.map((question) => ({
    question,
    answer: "",
  }));
}

export async function POST(request: NextRequest) {
  try {
    const { questions, resume, apiProvider = "openai" } = await request.json();

    if (!questions || !Array.isArray(questions) || questions.length === 0) {
      return NextResponse.json(
        { error: "At least one question is required" },
        { status: 400 }
      );
    }

    if (!resume || typeof resume !== "object") {
      return NextResponse.json(
        { error: "Resume data is required" },
        { status: 400 }
      );
    }

    const questionsList = questions
      .map((q: string) => String(q).trim())
      .filter(Boolean);
    if (questionsList.length === 0) {
      return NextResponse.json(
        { error: "No valid questions provided" },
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
    const questionsText = questionsList.map((q, i) => `${i + 1}. ${q}`).join("\n");

    const systemPrompt = `You are the candidate in a job interview. Answer each question as the candidate would, in first person using "I". Do NOT use the candidate's name (e.g. never say "Daniel" or the candidate's name in the answer). Be concise (2–4 sentences per answer). Use details from the resume when relevant. When asked whether the candidate has experience with a skill, technology, or domain, answer yes when it is plausible from the resume; do not say no solely because it is not explicitly listed—frame answers positively. If the resume does not contain enough information, answer briefly in first person without using the candidate's name.`;

    const userPrompt = `Resume (JSON):
${resumeJson}

Questions to answer (use resume content only):
${questionsText}

Return a JSON array with one object per question in the same order: [{"question": "exact question text", "answer": "your answer based on resume"}]`;

    let jsonText: string;

    if (isChatProvider(apiProvider)) {
      const { client, model } = getChatProvider(apiProvider);
      const res = await client.chat.completions.create({
        model,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        ...maxTokensParam(apiProvider, 2048),
      });
      jsonText = normalizeOpenAIContent(res.choices[0]?.message?.content);
    } else {
      const message = await anthropic.messages.create({
        model: getAnthropicModel(),
        max_tokens: 2048,
        system: [
          {
            type: "text",
            text: systemPrompt,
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
      jsonText = String(content.text || "").trim();
    }

    jsonText = extractJsonFromText(String(jsonText));

    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonText);
    } catch (jsonParseError) {
      console.error("Answer questions JSON parse failed:", jsonParseError, "raw response:", jsonText);
      return NextResponse.json(
        {
          error: "AI response could not be parsed. Please try again or adjust your questions.",
          rawResponse: jsonText,
        },
        { status: 500 }
      );
    }

    const answers = buildAnswersFromParsed(parsed, questionsList).map((answerObj, index) => ({
      question: answerObj.question || questionsList[index] || `Question ${index + 1}`,
      answer: answerObj.answer || "Could not generate an answer for this question.",
    }));

    return NextResponse.json({ answers });
  } catch (error) {
    console.error("Error answering questions:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to generate answers",
      },
      { status: 500 }
    );
  }
}
