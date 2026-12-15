import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    clearMocks: true,
    restoreMocks: true,
    // Keep CI worker fan-out bounded: large hosted Windows runners can report
    // very high CPU counts, which otherwise starts one worker per test file
    // and starves SQLite/certificate setup hooks into flaky timeouts.
    maxWorkers: 4
  }
});
