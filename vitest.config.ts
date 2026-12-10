import { defineConfig } from "vitest/config";

// The root suite is the hub's alone; market/ and account/ run their own (npm test in each).
export default defineConfig({ test: { include: ["test/**/*.test.ts"] } });
