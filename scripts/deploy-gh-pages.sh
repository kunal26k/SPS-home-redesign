#!/usr/bin/env bash
# Publishes a built site to the gh-pages branch.
#
#   scripts/deploy-gh-pages.sh <main|preview> <built-dir>
#
#   main    -> replaces everything at the root of gh-pages EXCEPT .git and preview/ (the live site)
#   preview -> replaces only preview/ (https://<host>/SPS-home-redesign/preview/)
#
# Run from inside the checkout. Commits as github-actions[bot]; skips the commit when nothing changed.
# Optional environment (used by the local test, not needed in the workflow):
#   DEPLOY_REMOTE   remote that holds gh-pages (default: origin)
#   DEPLOY_NO_PUSH  set to 1 to commit locally but not push
set -euo pipefail

branch="${1:?usage: deploy-gh-pages.sh <main|preview> <built-dir>}"
dist="${2:?usage: deploy-gh-pages.sh <main|preview> <built-dir>}"
remote="${DEPLOY_REMOTE:-origin}"

case "$branch" in main | preview) ;; *) echo "deploy: branch must be main or preview, got '$branch'" >&2; exit 2 ;; esac
[ -d "$dist" ] || { echo "deploy: $dist is not a directory" >&2; exit 2; }
[ -f "$dist/index.html" ] || { echo "deploy: $dist/index.html missing; refusing to publish an empty site" >&2; exit 2; }
dist="$(cd "$dist" && pwd)"

sha="$(git rev-parse --short HEAD)"
work="$(mktemp -d)"
trap 'git worktree remove --force "$work" >/dev/null 2>&1 || true; rm -rf "$work"' EXIT

if git ls-remote --exit-code --heads "$remote" gh-pages >/dev/null 2>&1; then
  git fetch --quiet "$remote" gh-pages
  git worktree add --quiet --force -B gh-pages "$work" FETCH_HEAD
else
  echo "deploy: no gh-pages branch on $remote yet, creating it"
  git worktree add --quiet --force --detach "$work"
  git -C "$work" checkout --quiet --orphan gh-pages
  git -C "$work" rm -rfq . || true
fi

if [ "$branch" = "main" ]; then
  find "$work" -mindepth 1 -maxdepth 1 ! -name .git ! -name preview -exec rm -rf {} +
  cp -a "$dist"/. "$work"/
else
  rm -rf "$work/preview"
  mkdir -p "$work/preview"
  cp -a "$dist"/. "$work/preview"/
fi
touch "$work/.nojekyll"

git -C "$work" add -A
if git -C "$work" diff --cached --quiet; then
  echo "deploy($branch): nothing changed, no commit"
  exit 0
fi
git -C "$work" -c user.name="github-actions[bot]" -c user.email="41898282+github-actions[bot]@users.noreply.github.com" \
  commit --quiet -m "deploy($branch): $sha"
echo "deploy($branch): committed $(git -C "$work" rev-parse --short HEAD)"
if [ "${DEPLOY_NO_PUSH:-}" = "1" ]; then
  echo "deploy: DEPLOY_NO_PUSH=1, not pushing"
else
  git -C "$work" push "$remote" HEAD:gh-pages
fi
