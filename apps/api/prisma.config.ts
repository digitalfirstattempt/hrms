import { existsSync } from 'node:fs';
import { defineConfig, env } from 'prisma/config';

// Single .env lives at the repo root.
for (const f of ['.env', '../../.env']) if (existsSync(f)) process.loadEnvFile(f);

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: env('DATABASE_URL') },
});
