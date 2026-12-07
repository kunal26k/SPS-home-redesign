# SPS Home redesign

A Hallmark full redesign of the Sharda Public School (Almora) Home page. Static HTML and CSS, no build step.

## Preview

```
python3 -m http.server
```

Then open http://localhost:8000/index.html. Serve it over http: the Hairline lockers figure is an ES module and does not load from `file://` (the page still works without it).

## Files

- `index.html`, `styles.css` (the Hallmark stamp, waivers and critique are the first lines), `tokens.css`, `base.css`, `main.js` (nav menu, news accordion).
- `photos/`, `assets/`: only the owner's photographs and crest the page uses. `before/` is a local reference copy of the old site and is git-ignored.
- `vendor/hairline.js`: Hairline 0.5.1, one figure (`lockers`) beside the admission steps.

## Decisions

- Genre editorial, shape Photographic, hero Poster (swapped from the dealt Corridor), floating pill nav, statement footer.
- Brand kept: SPS green `#1b4d30`, the crest. Paper is warm sand, Alegreya for display, Figtree for body.
- Every fact, name, date, figure and quote is the owner's. Only lines a Hallmark copy gate names were reworded (dashes, "world-class", eyebrows, middle dots, "Read More", "All rights reserved").
- Links to other pages point to https://kunal26k.github.io/SPS/ because this repo holds Home only.

## Credits

Built with the Hallmark design skill, Hairline (@lucasmarkes/hairline, MIT, `vendor/hairline.LICENSE`) and the unslop audit by Damir Sokolovsky (CC BY 4.0).
