#!/usr/bin/env bash
# Brings the preview branch up to date with main after main changed.
#
#   scripts/sync-preview.sh <main-sha>
#
# Run from a checkout that has the remote (default origin). Fetches preview, checks it out, and merges
# <main-sha> into it. Writes "changed=true|false" to $GITHUB_OUTPUT when set.
#   - there is no preview branch yet     -> creates it at <main-sha>, changed=true
#   - preview already contains main  -> logs, changed=false, exit 0
#   - merge conflicts                -> aborts the merge, restores the checkout, exit 1 with ::error::
#   - otherwise                      -> merge commit pushed to preview, changed=true
# Optional environment: SYNC_REMOTE (default origin), SYNC_NO_PUSH=1 (merge locally, do not push).
set -euo pipefail

main_sha="${1:?usage: sync-preview.sh <main-sha>}"
remote="${SYNC_REMOTE:-origin}"
out() { [ -n "${GITHUB_OUTPUT:-}" ] && echo "$1" >> "$GITHUB_OUTPUT" || true; }

git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"

if ! git ls-remote --exit-code --heads "$remote" preview >/dev/null 2>&1; then
  echo "sync-preview: no preview branch on $remote; creating it from ${main_sha:0:7}"
  git checkout --quiet -B preview "$main_sha"
  if [ "${SYNC_NO_PUSH:-}" = "1" ]; then
    echo "sync-preview: SYNC_NO_PUSH=1, not pushing"
  else
    git push --quiet "$remote" preview
  fi
  out "changed=true"
  exit 0
fi
git fetch --quiet "$remote" preview
git checkout --quiet -B preview "$remote/preview"

if git merge-base --is-ancestor "$main_sha" HEAD; then
  echo "sync-preview: preview already contains ${main_sha:0:7}; nothing to do"
  out "changed=false"
  exit 0
fi

if ! git merge --no-edit "$main_sha" -m "chore: sync preview with main (${main_sha:0:7})"; then
  git merge --abort || true
  echo "::error::Live is deployed, but preview could not be synced with main because the merge conflicts. Merge main into preview by hand, then push preview."
  exit 1
fi

if [ "${SYNC_NO_PUSH:-}" = "1" ]; then
  echo "sync-preview: SYNC_NO_PUSH=1, not pushing"
else
  git push --quiet "$remote" preview
fi
echo "sync-preview: preview now at $(git rev-parse --short HEAD)"
out "changed=true"
