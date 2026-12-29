import { defineConfig } from "vitest/config";
export default defineConfig({ test: { globalSetup: "tests/e2e/build.ts", include: ["tests/e2e/**/*.test.ts"], /* Each file has its own browser and server; more at once and they wait for each other. */ maxWorkers: 3, testTimeout: 40_000, hookTimeout: 40_000 } });
