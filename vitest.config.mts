import { defineConfig } from "vitest/config";
import { loadEnv } from "vite";
import { fileURLToPath } from "url";
import path from "path";

export default defineConfig(({ mode }) => {
  // Only the browser location is taken from .env files; tests never call AI providers.
  const env = loadEnv(mode, process.cwd(), "");
  return {
    resolve: { alias: { "@": path.dirname(fileURLToPath(import.meta.url)) } },
    test: {
      include: ["tests/**/*.test.ts"],
      testTimeout: 120_000,
      hookTimeout: 120_000,
      env: {
        ...(env.PUPPETEER_EXECUTABLE_PATH ? { PUPPETEER_EXECUTABLE_PATH: env.PUPPETEER_EXECUTABLE_PATH } : {}),
        ...(env.CHROME_PATH ? { CHROME_PATH: env.CHROME_PATH } : {}),
      },
    },
  };
});
