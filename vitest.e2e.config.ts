import { defineConfig } from "vitest/config";
export default defineConfig({ test: { include: ["tests/e2e/**/*.test.ts"], fileParallelism: false, testTimeout: 90_000, hookTimeout: 120_000 } });
