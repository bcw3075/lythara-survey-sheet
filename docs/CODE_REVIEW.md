# Code review of the Survey Sheet module (2026-12-11)

Rhea, 2026-12-11: "look for bugs, poorly written code, ways to improve each project... Make these notes that the projects can see and act on." This file is that review for this module.

**How to use this file.** It is a working list, not a release record. Each finding has an id (SS-1, SS-2...), a severity, where it is, what is wrong, why it matters, a suggested fix, and how it was checked. Nothing here has been fixed: the review changed no code and no other file. When a thread fixes a finding, it changes that finding's **Status** line in place (for example `fixed in 0.14.1`). Line numbers are those of version 0.14.0; search for the quoted code if they have moved.

**State reviewed:** `main` at `d0b2d68`, version 0.14.0, in a cloud sandbox with Node 22. Nothing on a Foundry server or in any world was touched or read, so nothing here was seen live.

**How it was done.** One reviewer read every tracked file line by line: the seven scripts (2,828 lines), the stylesheet, the manifest, the tools, the test harness, the README and `docs/DEVELOPING.md`. Each finding was then checked against the code. The "Checked" line says which of these it is:

- **proved**: a small Node script against the real module files shows it (the scripts were throwaway and are not in the repo; each finding says what was run);
- **read**: the cited lines were read and the fault is plain from the code;
- **to check live**: the code path is real, but whether it bites depends on Foundry, PF2e or the world's own setup, which this review could not see.

**Security and privacy notes are kept privately.** Notes about what a player's client can read or call are not in this public file. They are in the private plan repo; its docs index names the file. A thread fixing things from this list should read that file too.

## The short list

| Id | Severity | What |
|---|---|---|
| SS-1 | Medium | Pasted paint data with a row that has no colon is saved, and then no sheet or encounter map can be drawn |
| SS-2 | Medium | The notes reader gets ordinary phrases wrong: one feature per phrase, a flow direction read as a place, a stray angle |
| SS-3 | Medium | Three of the four encounter drawing styles crash, and the default style is one of them; about 160 lines are dead |
| SS-4 | Medium | The land fingerprint, the guard for land parity, misses a one-cell change and every height change |
| SS-5 | Medium | Every push to `main` is a release, and nothing checks it first |
| SS-6 | Medium | The tests need a browser and private data, cover no pure logic by themselves, and never read a creek or a road |
| SS-7 | Medium | Two workarounds reach into Foundry's private internals on every client |
| SS-8 | Medium | The survey assumes a whole number of image pixels per mile and an unscaled map image, and checks neither |
| SS-9 | Low | A sheet or encounter map that fails to draw leaves an empty scene behind, and the sheet's name then blocks a retry |
| SS-10 | Low | Every sheet's flags carry a copy of the whole world's paint and lines |
| SS-11 | Low | Pin layout redoes heavy work on every frame of a pan or zoom |
| SS-12 | Low | Party placement does not see trunks, boulders, standing stones or cave rock, and places fewer members without saying so |
| SS-13 | Low | The "already running" guard has gaps: two encounter dialogs, Extend, Back to the overland, Link sheets |
| SS-14 | Low | The navigation-bar setting runs its tidy-up on every client, players included |
| SS-15 | Low | Dragging a pin: no error catch, a moved village does not redraw the land, and two quick drags can lose one |
| SS-16 | Low | Flowers are drawn on snow and in deep winter |
| SS-17 | Low | The map read takes about 4 seconds at 120×120 beside a creek, and every draw pays for it |
| SS-18 | Low | A 120×120 forest map makes about 3,600 to 4,300 trunk wall segments |
| SS-19 | Low | Encounter maps, their image files and the exploration bookkeeping only ever grow |
| SS-20 | Low | Exploration: two writers can overwrite each other's store, and the two-minute read hides its errors |
| SS-21 | Low | Small gaps in the pure decoders and line code |
| SS-22 | Low | Map images hosted off the Foundry server would break the survey and the click-to-place read |
| SS-23 | Low | Dead code and leftovers |
| SS-24 | Low | The same code and the same lists in two places |
| SS-25 | Low | Forty lines are over 300 characters; the longest is 710 |
| SS-26 | Low | Docs and names out of step with the code |
| SS-27 | Low | Constants that belong to one world are hard-coded in the shared land code |
| SS-28 | Low | What the module leans on in other modules is not listed in one place |
| SS-29 | Idea | Draw encounter maps off the main thread |
| SS-30 | Lead | Four things worth a look that this review could not confirm |

There is no High finding. Nothing found loses saved world data by itself, and the path in play (the "real" style, Fight Here, sheets, gates, the party marker) read as sound.

## Findings

### SS-1 (Medium): pasted paint data with a row that has no colon is saved, and then no sheet or encounter map can be drawn

- **Status:** fixed in 0.16.0 (`cleanPaint` checks every row).
- **Where:** `scripts/main.mjs:43-47` (`cleanPaint`), `scripts/main.mjs:376-383` (`applySheet` saves, then draws), `scripts/land.mjs:46-56` (`decodePaint`), `scripts/encounter.mjs:98` (`planEncounter` builds the same land).
- **What is wrong:** `cleanPaint` only checks that the text is made of digits and `: * , ; -`. `decodePaint` then splits each row on `:` and calls `runs.split(",")`; a row with no colon (for example `5` or `3:1*2*2;7`) makes `runs` undefined and throws `TypeError: Cannot read properties of undefined (reading 'split')`. `applySheet` saves the world data at line 381 before it draws anything.
- **Why it matters:** one damaged paste leaves bad paint in the world setting. From then on every sheet redraw and every new encounter map throws that TypeError (both build land from the same paint) until good data is pasted over it. The message the GM sees names no cause.
- **Suggested fix:** in `decodePaint`, skip a row without a colon or with a row number that isn't a whole number, and require a whole-number run length. In `cleanPaint`, reject text that `decodePaint` can't read, with the existing "painted terrain data is damaged" message. In `applySheet`, check everything (and build the land once) before `saveWorld`.
- **Checked:** proved (`decodePaint("5")` and `decodePaint("3:1*2*2;7")` throw; `decodePaint("3:1*2.5*2")` keeps a run of 2.5 cells; `x:1*2*2` gives a row keyed NaN) and read (the regular expression at `main.mjs:45` allows `5`).

