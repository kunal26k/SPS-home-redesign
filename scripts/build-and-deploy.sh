#!/usr/bin/env bash
# Builds the website from the current checkout and publishes it to gh-pages.
#
#   scripts/build-and-deploy.sh <main|preview>
#
# Run from the checkout root. Steps:
#   1. node scripts/build.mjs            -> dist/  (main also gets the portal in admin/ and compare/)
#   2. node scripts/optimize-images.mjs dist   right-sized WebP versions for visitors (needs SHARP_DIR;
#                                           skipped without it; OPT_CACHE keeps the finished versions)
#   3. stamp every html page with <meta name="sps-build" content="<git sha of HEAD>">
#      (the compare page and the portal read it to tell whether the deployed site is up to date)
#   4. preview: add <meta name="robots" content="noindex"> to every html page
#   5. scripts/deploy-gh-pages.sh <branch> dist
#
# DEPLOY_NO_PUSH / DEPLOY_REMOTE are passed through to deploy-gh-pages.sh.
set -euo pipefail

branch="${1:?usage: build-and-deploy.sh <main|preview>}"
case "$branch" in main | preview) ;; *) echo "build-and-deploy: branch must be main or preview, got '$branch'" >&2; exit 2 ;; esac

cd "$(dirname "$0")/.."
sha="$(git rev-parse HEAD)"

if [ "$branch" = "main" ]; then
  # The portal's YAML reader is scripts/lib/pages-yml.mjs, copied into admin/; it must not import anything.
  if grep -Eq '^[[:space:]]*import[[:space:]]|require\(' scripts/lib/pages-yml.mjs; then
    echo "build-and-deploy: scripts/lib/pages-yml.mjs must not import anything (it also runs in the browser)" >&2; exit 1
  fi
  node scripts/build.mjs --live
  for f in compare/index.html admin/index.html; do
    grep -q 'name="robots" content="noindex"' "dist/$f" || { echo "build-and-deploy: $f lacks noindex" >&2; exit 1; }
  done
else
  node scripts/build.mjs
fi

if [ -n "${SHARP_DIR:-}" ]; then
  node scripts/optimize-images.mjs dist
else
  echo "build-and-deploy: SHARP_DIR is not set, skipping image optimizing; the site is published as it is now."
fi

# Stamp the build. SPS_BUILD_SHA is substituted by perl from the environment.
SPS_BUILD_SHA="$sha" find dist -name '*.html' -exec perl -pi -e 's|<head>|<head><meta name="sps-build" content="$ENV{SPS_BUILD_SHA}">|' {} +
if [ -n "$(grep -rL "name=\"sps-build\" content=\"$sha\"" --include='*.html' dist)" ]; then
  echo "build-and-deploy: some html pages have no <head> to stamp:" >&2
  grep -rL "name=\"sps-build\" content=\"$sha\"" --include='*.html' dist >&2
  exit 1
fi

if [ "$branch" = "preview" ]; then
  find dist -name '*.html' -exec perl -pi -e 's|<head>|<head><meta name="robots" content="noindex">|' {} +
  if [ -n "$(grep -rL 'name="robots" content="noindex"' --include='*.html' dist)" ]; then
    echo "build-and-deploy: some preview pages lack the noindex tag:" >&2
    grep -rL 'name="robots" content="noindex"' --include='*.html' dist >&2
    exit 1
  fi
fi

scripts/deploy-gh-pages.sh "$branch" dist
