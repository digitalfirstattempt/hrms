#!/usr/bin/env bash
# Publishes the code of the committed `main` to the public GitHub repo as one snapshot commit: no `docs/`, no Markdown file,
# no history, and no personal name (the commit is authored by the GitHub account's no-reply address).
# The full history stays only in this checkout. Never `git push` main from here: the push URL of `origin` is disabled on purpose.
#
#   bash scripts/publish-public.sh          # adds one commit to the public repo (the first run creates its only commit)
#   bash scripts/publish-public.sh --dry    # builds the commit in a temp folder and shows what it holds, pushes nothing
set -euo pipefail

REPO="$(git -C "$(dirname "$0")/.." rev-parse --show-toplevel)"
PUBLIC_URL="https://github.com/digitalfirstattempt/hrms.git"
ACCOUNT="digitalfirstattempt"
AUTHOR_NAME="digitalfirstattempt"
AUTHOR_EMAIL="109072925+digitalfirstattempt@users.noreply.github.com"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# The public repo's last snapshot, or an empty repo on the first run.
if git ls-remote --exit-code "$PUBLIC_URL" refs/heads/main >/dev/null 2>&1; then
  git clone --quiet --depth 1 --branch main "$PUBLIC_URL" "$work"
  git -C "$work" rm -r -q --cached . >/dev/null
  find "$work" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
  message="Update $(date -u +%Y-%m-%d)"
else
  git init --quiet -b main "$work"
  message="First Attempt HRMS"
fi

git -C "$REPO" archive main | tar -x -C "$work"
rm -rf "$work/docs"
find "$work" -name '*.md' -type f -not -path "$work/.git/*" -delete

cd "$work"
git add -A
left="$(git ls-files docs '*.md' | head -5)"
if [ -n "$left" ]; then
  echo "Refusing to publish: these paths are still in the snapshot:" >&2
  echo "$left" >&2
  exit 1
fi
if git diff --cached --quiet; then
  echo "Nothing new to publish."
  exit 0
fi
GIT_AUTHOR_NAME="$AUTHOR_NAME" GIT_AUTHOR_EMAIL="$AUTHOR_EMAIL" GIT_COMMITTER_NAME="$AUTHOR_NAME" GIT_COMMITTER_EMAIL="$AUTHOR_EMAIL" \
  git commit --quiet -m "$message"
echo "Snapshot: $(git ls-files | wc -l | tr -d ' ') files, commit $(git rev-parse --short HEAD), author $(git log -1 --format='%an <%ae>')"

if [ "${1:-}" = "--dry" ]; then
  echo "Dry run: nothing pushed."
  exit 0
fi
GH_TOKEN="$(gh auth token --user "$ACCOUNT")" git -c credential.helper= -c credential.helper='!gh auth git-credential' \
  push "$PUBLIC_URL" main:main
