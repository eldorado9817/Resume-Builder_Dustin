/**
 * One provider-agnostic way to make a structured AI call.
 *
 * Every provider goes through `callStructured`: the same static system prompt
 * (cacheable), the same JSON extraction, the same runtime schema validation and
 * the same single retry on malformed output. Provider differences are confined
 * to `createLlmClient`.
 */
import Anthropic from "@anthropic-ai/sdk";
import type { ZodType, ZodTypeDef } from "zod";
import { getAnthropicModel } from "@/lib/anthropic-model";
import { getChatProvider, isChatProvider, maxTokensParam } from "@/lib/openrouter";

export type ApiProvider = "openai" | "openrouter" | "anthropic";

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface LlmResult {
  text: string;
  usage: LlmUsage;
  model: string;
  finishReason: string;
}

export interface LlmClient {
  provider: ApiProvider;
  model: string;
  complete(params: { system: string; user: string; maxTokens: number; label: string }): Promise<LlmResult>;
}

/** Carries an HTTP status from a provider up to the request handler. */
export class ProviderError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export class StructuredOutputError extends Error {
  label: string;
  raw: string;
  constructor(label: string, message: string, raw: string) {
    super(`${label}: ${message}`);
    this.label = label;
    this.raw = raw.slice(0, 2000);
  }
}

export interface CallRecord {
  label: string;
  provider: ApiProvider;
  model: string;
  attempts: number;
  ok: boolean;
  error?: string;
  latencyMs: number;
  usage: LlmUsage;
  /** USD, only when prices are configured; never guessed. */
  costUsd: number | null;
  finishReason?: string;
}

function providerError(label: string, error: any, keyVar: string, modelVar: string, model: string): Error {
  const status = error?.status || error?.statusCode || 500;
  const message = error?.message || error?.error?.message || "Unknown error";
  if (status === 401) return new ProviderError(`${label} authentication failed. Check ${keyVar} in .env.local.`, 401);
  if (status === 403)
    return new ProviderError(
      `${label} access denied for model "${model}". Check your account access or set a different ${modelVar}. Error: ${message}`,
      403
    );
  if (status === 429) return new ProviderError(`${label} rate limit or quota exceeded: ${message}`, 429);
  return error instanceof Error ? error : new Error(message);
}

let anthropicClient: Anthropic | null = null;
function getAnthropic(): Anthropic {
  if (!anthropicClient) {
    anthropicClient = new Anthropic({
      apiKey: process.env.ANTHROPIC_API_KEY || "",
      timeout: 300_000,
      maxRetries: 2,
    });
  }
  return anthropicClient;
}

export function isProviderConfigured(provider: ApiProvider): { ok: boolean; message?: string } {
  if (isChatProvider(provider)) {
    const p = getChatProvider(provider);
    return p.configured ? { ok: true } : { ok: false, message: `${p.label} API key is not configured (${p.keyVar})` };
  }
  return process.env.ANTHROPIC_API_KEY
    ? { ok: true }
    : { ok: false, message: "Anthropic API key is not configured (ANTHROPIC_API_KEY)" };
}

export function createLlmClient(provider: ApiProvider): LlmClient {
  if (isChatProvider(provider)) {
    const { client, model, label, keyVar, modelVar } = getChatProvider(provider);
    return {
      provider,
      model,
      async complete({ system, user, maxTokens }) {
        let response;
        try {
          response = await client.chat.completions.create({
            model,
            messages: [
              { role: "system", content: system },
              { role: "user", content: user },
            ],
            ...maxTokensParam(provider, maxTokens),
            response_format: { type: "json_object" },
          });
        } catch (error) {
          throw providerError(label, error, keyVar, modelVar, model);
        }
        const choice = response.choices[0];
        const usage: any = response.usage || {};
        return {
          text: choice?.message?.content || "",
          model: response.model || model,
          finishReason: choice?.finish_reason || "unknown",
          usage: {
            inputTokens: usage.prompt_tokens ?? 0,
            outputTokens: usage.completion_tokens ?? 0,
            cacheReadTokens: usage.prompt_tokens_details?.cached_tokens ?? 0,
            cacheWriteTokens: 0,
          },
        };
      },
    };
  }

  const model = getAnthropicModel();
  return {
    provider: "anthropic",
    model,
    async complete({ system, user, maxTokens }) {
      let message;
      try {
        message = await getAnthropic().messages.create({
          model,
          max_tokens: maxTokens,
          system: [{ type: "text", text: system, cache_control: { type: "ephemeral", ttl: "1h" } }],
          messages: [{ role: "user", content: user }],
        });
      } catch (error) {
        throw providerError("Anthropic", error, "ANTHROPIC_API_KEY", "ANTHROPIC_MODEL", model);
      }
      const block = message.content.find((b) => b.type === "text");
      const usage: any = message.usage || {};
      return {
        text: block && block.type === "text" ? block.text : "",
        model: message.model || model,
        finishReason: message.stop_reason || "unknown",
        usage: {
          inputTokens: usage.input_tokens ?? 0,
          outputTokens: usage.output_tokens ?? 0,
          cacheReadTokens: usage.cache_read_input_tokens ?? 0,
          cacheWriteTokens: usage.cache_creation_input_tokens ?? 0,
        },
      };
    },
  };
}