### SS-2 (Medium): the notes reader gets ordinary phrases wrong

- **Status:** fixed in 0.16.0 (`tools/test/unit.mjs`).
- **Where:** `scripts/encounter.mjs:46-88` (`FEATURES`, `PLACE_WORDS`, `parseNotes`); the dialog's hint text is at `scripts/main.mjs:530-531`.
- **What is wrong:** five things, each shown by running `parseNotes`:
  1. **One feature per phrase, picked by list order, not by the words.** `Object.keys(FEATURES).find(...)` at line 77 takes the first kind in the table that matches anywhere in the phrase. "a camp by the lake" builds only a lake. "a fallen tree across the creek" builds only a stream. "a dead tree stand near the cave" builds only dead trees. The second feature is dropped without a word in `unknown`.
  2. **A flow direction is read as a place.** "a river running north in the east" is put in the north (`[.5, .2]`), because `/\bnorth/` comes before `/\beast/` in `PLACE_WORDS` and "running north" is not removed before the place lookup (line 79 removes only the facing words).
  3. **A stray angle.** `/east[- ]?west|e-w|.../` at line 83 is not anchored, so "a stone-walled ruin" matches `e-w` inside "ston**e-w**alled" and gets an east-west angle. `n-s` has the same gap.
  4. **A place after a comma is lost.** "a ruined watchtower, north-west" splits at the comma: the ruin goes to the next default spot and "north-west" lands in `unknown`.
  5. **Loose single words.** `\bden\b`, `\btor\b`, `\bspring\b`, `\bdead\b`, `\bstones\b`, `\bledge\b` match in other senses ("the goblin den" is a cave, "a hot spring" a pond, which may be wanted; "dead" in any phrase makes dead trees unless a fire word is there).
- **Why it matters:** this is typed at the table, the map takes about 15 seconds to draw, and a wrong read means a redraw. A dropped feature is silent.
- **Suggested fix:** let a phrase yield every kind it names (or split also on "by", "near", "beside", "across"); pick the place after removing "running <direction>" and "<direction>-<direction>" phrases; anchor `\bn-s\b` and `\be-w\b`; treat a phrase that is only a place word as the place of the feature before it; report a dropped second feature in `unknown`. Then pin the behaviour with a table of phrases and expected results (see SS-6): `parseNotes` is pure and runs in plain Node.
- **Checked:** proved (13 phrases run through `parseNotes`; the five results above are from that run).

### SS-3 (Medium): three of the four encounter drawing styles crash, and the default style is one of them

- **Status:** fixed in 0.16.0 (the old styles are gone).
- **Where:** `scripts/encounter.mjs:427-439` (`ENC_STYLES`: story, painted, tactical), `:440-535` (the old body of `drawEncounter`), `:486` (the line that throws), `:536-584` (`blob`, `conifer`, `traceZero`, used only by the old body).
- **What is wrong:** line 486 uses `sea` and `snowAt`, which exist only inside `drawReal` (lines 620 and 645). Any map with a flower tuft throws `ReferenceError: sea is not defined` in the three older styles. `drawEncounter`'s default is `styleName = "story"` (line 440), so a call without a style crashes on open ground. The module itself always passes `"real"` (`scripts/main.mjs:777`), which returns early at line 441, so play is not affected.
- **Why it matters:** about 160 lines that cannot work sit in the largest file, `ENC_STYLES` is exported as if the styles were usable, and `tools/test/render.js` passes a job's `style` straight through, so a test job without `style: "real"` fails for a reason that has nothing to do with the change under test.
- **Suggested fix:** delete the old styles and their helpers, make `drawEncounter` a thin wrapper over `drawReal` (or export `drawReal` under that name), and drop the `style` field from the test jobs. If the old styles are wanted back, pass the season into them instead.
- **Checked:** proved (each style drawn on the 10 test spots against a stand-in canvas: story, painted and tactical threw on the 5 spots that have flower tufts; "real" drew all 10).

### SS-4 (Medium): the land fingerprint misses a one-cell change and every height change

- **Status:** open.
- **Where:** `scripts/land.mjs:165-169` (`landFingerprint`); used at `scripts/render.mjs:88`; `docs/DEVELOPING.md:24` calls it "the guard that a change didn't alter the land".
- **What is wrong:** it samples terrain every half mile (`+= .5`), and the lattice is an eighth of a mile, so it reads 1 cell in 16. It reads terrain codes only, never heights, wetness or line courses.
- **Why it matters:** this number is how the module and the companion page are shown to agree. A change that moves a single cell, or any change to the height model, leaves it the same. The doc itself records that a sheet "saved before 0.11.3" lacked heights; a guard that can't see heights would not have caught that.
- **Suggested fix:** hash every lattice cell in the frame (step `CELL`), and fold in the height at each cell rounded to a coarse step (10 ft) so float noise can't flip it. A 46-mile sheet is about 135,000 cells, which is quick. Both sides share the code, so the number changes on both at once; note the change in the release so an old saved fingerprint isn't read as a mismatch.
- **Checked:** proved (painting one cell changed the land in 40 of 40 tries and the fingerprint in none of them; a 3×3 patch changed it in all 40) and read (only `land.tAt` is sampled).

### SS-5 (Medium): every push to `main` is a release, and nothing checks it first

