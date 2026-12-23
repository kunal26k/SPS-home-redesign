#!/usr/bin/env bash
# Publishes the preview branch's changes to main ("Apply").
#
#   scripts/apply-preview.sh
#
# Run from a checkout of main. Fetches, and if origin/preview has commits that main lacks, merges it into
# main with a merge commit, pushes main, then pushes the same commit to preview (fast-forward, so both
# branches end up identical). Writes "applied=true|false" to $GITHUB_OUTPUT when set.
#   - nothing to apply -> prints "Nothing to apply", applied=false, exit 0
#   - merge conflicts  -> aborts the merge, checkout left clean, exit 1 with ::error::
# Optional environment: APPLY_REMOTE (default origin), APPLY_NO_PUSH=1 (merge locally, do not push).
set -euo pipefail

remote="${APPLY_REMOTE:-origin}"
out() { [ -n "${GITHUB_OUTPUT:-}" ] && echo "$1" >> "$GITHUB_OUTPUT" || true; }

[ "$(git rev-parse --abbrev-ref HEAD)" = "main" ] || { echo "::error::apply must run on main"; exit 1; }
git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"

git fetch --quiet "$remote" main preview
git merge --ff-only --quiet "$remote/main" 2>/dev/null || { echo "::error::local main is not at $remote/main"; exit 1; }

if [ "$(git rev-list --count "HEAD..$remote/preview")" = "0" ]; then
  echo "Nothing to apply: preview has no changes that main lacks."
  out "applied=false"
  exit 0
fi

# Preview may differ only by bookkeeping merges (sync commits) that change no files: nothing to publish.
if git diff --quiet "$(git merge-base HEAD "$remote/preview")" "$remote/preview"; then
  echo "Nothing to apply: preview adds no file changes beyond main."
  out "applied=false"
  exit 0
fi

echo "Applying $(git rev-list --count "HEAD..$remote/preview") commit(s) from preview:"
git log --format='  %h %s (%an)' "HEAD..$remote/preview"

if ! git merge --no-ff "$remote/preview" -m "apply: publish CMS changes from preview"; then
  git merge --abort || true
  echo "::error::Could not apply: preview and main conflict. Nothing was published. Merge main into preview by hand and fix the conflicts, then run Apply again."
  exit 1
fi

if [ "${APPLY_NO_PUSH:-}" = "1" ]; then
  echo "apply: APPLY_NO_PUSH=1, not pushing"
else
  git push --quiet "$remote" HEAD:main
  git push --quiet "$remote" HEAD:preview
fi
echo "apply: main and preview are now at $(git rev-parse --short HEAD)"
out "applied=true"
