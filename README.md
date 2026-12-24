# SPS Home redesign

A Hallmark full redesign of the Sharda Public School (Almora) Home page. Static HTML and CSS. The pages are built from templates and content files by a small script with no dependencies.

## How it works

- Edit the pages in `templates/` (shared header and footer in `templates/partials/`). There are no html pages at the repository root any more; `dist/` is generated and not committed.
- The words, photos and links are JSON in `content/`: one file per page in `content/pages/`, the menu and footer in `content/site.json`, the event albums in `content/albums.json`.
- Admins edit the content in the portal at https://kunal26k.github.io/SPS-home-redesign/admin/. Saves go to the `preview` branch (shown at `/preview/`, compared at `/compare/`); "Apply to live" merges it into `main`.
- A push to `main` or `preview` runs the `site` workflow, which builds and publishes to `gh-pages`. Do not push to `gh-pages` by hand: the next build replaces it.
- The portal's forms come from `scripts/schema.json`. After changing it (for example to add a field to a template), run `node scripts/gen-pages-yml.mjs` and `node scripts/check-pages-yml.mjs`, and commit `.pages.yml`.

## Preview

```
node scripts/build.mjs
python3 -m http.server -d dist
```

Then open http://localhost:8000/index.html. Serve it over http: the Hairline lockers figure is an ES module and does not load from `file://` (the page still works without it).

## Optimizing photos and videos

Nothing needs doing by hand.

- In the portal, a photo is made smaller on the admin's device before it is uploaded (`cms/admin/optimize.js`): at most 2000 px on the long edge, JPEG, camera details and location removed. Transparent PNGs stay PNG; SVG and GIF are left alone.
- A new banner video (MP4 or MOV, up to 45 MB) is converted after saving by `scripts/process-videos.mjs` (needs ffmpeg): first 20 seconds, no sound, 1920 and 1280 versions and a still picture. If it cannot be converted, the present video stays and everything else is still published.
- At publishing, `scripts/optimize-images.mjs` writes WebP copies of every page image in several widths into `dist/opt/` and adds them as `srcset`. The originals stay. It needs sharp (`SHARP_DIR`); without it the step is skipped. Finished copies are cached in `OPT_CACHE`, outside the repository.
- A new `<img>` in a template needs a `sizes` attribute saying how wide it is shown, or it gets no smaller copies.

To try the publishing step locally:

```
npm install --prefix /tmp/sharp sharp@0.35.5
node scripts/build.mjs && SHARP_DIR=/tmp/sharp node scripts/optimize-images.mjs dist
```

## Files

- `templates/index.html`, `styles.css` (the Hallmark stamp, waivers and critique are the first lines), `tokens.css`, `base.css`, `main.js` (nav menu, news accordion).
- `photos/`, `assets/`: the owner's photographs and crest. Uploads from the portal go to `photos/` and `uploads/`. `before/` is a local reference copy of the old site and is git-ignored.
- `vendor/hairline.js`: Hairline 0.5.1, one figure (`lockers`) beside the admission steps.

## Decisions

- Genre editorial, shape Photographic, hero Poster (swapped from the dealt Corridor), floating pill nav, statement footer.
- Brand kept: SPS green `#1b4d30`, the crest. Paper is warm sand, Alegreya for display, Figtree for body.
- Every fact, name, date, figure and quote is the owner's. Only lines a Hallmark copy gate names were reworded (dashes, "world-class", eyebrows, middle dots, "Read More", "All rights reserved").

## Credits

Built with the Hallmark design skill, Hairline (@lucasmarkes/hairline, MIT, `vendor/hairline.LICENSE`) and the unslop audit by Damir Sokolovsky (CC BY 4.0).