- **Status:** open.
- **Where:** `module.json:16-17` (`manifest` and `download` are raw files on `main`), `docs/DEVELOPING.md:97-104` (Releasing), the repo root (no `.modtools.json`, no hook, no CI).
- **What is wrong:** Foundry installs whatever `main` holds at that moment. The release steps are by hand: run `doccheck.py`, bump the version, delete and rebuild the zip, push. Nothing runs the tests, parses the scripts, compares the zip with the source or scans for private words before the push. The history shows the cost once already: commit `b30adc4`, "Fix a syntax error in the 0.11.5 Extend change".
- **Why it matters:** a syntax error in `main.mjs` stops the whole module loading for everyone at the table. A zip that was not rebuilt ships old code under a new version number. There is no tagged release to go back to; the fix is another push.
- **Suggested fix:** put the module on the shared build protocol the other modules use (its gate and pre-push scan), or as a small first step add one script that refuses to pass unless: `node --check` passes for every file in `scripts/`, the plain-Node tests pass (SS-6), `doccheck.py` shows only the known Foundry names, the zip's contents equal the tracked files, and `module.json`'s version is new. Point `download` at a tagged release when the protocol allows it.
- **Checked:** read. At `d0b2d68` the state is good: `node --check` passes for all seven scripts, the zip's 13 files are identical to the source, and `doccheck.py` lists only the 10 core Foundry names the doc quotes on purpose.

### SS-6 (Medium): the tests need a browser and private data, cover no pure logic by themselves, and never read a creek or a road

- **Status:** partly fixed in 0.16.0: `unit.mjs`, `party.mjs` and `explore.js` need no private data; `read.js` still wants a browser and the exports.
- **Where:** `tools/test/read.js`, `tools/test/render.js`, `tools/test/find.js`, `tools/test/page.html`, `tools/test/README.md`.
- **What is wrong:**
  1. `read.js` launches Chromium, but everything it checks (`planEncounter`, `readPlan`, `squareCosts`) is pure and runs in plain Node. In this review's sandbox Playwright was present with no browser installed, so the repo's own test could not run at all; the same checks, copied into a 20-line Node script, passed on all 10 spots.
  2. All tests need the private sheet exports. Without them nothing can be tested.
  3. No test covers `parseNotes`, `decodePaint`/`encodePaint`, `encodeCells`/`decodeCells`, `landFingerprint`, `seasonState`, or the pure helpers inside `main.mjs` (`gateRects`, `costRects`, `entrySquare`, `sunTimes`, `darknessAt`, `cleanPins`, `cleanLines`, `cleanPaint`). The last group can't be imported outside Foundry, because `main.mjs` calls `Hooks.on` as it loads.
  4. None of the 10 known spots has a creek, river or road in its map read (`lines` was empty for all 10), so the line part of `readPlan`, the slowest and most intricate part, is never checked. `read.js`'s `lineOk` test passes on an empty list.
  5. `read.js` checks lengths and ranges but not the shape of the read. `READ_SCHEMA` is a promise to the Encounter Builder (which refuses any other number), and nothing fails locally if a field is renamed without bumping it.