/**
 * Extracts the first complete top-level JSON object from model output:
 * strips code fences and any prose before or after the object.
 */
export function extractJson(text: string): unknown {
  let cleaned = String(text || "").trim();
  cleaned = cleaned.replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/i, "");
  const start = cleaned.indexOf("{");
  if (start === -1) throw new Error("no JSON object in response");
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return JSON.parse(cleaned.slice(start, i + 1));
    }
  }
  throw new Error("JSON object is incomplete (response was probably truncated)");
}

function zodMessage(error: any): string {
  const issues = error?.issues || [];
  return issues
    .slice(0, 6)
    .map((i: any) => `${(i.path || []).join(".") || "(root)"}: ${i.message}`)
    .join("; ");
}

function priceFor(model: string): { input: number; output: number } | null {
  // Prices are never guessed. Set AI_PRICE_INPUT_PER_MTOK / AI_PRICE_OUTPUT_PER_MTOK
  // (USD per million tokens) to get cost figures in the report.
  const input = Number(process.env.AI_PRICE_INPUT_PER_MTOK);
  const output = Number(process.env.AI_PRICE_OUTPUT_PER_MTOK);
  if (Number.isFinite(input) && Number.isFinite(output) && input > 0 && output > 0) return { input, output };
  void model;
  return null;
}

export async function callStructured<T>(
  client: LlmClient,
  params: {
    label: string;
    system: string;
    user: string;
    schema: ZodType<T, ZodTypeDef, unknown>;
    maxTokens: number;
    log: CallRecord[];
    /** Extra semantic checks; return a message to trigger the retry. */
    check?: (value: T) => string | null;
  }
): Promise<T> {
  const { label, system, schema, maxTokens, log, check } = params;
  const usage: LlmUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
  const started = Date.now();
  let attempts = 0;
  let lastError = "";
  let lastRaw = "";
  let model = client.model;
  let finishReason = "";
  let user = params.user;

  const record = (ok: boolean, error?: string) => {
    const price = priceFor(model);
    log.push({
      label,
      provider: client.provider,
      model,
      attempts,
      ok,
      error,
      latencyMs: Date.now() - started,
      usage: { ...usage },
      costUsd: price
        ? Math.round(((usage.inputTokens * price.input + usage.outputTokens * price.output) / 1e6) * 10000) / 10000
        : null,
      finishReason,
    });
  };

  while (attempts < 2) {
    attempts += 1;
    let result: LlmResult;
    try {
      result = await client.complete({ system, user, maxTokens, label });
    } catch (error) {
      record(false, error instanceof Error ? error.message : String(error));
      throw error;
    }
    model = result.model;
    finishReason = result.finishReason;
    usage.inputTokens += result.usage.inputTokens;
    usage.outputTokens += result.usage.outputTokens;
    usage.cacheReadTokens += result.usage.cacheReadTokens;
    usage.cacheWriteTokens += result.usage.cacheWriteTokens;
    lastRaw = result.text;

    let parsed: unknown;
    try {
      parsed = extractJson(result.text);
    } catch (error) {
      lastError = `invalid JSON: ${error instanceof Error ? error.message : String(error)}${
        /length|max_tokens/.test(result.finishReason) ? " (output hit the token limit — be more concise)" : ""
      }`;
      user = `${params.user}\n\nYOUR PREVIOUS REPLY WAS REJECTED: ${lastError}. Reply again with one complete, valid JSON object only.`;
      continue;
    }

    const validated = schema.safeParse(parsed);
    if (!validated.success) {
      lastError = `schema validation failed: ${zodMessage(validated.error)}`;
      user = `${params.user}\n\nYOUR PREVIOUS REPLY WAS REJECTED: ${lastError}. Reply again with one complete JSON object that follows the required schema exactly.`;
      continue;
    }

    const semantic = check ? check(validated.data) : null;
    if (semantic) {
      lastError = `semantic check failed: ${semantic}`;
      if (attempts < 2) {
        user = `${params.user}\n\nYOUR PREVIOUS REPLY WAS REJECTED: ${semantic}. Fix this and reply again with one complete JSON object.`;
        continue;
      }
      // On the last attempt a semantic problem is reported, not fatal: the
      // deterministic stages downstream handle it.
      record(true, lastError);
      return validated.data;
    }

    record(true);
    return validated.data;
  }

  record(false, lastError);
  throw new StructuredOutputError(label, lastError, lastRaw);
}
