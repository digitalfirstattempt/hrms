set -e
cd /Users/kamal.swami/Documents/Projects/hrms
b=$1
if git merge --no-ff --no-edit -m "merge: $b" $b >/tmp/m.log 2>&1; then echo "$b ok"; exit 0; fi
U=$(git diff --name-only --diff-filter=U); echo "conflicts: $U"
F=docs/HRMS_Dev_Tracker.xlsx
for u in $U; do case $u in
  TODO.md|docs/decisions.md|docs/history/*.md|docs/architecture.md|docs/data-model.md|*CLAUDE.md|docs/tenant-audit.md|docs/guides/*|docs/design-system.md) python3 -I /Users/kamal.swami/Documents/Projects/hrms/.claude/merge-tools/union.py $u; git add $u;;
  $F) git show :1:$F>/tmp/b.xlsx; git show :2:$F>/tmp/o.xlsx; git show :3:$F>/tmp/t.xlsx; python3 /Users/kamal.swami/Documents/Projects/hrms/.claude/merge-tools/xlsxmerge.py /tmp/b.xlsx /tmp/o.xlsx /tmp/t.xlsx $F; git add $F;;
  apps/web/lib/api/schema.ts|apps/api/openapi.json) git checkout --ours $u; git add $u;;
  *) echo "MANUAL: $u";;
esac; done
git diff --name-only --diff-filter=U | grep . && exit 2
git commit -q --no-edit && echo "$b merged after union"
