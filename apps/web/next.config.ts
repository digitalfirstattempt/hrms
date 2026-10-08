import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { NextConfig } from "next";

// Env vars live in the repo-root `.env` (one file for every package). Next.js only reads
// `apps/web/.env`, so load the root file here. Variables already set in the environment win.
const rootEnv = resolve(import.meta.dirname, "../../.env");
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const nextConfig: NextConfig = {};

export default nextConfig;
