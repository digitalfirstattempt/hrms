import { defineConfig } from 'vitest/config';
import tsconfigPaths from 'vite-tsconfig-paths';

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // Opt-in (T-024): only active with `--coverage` (`pnpm test:e2e:cov`), so a plain run is unchanged.
    coverage: {
      provider: 'v8',
      include: ['src/common/data-scope.ts'],
      reporter: ['text'],
    },
  },
});
