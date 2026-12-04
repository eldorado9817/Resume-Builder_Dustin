import { defineConfig } from "vitest/config";
import { fileURLToPath } from "url";
import path from "path";

/** Benchmarks read local, gitignored data (.cache/benchmark, data/resume-profile.json). */
export default defineConfig({
  resolve: { alias: { "@": path.dirname(fileURLToPath(import.meta.url)) } },
  test: { include: ["benchmarks/**/*.bench.test.ts"], testTimeout: 120_000 },
});
