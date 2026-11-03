import { defineConfig } from "vitest/config";

export default defineConfig({
  // Resolves the `@/` alias declared in tsconfig.json.
  resolve: { tsconfigPaths: true },
  test: {
    root: "./",
    include: ["**/*.spec.ts"],
    exclude: ["node_modules/**", ".next/**"],
    // Logic only (.ts). Pages and components are .tsx and the `queries.ts`
    // hook wrappers are thin glue over the generated client; the Playwright
    // smoke suite covers them.
    coverage: {
      include: ["**/*.ts"],
      exclude: [
        "**/*.spec.ts",
        "**/*.d.ts",
        "**/queries.ts",
        "**/*-queries.ts",
        ".next/**",
        "lib/api/schema.ts",
        "tests/**",
        "e2e/**",
        "*.config.*",
      ],
      thresholds: { statements: 90, branches: 90, functions: 90, lines: 90 },
    },
  },
});
