import { defineConfig } from "vitest/config";

export default defineConfig({
  // Resolves the `@/` alias declared in tsconfig.json.
  resolve: { tsconfigPaths: true },
  test: {
    root: "./",
    include: ["**/*.spec.ts"],
    exclude: ["node_modules/**", ".next/**"],
  },
});
