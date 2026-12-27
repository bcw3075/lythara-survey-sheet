# Local tests for encounter maps

Renders `scripts/encounter.mjs` in headless Chromium (Playwright), outside Foundry.

- `data/` (git-ignored) holds sheet exports from `api.exportSheet(scene)` as `sheetA.json`, `sheetB.json`, … plus `spots.json` (named test spots). Exports contain the world's pins, so they never go in this public repo. Point `TEST_DATA` elsewhere if you keep them outside.
- `node render.js '<jobs JSON>' [outDir]` renders jobs (see the header of render.js).
- `node find.js sheetA.json` lists solid spots of each terrain type.
- `node read.js` checks `readPlan` (what `api.readEncounterMap` returns) on every spot in `spots.json`.
- `node land.mjs` checks `readLand` on the same spots; `node sheet.mjs` records how both sheets are drawn: nothing grows on a line or number, no number is cut, and a sheet's edge beside a number changes no plant.
- `node flow.mjs` checks the small streams on a made-up world (no data needed): downhill to the sea, the same in every frame, joined to the GM's creek, unmoved by Extend.
- `node unit.mjs [part of a name]`, `node party.mjs` and `node explore.js` need none of that data: `world.mjs` is a made-up world and `standin.mjs` a small stand-in for Foundry. The stand-in proves this module's logic, not Foundry's behaviour.
- `node sheets.mjs` draws sheets and uses the window in Chromium on that stand-in (`sheets-page.mjs`, the checks in `sheets-tests.mjs`): pins dragged meanwhile, sheets that fail, refused uploads, no memory, the map key, a picture saved smaller than its scene. `REPO=<folder>` runs it on another copy, to see a check fail on an older version.
- `PIXI_JS=<pixi.js 7's dist/pixi.js> node pins.mjs` opens journal pages on a stand-in map (`pins-page.html`) with real PIXI: which pin is marked, when the map moves, when it must not. It also spreads a made-up crowd of seven pins on a sheet.
- `python3 contact.py seasons 0.02,0.55` and `python3 contact.py slider rocks` build contact sheets in `out/`.

Look at every contact sheet scaled down and a close crop before calling a visual change done.
