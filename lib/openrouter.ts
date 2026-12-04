import OpenAI from "openai";

export const DEFAULT_OPENAI_MODEL = "gpt-6-luna";
export const DEFAULT_OPENROUTER_MODEL = "openai/gpt-4.1-mini";

export function getOpenAIModel(): string {
  return process.env.OPENAI_MODEL || DEFAULT_OPENAI_MODEL;
}

export function getOpenRouterModel(): string {
  return process.env.OPENROUTER_MODEL || DEFAULT_OPENROUTER_MODEL;
}

export const openAI = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY || "",
  timeout: 300_000,
  maxRetries: 3,
});

export const openRouter = new OpenAI({
  apiKey: process.env.OPENROUTER_API_KEY || "",
  baseURL: "https://openrouter.ai/api/v1",
  timeout: 300_000,
  maxRetries: 3,
});

export type ChatProvider = "openai" | "openrouter";

export function isChatProvider(provider: unknown): provider is ChatProvider {
  return provider === "openai" || provider === "openrouter";
}

/** Client, model and env-var names for an OpenAI-compatible provider. */
export function getChatProvider(provider: ChatProvider) {
  if (provider === "openrouter") {
    return {
      client: openRouter,
      model: getOpenRouterModel(),
      label: "OpenRouter",
      keyVar: "OPENROUTER_API_KEY",
      modelVar: "OPENROUTER_MODEL",
      configured: Boolean(process.env.OPENROUTER_API_KEY),
    };
  }
  return {
    client: openAI,
    model: getOpenAIModel(),
    label: "OpenAI",
    keyVar: "OPENAI_API_KEY",
    modelVar: "OPENAI_MODEL",
    configured: Boolean(process.env.OPENAI_API_KEY),
  };
}

/**
 * OpenRouter takes `max_tokens`; OpenAI's newer models require
 * `max_completion_tokens`.
 */
export function maxTokensParam(provider: ChatProvider, tokens: number) {
  return provider === "openrouter"
    ? { max_tokens: tokens }
    : { max_completion_tokens: tokens };
}
