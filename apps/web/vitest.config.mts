import { defineConfig } from "vitest/config";

export default defineConfig({
  // Resolves the `@/` alias declared in tsconfig.json.
  resolve: { tsconfigPaths: true },
  test: {
    root: "./",
    // Component specs (`.spec.tsx`) opt into jsdom with a `@vitest-environment jsdom` docblock (T-762).
    include: ["**/*.spec.{ts,tsx}"],
    exclude: ["node_modules/**", ".next/**"],
    setupFiles: ["./lib/testing/flush-timers.ts"],
  },
});