- **Why it matters:** the parts most likely to break quietly (the notes reader, the decoders, the read's shape) are the easiest to test and have no test. The browser need makes even the existing check easy to skip.
- **Suggested fix:** (a) make `read.js` plain Node (`import` the module files; no server, no browser) and keep Chromium for pictures only; (b) add a tiny made-up sheet export to the repo (no private data: a seed, a small slice, one creek, one road) so the tests run anywhere; (c) add table tests for the pure functions; (d) move the pure helpers out of `main.mjs` into a file with no Foundry calls so they can be tested; (e) add one creek spot and one road spot; (f) snapshot the read's key names per `READ_SCHEMA`.
- **Checked:** proved (the browser launch failed with "Executable doesn't exist"; the Node copy of `read.js`'s checks passed 10 of 10; `lines` was 0 in every read) and read.

### SS-7 (Medium): two workarounds reach into Foundry's private internals on every client

- **Status:** open (by design; the risk is at the next Foundry update).
- **Where:** `scripts/main.mjs:996-1002` (the `canvasReady` hook: `canvas.regions._highlights`, `mesh.region`, `doc._object`, `doc._destroyed`), `scripts/main.mjs:1006` (`canvas.fog._updated = false`); explained in `docs/DEVELOPING.md:79-82`.
- **What is wrong:** both lean on names Foundry does not promise. The first destroys region objects and rewrites two private fields of the document; it runs on every client on every scene, not only this module's scenes. The second drops unsaved exploration by setting a private flag. The doc records they were checked on 14.370 only.
- **Why it matters:** when core renames or fixes these, the first becomes a silent no-op (the white patch returns) or, worse, destroys a region object that is now the live one. Nothing would say so.
- **Suggested fix:** keep them, but make them announce themselves: log one console warning when `canvas.regions._highlights` or `canvas.fog._updated` is missing; skip the hook when the core version is newer than the last one checked, until someone re-checks; add both to the list of things to re-test after a Foundry update; and report the double-drawn region to Foundry so the workaround can go.
- **Checked:** read.

### SS-8 (Medium): the survey assumes a whole number of image pixels per mile and an unscaled map image

- **Status:** open.
- **Where:** `scripts/survey.mjs:11` (`P = Math.max(1, Math.round(pxPerMile))`, then cells of `P` × `P` image pixels from pixel 0,0), `scripts/main.mjs:82` and `:88-93` (`surveyWorldMap` stores the unrounded `pxPerMile` and an origin divided by the rounded `P`), `scripts/main.mjs:57-61` (`mapGeometry` converts with the unrounded value).
- **What is wrong:** the survey's cells are `P` image pixels wide, and one cell is taken as one mile. Hexes and the origin are converted with the scene's exact pixels per mile. If `grid.size / grid.distance` is not a whole number (say 100 px for 6 miles, 16.67), the two drift apart by about 2% of the distance from the origin: one mile wrong at 50 miles. The read also starts at the image's own pixel 0,0 at its natural size, so a map image that Foundry scales to the scene, or a scene with a background offset, is read in the wrong place.
- **Why it matters:** the error is silent and grows with distance: a sheet far from the origin would show the forest edge a mile or more from where the World Map paints it.
- **Suggested fix:** in `surveyWorldMap`, refuse (or warn clearly) when `pxPerMile` is more than a hair from a whole number, or when the image's natural size differs from `scene.dimensions.sceneWidth` × `sceneHeight`. Better: step through the image by the exact `pxPerMile` so any grid works.
- **Checked:** read; **to check live** whether the World Map in use has a whole number of pixels per mile (if sheets line up with the map far from the origin, it does).

### SS-9 (Low): a failed draw leaves an empty scene behind

- **Status:** fixed in 0.16.0.
- **Where:** `scripts/main.mjs:131-137` (`createSheet`: `Scene.create`, then `renderSheet`), `scripts/main.mjs:871-874` (`createEncounter`: `Scene.create`, then `drawEncounterScene`).
- **What is wrong:** if the draw or the upload throws (no upload permission, a full disk, the SS-1 paint error), the scene made a moment earlier stays, with no picture. For a sheet, the name check at line 130 then refuses a second try: "There is already a sheet called …".
- **Suggested fix:** wrap the steps after `Scene.create` in `try`/`catch`, delete the new scene on failure, and rethrow.
- **Checked:** read.

### SS-10 (Low): every sheet's flags carry a copy of the whole world's paint and lines

- **Status:** open.
- **Where:** `scripts/main.mjs:314` (`key = JSON.stringify([RENDER_VERSION, meta.date, w.seed, st.frame, w.paint, w.lines, villages])`), `:329` (`renderKey: key` saved in the scene flag).
- **What is wrong:** the key is only ever compared for equality, but it is stored whole. The paint string may be up to 4 million characters (`cleanPaint`'s limit), and each sheet stores its own copy. Scenes are sent to every client when it connects.
- **Suggested fix:** store a short hash of the key (the code already has `strHash`; a 64-bit or SHA-1 hash is safer against collisions). Leave out paint and lines that can't touch the frame if that is cheap to tell.
- **Checked:** read. The test exports have no paint, so the size today is small; it grows with painting.

### SS-11 (Low): pin layout redoes heavy work on every frame of a pan or zoom

- **Status:** open.
- **Where:** `scripts/main.mjs:646-668` (`drawHexLines`), `:669-690` (`layoutPins`), `:697` (hooked to `canvasPan` and six note hooks), `:21` (`world()` deep-clones and merges the whole setting).
- **What is wrong:** each frame (once per animation frame while panning) calls `world()` twice (lines 653 and 674), runs `JSON.stringify` over the seed and every line to test a cache, destroys and rebuilds the mask graphic (651-652), and retraces every line and hex. Only the line widths depend on zoom; nothing depends on pan. This runs for players too.
- **Suggested fix:** key the line cache on the setting's own change (a counter bumped in a `updateSetting` hook), build the mask once per scene, redraw the lines only when zoom or the data changes, and read pin kinds from the same cache.
- **Checked:** read; the cost was not measured.

### SS-12 (Low): party placement does not see trunks, boulders, standing stones or cave rock

- **Status:** fixed in 0.16.0 (`partySpots`; the GM is told who didn't fit).
- **Where:** `scripts/main.mjs:951-967` (`placeMembers`).
- **What is wrong:** the "blocked" set at line 954 is built only from the module's difficult-terrain regions, plus squares that hold a token. A square that holds a thick trunk's wall ring, a big boulder, a standing stone or the cave's rock is treated as free. And when fewer than `actors.length` spots are found within 12 rings (dense undergrowth all round), the rest are left off with no message; the caller reports "party placed" for any count above zero (`:567`).
- **Suggested fix:** build the blocked set from `readPlan(plan).things` (trees with a wall, rocks, stones, outcrops, caves) or from the walls on the scene; and return and report "placed 3 of 4".
- **Checked:** read.

### SS-13 (Low): the "already running" guard has gaps

- **Status:** fixed in 0.16.0 (`exclusive`, `askOnce` and the queues).
- **Where:** `scripts/main.mjs:539-545` (`encHandler`), `:554-573` (`runEncounter` sets `busy` only after the dialog), `:977-986` (`askExtend`), `:987-992` (`askReturn`), `:177-193` (`linkSheets`), `:840-848` (`addEncounterNotes`).
- **What is wrong:** `busy` is checked on click but set only once the dialog is answered, so two clicks open two dialogs and two builds can run at once; the first to finish clears `busy` under the second. Extend, Back to the overland, Link sheets and `addEncounterNotes` have no guard at all. `linkSheets` deletes every gate first and then rebuilds with three writes per gate; two runs at once, or one that fails midway, leave doubled or missing gates.
- **Suggested fix:** one small "run exclusively" helper (set `busy` before the first `await`, clear in `finally`) used by every long action, with the dialog inside it.
- **Checked:** read.

### SS-14 (Low): the navigation-bar setting runs its tidy-up on every client

- **Status:** fixed in 0.16.0.
- **Where:** `scripts/main.mjs:972` (`onChange: () => organizeSheets().catch(() => {})`), `:151-156` (`organizeSheets` has no GM check).
- **What is wrong:** a world setting's `onChange` fires on every connected client. Each player's client tries to move scenes, is refused by Foundry, and the error is swallowed; with two GMs online both do the work.
- **Suggested fix:** `if (!isActiveGM()) return;` at the top of the handler, and a GM check in `organizeSheets` like its siblings.
- **Checked:** read.

### SS-15 (Low): dragging a pin

- **Status:** fixed in 0.16.0; a moved village still waits for "Redraw all sheets", and the GM is told so.
- **Where:** `scripts/main.mjs:359-366` (the `updateNote` hook).
- **What is wrong:** (a) the handler is `async` with no `catch`, so a failure is an unhandled rejection with no message. (b) Villages shape the land (`renderKey` includes them at `:313-314`), but a dragged village pin only moves pins; the land under it stays as drawn until the next redraw. (c) It reads the world, changes one pin and saves; two drags close together each start from the same copy and the second save drops the first pin's move.
- **Suggested fix:** wrap in `try`/`catch` with a console warning; when the moved pin is a village, redraw the sheets it touches (or tell the GM to); run pin saves one after another through a small queue.
- **Checked:** read.

### SS-16 (Low): flowers are drawn on snow and in deep winter

- **Status:** fixed in 0.16.0.
- **Where:** `scripts/encounter.mjs:789` (the flower branch in `drawReal`); compare ferns at `:780-781` (`fernAt` tests snow and dormancy) and the old style's flower line at `:486`.
- **What is wrong:** the flower branch has no season or snow test, so the three flower colours are dotted over open ground all year.
- **Suggested fix:** the same test the old line had: skip when `sea.dormant` is high or `snowAt(...)` is above about .3.
- **Checked:** read; not rendered (no browser here).

### SS-17 (Low): the map read takes about 4 seconds at 120×120 beside a creek

- **Status:** open.
- **Where:** `scripts/encounter.mjs:359-377` (`squareRead`), `:380` on (`readPlan`); `scripts/main.mjs:813` (`squareCosts(plan)` inside every draw); the cost is noted in `docs/DEVELOPING.md:71`.
- **What is wrong:** for every square, `B.filter(...)` scans all brush (about 3,000 items at 120×120), and each of 25 samples calls `plan.waterAt`, which walks the water line. Measured here: `readPlan` 326 ms at 40×40 and 3,987 ms at 120×120 with a creek through the map; 30 ms and about 300 ms with none; a road costs nothing extra. `drawEncounterScene` runs the same pass through `squareCosts`, on the main thread, on top of the drawing.
- **Suggested fix:** bucket brush, rocks and logs by square once; give `waterAt` a coarse grid of "no water within N feet" so most samples return at once; let `readPlan` reuse a `squareRead` result when the caller already has one.
- **Checked:** proved (timed in Node on the test exports).

### SS-18 (Low): a 120×120 forest map makes about 3,600 to 4,300 trunk wall segments

- **Status:** open.
- **Where:** `scripts/main.mjs:794-798` (six one-way walls per trunk of `TRUNK_THIN` or more).
- **What is wrong:** counted on the two forest test spots: 384 and 504 segments at 40×40, about 1,500 to 1,900 at 80×80, 3,594 and 4,296 at 120×120. Every token's sight and every movement test works against these.
- **Suggested fix:** measure first (frame time with the party's tokens on a 120×120 forest). If it hurts: a square ring (4 walls) for medium trunks, or walls only for trunks at `TRUNK_COVER` and above on maps over 80 squares.
- **Checked:** proved for the counts; the effect in Foundry was not measured.

### SS-19 (Low): encounter maps, their image files and the exploration bookkeeping only ever grow

- **Status:** open.
- **Where:** `scripts/main.mjs:760-765` (`syncEncounterDarkness` loops over every encounter scene on each world-time change), `:322-323` and `:778-779` (two image slots per sheet, four per encounter map, in `assets/map-tools`), `scripts/explore.mjs:56` and `:105` (`s.harvested[scene.id]`).
- **What is wrong:** each encounter map stays in its folder for good, so the darkness sync does more work (and more scene updates) as the campaign goes on. Image files of deleted scenes stay on disk; nothing lists them. The `harvested` table keeps an entry for every scene ever read, deleted or not.
- **Suggested fix:** sync darkness for the active and viewed scenes only, and on scene activation; add a GM action "list map files no scene uses" (Foundry has no file delete for modules, so list them for hand removal); drop a scene's `harvested` entry in the `deleteScene` hook.
- **Checked:** read.

### SS-20 (Low): exploration: two writers can overwrite each other's store

- **Status:** fixed in 0.16.0 (one writer at a time in this browser; errors reach the console).
- **Where:** `scripts/explore.mjs:54-77` (`harvestScene`), `:80-107` (`restoreScene`), `scripts/main.mjs:1027` (the two-minute timer, `.catch(() => {})`), `:142` (`createSheet` runs a sync and a restore).
- **What is wrong:** both functions read the `explored` setting, work through several `await`s (image decodes, database reads), then save the whole setting. If the timer's read and a manual "Carry exploration everywhere" (or a new sheet) overlap, the later save can drop the other's chunks or timestamps. The loss mends itself the next time that player's record is saved, because a record holds everything seen so far. Separately, the timer swallows every error, so a read that fails forever is never noticed. Smaller: the inner loop marks each cell about ten times (a 4096-pixel record at sheet scale has many pixels per cell); measured at about 0.25 s for a half-explored record in Node, which is fine but easy to cut.
- **Suggested fix:** run the exploration functions one at a time through a shared promise chain; log the timer's errors with `console.warn`; loop over cells and sample the image instead of looping over pixels.
- **Checked:** read; **to check live** whether `game.settings.get` hands back one shared object (if it does, the overlap is harmless).

### SS-21 (Low): small gaps in the pure decoders and line code

- **Status:** open.
- **Where and what:**
  - `scripts/survey.mjs:125-129` (`decodeCells`): too much data throws, but too little is padded with zeros without a word (`decodeCells("1*3,2*2,3", 10)` returns four extra zeros). Zero is a real cell value, so a cut-off slice becomes plain land. Check `k === length` at the end.
  - `scripts/land.mjs:43` (`lineCourse`): a line with no `id` throws in `strHash`. `cleanLines` makes ids for pasted data mandatory, but the function is shared with the companion page; default to `""`.
  - `scripts/encounter.mjs:148`: the extra-bend seed is `s + 900 + l.id.length`, so every line whose id has the same length bends the same way near a map. Use `strHash(l.id)`.
  - `scripts/main.mjs:85`, `:321`, `:709`: `catch (e) { /* already there */ }` swallows every error from `createDirectory`, including "no permission" and a missing parent folder; the upload that follows then fails with a less clear message.
  - `scripts/main.mjs:639`: `navigator.clipboard?.writeText(t)` can reject (no focus, no permission); the status then shows the browser's error instead of "copy the text in the box", though the box was filled. Catch it.
- **Checked:** proved for the first two; read for the rest.

### SS-22 (Low): map images hosted off the Foundry server would break the survey and the click-to-place read

- **Status:** open.
- **Where:** `scripts/main.mjs:16` (`route`), `:81` (`img.src = route(src)` for the World Map), `:448` (sheet pictures), `scripts/survey.mjs:18` and `scripts/main.mjs:459` (`getImageData`).
- **What is wrong:** `foundry.utils.getRoute` is for paths on the server; given a full `https://` address it puts a slash in front and the load fails. And an image from another origin, loaded without `crossOrigin`, taints the canvas, so `getImageData` throws.
- **Why it matters:** not on a server that keeps its files locally. It would bite on a move to S3 storage or a hosted Foundry.
- **Suggested fix:** leave full addresses alone in `route`, and set `img.crossOrigin = "anonymous"` before `src`.
- **Checked:** read; not tried.

### SS-23 (Low): dead code and leftovers

- **Status:** partly fixed in 0.16.0: the old encounter styles and their helpers are gone.
- **Where and what:**
  - `scripts/encounter.mjs:861` (`jitter`) and `:956-961` (`willowStrands`): never called.
  - `scripts/main.mjs:163` (`SIDES`) and `:437` (`GROUND_NAMES`): never used.
  - `scripts/survey.mjs:6` (`SURVEY_META`): never used.
  - `scripts/explore.mjs:5`: `import { CELL }` is unused.
  - `scripts/encounter.mjs:89` (`TUNE_KEYS`), `:41` (`SUMMER`), `:354` (`TRUNK_COVER`): exported, used only inside the file.
  - `scripts/story.mjs` and `scripts/render.mjs`: branches for `style.hills` "marks", "hummocks", "both", "relief", "tinted", `style.water` "paper", "plain", "shallows" and `style.peaks` "classic", "shaded". The module never passes a `style` (`scripts/main.mjs:318`), so `STYLE` at `story.mjs:9` always wins. If the companion page doesn't pass one either, these are dead.
  - `tools/test/page.html`: sets `__FLUSH`, `__DBG`, `__RED` and reads `cv.__t`, `__F`, `__L`; nothing in `scripts/` uses any of them, so the timing object it builds is always null.
  - `styles/sheet.css:10-17`: the `.lss-enc` rules are also injected by `encStyle` (`scripts/main.mjs:516-517`), and the injected copy overrides the file (`overflow:hidden!important` against `overflow-y: auto`). Keep one.
  - `scripts/land.mjs:57` (`encodePaint`) and `:63` (`paintSet`) are unused by the module but belong to the shared block the companion page paints with; leave them, and say so in a comment.
- **Checked:** read (a scan for names that appear once, then each hit read).

### SS-24 (Low): the same code and the same lists in two places

- **Status:** open.
- **Where and what:**
  - The 65,536-entry noise table: `scripts/render.mjs:8` and `scripts/encounter.mjs:12`.
  - The tree palettes: `scripts/story.mjs:16` (`P`) and `scripts/encounter.mjs:25` (`PAL`), the same colours typed twice.
  - The one-foot field setup at the top of the old `drawEncounter` body and of `drawReal` (goes away with SS-3).
  - The tune keys: `TUNE_KEYS` in `encounter.mjs:89` and `TUNE_LABELS` in `main.mjs:426`.
  - The line kinds: `LINE_KINDS` at `main.mjs:11` and the same four typed again at `:480`.
  - "Only a GM can…" checks, upload-with-`createDirectory` (three copies: `:85-87`, `:321-324`, `:709-711`; `uploadCanvas` could serve all three), and "party token data at a point" (`:216`, `:222`, `:918`).
- **Suggested fix:** one home for each (a small `shared.mjs` for the table and palettes, kept inside the block `build-sheet.py` pastes); call `uploadCanvas` from `surveyWorldMap` and `renderSheet`.
- **Checked:** read.

### SS-25 (Low): forty lines are over 300 characters; the longest is 710

- **Status:** open.
- **Where:** `scripts/encounter.mjs` (17 lines over 300), `scripts/main.mjs` (13; the longest, 710 characters, is the injected stylesheet at `:517`), `scripts/story.mjs` (9), `scripts/render.mjs` (1). Many more sit between 200 and 300, with several statements and nested functions on one line (for example `scripts/main.mjs:261`, `:802`, `:954`).
- **Why it matters:** a one-character fix shows in a diff as a whole 400-character line changed, which makes review and blame hard, and it is where the SS-3 crash and the SS-2 regular expressions hid. It is the house style here, so this is a cost to weigh, not a fault.
- **Suggested fix:** no reformat of the whole code (that would bury history). When a line is touched for another reason, break it at its statements. Keep the injected stylesheet as an array of rules joined at run time.
- **Checked:** proved (counted).

### SS-26 (Low): docs and names out of step with the code

- **Status:** open.
- **Where and what:**
  - `README.md`: "Status: early test version" at 0.14.0; no word on encounter maps, Fight Here, extending a map, the season and daylight, or exploration carry-over; "a link for sending changes in and reading them back" describes something the module no longer has (it has a paste box and an API). `module.json`'s description has the same gap.
  - `scripts/land.mjs:4`: the header lists terrain codes 0 to 7; crag (8) and snow (9) are missing.
  - `tools/doccheck.py:2`: "Usage (from the repo root): python3 doccheck.py"; from the root it is `python3 tools/doccheck.py`, as `docs/DEVELOPING.md` says.
  - `docs/DEVELOPING.md`: `RENDER_VERSION` (`scripts/main.mjs:12`) is named once, under Sheets (line 35), and not in the Releasing steps (lines 97 on), which is where it gets forgotten. It is the only thing that makes "Redraw all sheets" redraw after a change to the land code; if a release changes the land and doesn't bump it, sheets keep the old picture and "Redraw all" reports them checked. Add it to Releasing ("bump when anything that shapes the picture changes"), or fold the module version into the key.
  - `scripts/main.mjs:478-484`: `nearestWater` also returns roads and tracks (its comment at `:505` says so; the name and the first comment say creek or river), and `:509` returns the kind under the key `water`.
  - `scripts/main.mjs:845` keeps 4,000 characters of notes where `:873` keeps 2,000.
  - `scripts/main.mjs:360` uses `game.users.activeGM?.isSelf` where the rest of the file uses the `isActiveGM()` helper from `:201`.
- **Checked:** read.

### SS-27 (Low): constants that belong to one world are hard-coded in the shared land code

- **Status:** open.
- **Where:** `scripts/land.mjs:116-119` (the tree line set just north of the pin marked `home`), `scripts/story.mjs:54` (more birch within 8 miles of the origin), `scripts/main.mjs:746-749` (`sunTimes`: latitude 45° at the origin, 70° at 1,150 miles north), the height model's numbers in `scripts/land.mjs`.
- **Why it matters:** the generator is otherwise general (seed, survey, paint, pins). These few rules make it one world's generator, and a change of mind about that world is a code release with a land-parity check instead of a data change.
- **Suggested fix:** move them into the world data with today's numbers as defaults (a `climate` block: latitude at origin and per mile; a per-pin option for the home rule), so the code stays general and the public repo carries no world facts.
- **Checked:** read.

### SS-28 (Low): what the module leans on in other modules is not listed in one place

- **Status:** open.
- **Where:** `scripts/main.mjs:13`, `:305`, `:348` (`flags["more-pin-options"]`), `:794-798` (`flags["pf2e-visioner"].coverOverride`), `:135` and `:824-825` (`flags.pf2e.rulesBasedVision`, `flags.pf2e.syncDarkness`), `:202-203` (the PF2e party actor: `type === "party"`, `members`), `:731-741` (Simple Calendar's `timestampToDate`, `getAllMonths`, `getAllSeasons`), `:935-948` (the read the Encounter Builder consumes), `:818` (PF2e's "travel" movement action).
- **What is wrong:** each of these is another project's data shape. If one changes, this module does not fail; it silently stops doing that thing (pins lose their label style, trunks stop giving cover, darkness is fought over with PF2e's own sync). `docs/DEVELOPING.md` explains some of them where they are used but has no list and no "last checked on version".
- **Suggested fix:** a short table in `docs/DEVELOPING.md`: what is used, where, what breaks if it changes, and the version last checked; run through it after each Foundry, PF2e or module update. Add Visioner and Simple Calendar to `module.json`'s `recommends` beside More Pin Options. The Encounter Builder side is sound: it refuses a read whose `schema` it doesn't know.
- **Checked:** read (the Encounter Builder's check was read in its own repo).

### SS-29 (Idea): draw encounter maps off the main thread

- **Status:** open.
- **Where:** `scripts/main.mjs:774-779` (plan, two draws, two uploads), the "about 15 seconds" notice at `:564`.
- **What:** `planEncounter` and `drawReal` are pure and need only a canvas. In a Worker with `OffscreenCanvas` the GM's screen would stay live during the 15 seconds (it freezes now, and so does the GM's part in the game). The ground and canopy draws could run side by side. The same split would let the plain-Node tests and the browser share one entry point.
- **Checked:** read; not tried. `document.createElement("canvas")` is called inside the drawing code (for scratch canvases), which would need a small "make a canvas" helper first.

### SS-30 (Lead): four things worth a look that this review could not confirm

- **Status:** open; each needs a look in Foundry.
  1. `scripts/main.mjs:1021` makes a new `SheetPanel` on every click, and the class has a fixed `id` (`:585`). Whether a second click gives a second window with the same id or reuses the first depends on ApplicationV2. A single kept instance avoids the question.
  2. `scripts/main.mjs:12` allows sheets up to 16,000 pixels a side, and `docs/DEVELOPING.md:35` gives WebGL's limit as 16,384. That limit is the best case; a player's older or built-in graphics may stop at 8,192 or 4,096. Worth one check on the weakest machine at the table with the largest sheet.
  3. `scripts/main.mjs:274` calls `target.pullUsers?.(owners)`. The `?.` means that if the method is absent in this Foundry version, players are quietly not pulled to the new sheet.
  4. `scripts/main.mjs:894-901` shifts tokens, notes, drawings, lights, sounds, tiles and regions when a map grows. Anything another module adds as its own embedded kind, and scene-level data such as a starting view position, is not shifted.

## Found by the bug check of 2026-12-22, all fixed in 0.16.0 to 0.17.1

Found by running the generator over many spots and the party, pin and gate code on a stand-in for Foundry. Each has a check in `tools/test/`.

- **SS-31:** water the survey or the paint shows was drawn as dry, flat grass on an encounter map, with no cost.
- **SS-32:** Extend moved a stream asked for in the notes, turned a cave with no direction, and changed the kind of trees the Tree cover slider had added.
- **SS-33:** a gate, a drag of several tokens at once, or a marker dropped off every sheet could leave two party tokens, two markers, or a token left behind.
- **SS-34:** where three sheets meet, one stretch of edge had two gates; linking twice at once failed.
- **SS-35:** exploration grew a little every time it was carried round, and never stopped.
- **SS-36:** a redraw hid a pin again that the GM had revealed in Foundry, and the clock undid darkness set by hand.
- **SS-37:** back to the overland could go to another sheet than the fight started from.
- **SS-38:** renaming or deleting a sheet left its World Map pin and journal as they were.
- **SS-39:** trees could be set to grow on open snow, crag and water with the Tree cover slider.

- **SS-40** (0.16.1, seen in Foundry): with many encounter maps in a world the clock's darkness reached the last ones seconds late, and two quick clock changes could leave the older value.
- **SS-41** (0.16.1, seen in Foundry): "a cave in the west facing east" stood in the east, facing west.

- **SS-42** (0.16.3, seen in Foundry): Extend to the west or north left tokens behind if they stood near the far edge, because Foundry silently stops a token at the edge of the canvas it has drawn.

- **SS-43** (0.16.4, decided by the GM): the land's own lakes stayed open in deep winter while ponds from the notes froze. Still open: ice costs movement like the water under it.

- **SS-44** (0.17.0, decided by the GM): pasting data copied before a pin was dragged put the pin back without a word; Apply to map now asks. The party marker staying put when a member walks off on a sheet is kept on purpose.

- **SS-45** (0.17.1): without Simple Calendar the hour counted from midnight, not from PF2e's `worldCreatedOn`, so darkness could disagree with the World Clock on screen.

A bug check of everything since 0.19.0 (2026-12-22): two fresh reviewers, then a third on the fixes alone. All fixed in 0.24.0, each with a test that fails on 0.23.0 unless it says otherwise.
- **SS-46**: a pin dragged while its sheet was being drawn jumped back, or was missing from a neighbouring sheet. The pins are now read when they are placed, and a dragged pin's own sheet is set right too.
- **SS-47**: one sheet that failed, or was deleted meanwhile, stopped "Redraw all sheets" and "Apply to map" for the rest. Now the rest are drawn and the window names the one that failed, with the reason.
- **SS-48**: the lines were traced again on every step of a pan, on every page; now only for a zoom or a change. The same change makes a player's page show a sheet's new streams at once.
- **SS-49**: when the streams' picture couldn't be saved nobody was told; when the streams couldn't be worked out (no memory) no map could be made at all. Now the GM is told, and maps are drawn without streams until it works.
- **SS-50**: the world origin could be set on the wrong map if another was opened while the question stood.
- **SS-51**: "Copy current sheet" claimed success, or showed the browser's own error, where copying isn't allowed.
- **SS-52**: the hex tool's instructions weren't repeated on the World Map if it was first picked up on a sheet.
- **SS-53**: small streams pasted in as lines became the GM's creeks.
- **SS-54**: the streams' key counted a village's mile from another corner than the stream maker, so a move could go unnoticed.
- **SS-55**: a deleted creek's heights never left a sheet (Foundry merges objects), and a creek elsewhere in the world was exported without heights, which made the companion page work them all out again.
- **SS-56**, encounter maps: a stream ran on through the creek it joined and left a round pool on the far bank; a creek that ended on land had a dry gap before its stream; a lake painted over a stream kept a channel, open in winter; streams on the lower half of a creek drawn in two lines were too small.
- **SS-57**: a line with no points, or an encounter map with no place or size, failed in odd ways (only damaged data gets there).

- **From the cartography study** (0.18.0, 2026-12-22): fallen logs were never drawn; one contour line had two weights at 2,500 and 5,000 ft; high woods turned to autumn the day after midsummer and leaves came out in mid-April; the creek climbed as much as 77 ft; snow was drawn white in summer at any height; the snowline and the conifer band fell north at the wrong rates. Two independent reviews of the change found 21 things, all fixed before release except one: an encounter map in spring or autumn takes how much snow lies on open ground from the height at its middle, so extending it on a steep slope can change that a little.

Open from the same check: an Extend that fails after its pictures are uploaded can leave the map half changed (rare).

## What was checked

- Every tracked file was read in full: `scripts/land.mjs` (169 lines), `survey.mjs` (160), `story.mjs` (175), `render.mjs` (89), `explore.mjs` (139), `encounter.mjs` (1,068), `main.mjs` (1,028), `styles/sheet.css`, `module.json`, `README.md`, `docs/DEVELOPING.md`, `tools/build-sheet.py`, `tools/doccheck.py` and the eight files in `tools/test/`.
- `node --check` on all seven scripts: pass. `module.json` parses.
- `python3 tools/doccheck.py`: 175 names checked, 10 not found, all ten being core Foundry names the doc quotes on purpose.
- The release zip against the source: its 13 files are identical to the tracked `module.json`, `styles`, `scripts` and `icons`.
- The checks of `tools/test/read.js`, run in plain Node on the private test exports: 10 of 10 spots pass (grid lengths, same result twice, costs agree with `squareCosts`, things and lines inside the map, no ids or names in lines).
- Small Node runs for SS-1, SS-2, SS-3, SS-4, SS-17, SS-18, SS-20, SS-21 and the line counts of SS-25, as each finding says.
- The Encounter Builder's use of `readEncounterMap` and of the `encounterDrawn` hook, read in its repo.
- The privacy scan's word list against every tracked text file of this repo, and against this file: no hits.

## What was not checked

- **Nothing was run in Foundry.** No world, scene or server was opened. Every claim about what Foundry does (hooks, regions, fog, walls, settings) rests on the code and on `docs/DEVELOPING.md`.
- **The repo's browser tests did not run**: Playwright was installed without a browser, and installing one was outside this review. So no picture was rendered and nothing visual was looked at (SS-16 is from the code alone).
- **The companion Survey Sheet page** is not in this repo, by design. Its copy of the shared block, its use of `style`, `encodePaint` and `paintSet`, and land parity between the two were not checked.
- **Performance in Foundry** (SS-11, SS-18, SS-19) was not measured; only plain-Node timings were taken.
- **The other modules' current versions** (More Pin Options, Visioner, Simple Calendar, PF2e) were not compared with what the code expects.
- **Git history** was not re-read for private content; the earlier security review covered it.
