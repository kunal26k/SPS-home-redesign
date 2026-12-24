#!/usr/bin/env bash
# Gets the content in the checkout ready to build, and commits what it changed.
#
#   scripts/prepare-content.sh <branch> [extra-branch...]
#
# Run from a checkout (Node 20; nothing to install). Steps:
#   1. node scripts/process-photos.mjs       (needs SHARP_DIR; skipped when PREPARE_SKIP_PHOTOS=1)
#   2. node scripts/process-videos.mjs       makes a newly uploaded banner video smaller (needs ffmpeg
#                                            only then; in CI it is installed here when missing)
#   3. node scripts/fill-empty-fields.mjs    puts back keys Pages CMS deletes on save (empty strings)
#   4. if the tree changed: commit as github-actions[bot] ("chore(cms): process uploads and restore
#      empty fields") and push HEAD to <branch> and to every extra branch
#   5. check .pages.yml is up to date: gen-pages-yml + git diff --exit-code + check-pages-yml
#
# Optional environment: PREPARE_REMOTE (default origin), PREPARE_NO_PUSH=1 (commit, do not push),
# PREPARE_SKIP_PHOTOS=1 (local tests without sharp).
set -euo pipefail

branch="${1:?usage: prepare-content.sh <branch> [extra-branch...]}"
shift
remote="${PREPARE_REMOTE:-origin}"

cd "$(dirname "$0")/.."

if [ "${PREPARE_SKIP_PHOTOS:-}" = "1" ]; then
  echo "prepare-content: PREPARE_SKIP_PHOTOS=1, skipping photo processing"
else
  node scripts/process-photos.mjs
fi
# Here and not in the workflows, so that every caller gets it, and only when a video is waiting.
if [ -n "${CI:-}" ] && [ "$(node scripts/process-videos.mjs --waiting)" = "yes" ] && ! { command -v ffmpeg && command -v ffprobe; } >/dev/null; then
  { sudo apt-get update -qq && sudo apt-get install -y -qq --no-install-recommends ffmpeg; } || echo "::warning::ffmpeg could not be installed"
fi
# A video that cannot be converted must not hold up other content: the present one stays, and the new one
# stays listed in the portal and is tried again on the next run.
node scripts/process-videos.mjs || echo "::warning::The new banner video could not be converted, so the present one stays."
node scripts/fill-empty-fields.mjs

if [ -n "$(git status --porcelain)" ]; then
  git config user.name "github-actions[bot]"
  git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
  git add -A
  git commit -m "chore(cms): process uploads and restore empty fields"
  if [ "${PREPARE_NO_PUSH:-}" = "1" ]; then
    echo "prepare-content: PREPARE_NO_PUSH=1, not pushing"
  else
    for b in "$branch" "$@"; do
      git push "$remote" "HEAD:$b"
    done
  fi
else
  echo "prepare-content: no content changes."
fi

node scripts/gen-pages-yml.mjs
git diff --exit-code .pages.yml
node scripts/check-pages-yml.mjs
