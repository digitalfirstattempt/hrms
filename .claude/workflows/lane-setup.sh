#!/usr/bin/env bash
# One-command lane setup for an HRMS worktree (run from the worktree root).
# Usage: bash /Users/kamal.swami/Documents/Projects/hrms/.claude/workflows/lane-setup.sh <db> <template> <lane>
# Replaces `pnpm install` (8+ min under load) with APFS clones of main's node_modules (~30 s).
set -euo pipefail
REPO=/Users/kamal.swami/Documents/Projects/hrms
PG=postgresql://hrms:hrms@localhost:5433
DB=$1; TPL=$2; LANE=$3
WT=$(pwd)
[ "$WT" = "$REPO" ] && { echo "run inside a worktree, not main"; exit 1; }

# env
cp "$REPO/.env" .env
API=$((4120 + LANE)); WEB=$((3120 + LANE))
sed -i '' -e "s#^DATABASE_URL=.*#DATABASE_URL=$PG/$DB#" -e "s#^API_PORT=.*#API_PORT=$API#" \
  -e "s#^WEB_ORIGIN=.*#WEB_ORIGIN=http://localhost:$WEB#" .env
grep -q '^NEXT_PUBLIC_API_URL=' .env && sed -i '' "s#^NEXT_PUBLIC_API_URL=.*#NEXT_PUBLIC_API_URL=http://localhost:$API/api/v1#" .env \
  || echo "NEXT_PUBLIC_API_URL=http://localhost:$API/api/v1" >> .env

# deps: clone main's installed trees (copy-on-write, relative pnpm symlinks stay valid)
for d in node_modules apps/api/node_modules apps/web/node_modules packages/shared/node_modules; do
  if [ -d "$REPO/$d" ] && [ ! -e "$d" ]; then cp -cR "$REPO/$d" "$d"; fi
done
if ! cmp -s "$REPO/pnpm-lock.yaml" pnpm-lock.yaml; then
  echo "lockfile differs from main: running pnpm install --offline"; pnpm install --offline --frozen-lockfile
fi

# database from template
for i in 1 2 3 4 5 6; do
  if psql "$PG/postgres" -qc "CREATE DATABASE $DB TEMPLATE $TPL" 2>/tmp/lane-$DB.err; then break; fi
  grep -q "already exists" /tmp/lane-$DB.err && break
  sleep 5
done

export TURBO_CACHE_DIR=$REPO/.turbo/cache
pnpm db:generate >/dev/null
pnpm --filter @fa/shared build >/dev/null
pnpm --filter @fa/api exec prisma migrate deploy | tail -1
echo "lane ready: db=$DB api=$API web=$WEB"
