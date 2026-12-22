# Developing the Survey Sheet module

How the code works and why it is built this way, for anyone changing it. User-facing instructions are in the README.

## Layout

| File | Role | Foundry globals? |
|---|---|---|
| `scripts/land.mjs` | World generation: lattice, terrain codes, heights, noise, line courses, paint, `buildLand`, `landFingerprint` | no |
| `scripts/survey.mjs` | Reads the painted world map into one byte per mile; slices for a sheet | no |
| `scripts/story.mjs` | Storybook trees for sheets; `speciesAt` (tree species by terrain, wetness, forest age and altitude) | no |
| `scripts/render.mjs` | `paintGround` and `renderMap` for sheet images | no |
| `scripts/encounter.mjs` | Encounter maps: `planEncounter` (pure data), `squareCosts`, `readPlan` (a plan as plain data), `parseNotes`, `drawEncounter` (canvas) | no |
| `scripts/rules.mjs` | The rules main.mjs works by that need no Foundry: checks on pasted data, where gates go, daylight, terrain rectangles, where a party can stand | no |
| `scripts/explore.mjs` | Exploration carry-over between scenes (FogExploration) | yes |
| `scripts/main.mjs` | Everything Foundry: settings, hooks, sheets, pins, gates, party sync, tools, dialogs, encounter scenes, API | yes |
| `tools/build-sheet.py` | Copies the shared files into the companion web page between `/*SHARED-BEGIN*/` and `/*SHARED-END*/` | — |

The first six files are pure so they run in a plain browser: generation and drawing are tested with Playwright outside Foundry, and the companion page uses the same code (land parity).

## Coordinates and determinism
- World coordinates are **miles** from the world origin (a pin set with `setWorldOrigin`), x east, y north.
- Land cells sit on one absolute lattice (`CELL` = .125 mi, `i = floor(x / CELL)`), so overlapping sheets agree exactly. Land is built a mile past each frame so edges have neighbours.
- Encounter features are placed on **world-foot lattices** (trees 18 ft, brush 6, logs 55, rocks 26, boulder fields 9, ground detail 3) with hashed positions. The same spot always gives the same map, and growing a map at an edge never moves what is already there.
- `landFingerprint` is the guard that a change didn't alter the land: the module and the companion page must produce the same number for the same data.

## Data the module stores
- World settings: `world` (seed, origin, pins, lines, paint), `survey` (survey metadata; the survey itself is a PNG in `assets/map-tools/`), `explored` (exploration store), `heading` (party's last travel direction, unit vector), `sheetNav`.
- **Apply to map asks before it moves a pin** (0.17.0, the GM's choice): `applyPasted` lists pins the pasted data puts elsewhere than the map has them and offers keep, move or cancel. `api.applySheet(data, scene, { keep })` asks nothing: a caller passes the ids of pins that stay.
- Scene flags (`flags["lythara-survey-sheet"]`): `state` (sheets: frame, hexes, the survey slice with its height fields `sliceSea`/`sliceMass`, render key, fingerprint; `exportSheet` sends all three so the companion page gets real heights — a sheet saved before 0.11.3 gets them on its next refresh), `encounter` (encounter maps: centre, size, source scene, sliders, features, notes, crown mask `cover`, `generator`), `held` (an encounter map whose darkness the GM set by hand), `gate` (edge gate regions).
- Every document the module creates carries a module flag (e.g. `enc`), so a rebuild deletes only the module's own documents, never the GM's.

## One thing at a time
- `exclusive` holds the buttons and tools: one build, extend or redraw per browser. A window waiting for an answer doesn't take it (`askOnce` only stops a second window).
- Work the hooks start waits in a queue (`inTurn`) instead of being refused: `partyTurn` (tokens and marker), `pinTurn` (pin positions), `linkTurn` (gates), `encTurn` (Extend and added notes). Each job reads the saved state when its turn comes. Never call one queue from inside itself: it would wait for itself for ever.
- A new sheet or encounter scene whose first drawing fails is deleted again.

## Heights and climate
Heights are in feet above the sea. The ocean is 0. The lowland base rises inland as 1500·(1 − e^(−miles/150)). Hills add 350–1,250 ft, and mountains add 2,000 ft at a range's edge, rising to +7,000 ft ten miles in. One degree of latitude is 46 miles (`MILES_PER_DEGREE`); a rule from Earth comes in per degree, never per mile. Since 0.18.0:
- **Snow follows the season and the height, always** (Rhea, 2026-12-22: "Alwasy do whats expected for the season and elevation"). `snowlineAt(y)`, where snow lasts all summer, is 7,000 ft at the origin and falls 185 ft a degree north (2,375 ft at 70°, the real line, her choice the same day). White on the World Map (`T.snow`) no longer means white on a map: `bareGround` turns it to rock, or to tundra (`TUNDRA`, a look, never stored in `terrain`) where it stands under 1,000 ft over the lowland. A sheet shows summer. An encounter map shows its date (`shownAt`, each spot by its own height, so Extend changes nothing); snow that never melts covers rock too, with the same wandering edge (`snowEdge`) on both. `groundAt` compares with a sheet's picture, so it asks for the sheet's summer look (`shownAt(x, y, true)`). Placement and costs go by `terrainAt`, which no season changes. Anything painted by hand on a sheet stays as painted (`land.byHand`): paint wins.
- **Heights did not move** when the snowline did: `coldAt` keeps the old measure of how far white is cold lowland rather than high ground.
- **Leaves go by the date**, moved by height and latitude (`springAt`, `leafAt`, `autAt` in `encounter.mjs`; the comment there says which numbers were measured and which are an estimate).
- **The conifer band falls 330 ft a degree** (`montane` in `story.mjs`).
- **Streams run downhill.** A creek's or river's course is the GM's and stays; `streamProfiles` gives it a height at every point that never climbs, takes all the streams together so that wherever two meet or run side by side they share one height, and lies level across a surveyed lake; `buildLand` lowers the ground beside it to a valley that meets the untouched ground by itself (steeper under a mountain), and water on the course to the stream's own height there. Nothing in it may depend on what happens to be inside the frame (a first try levelled each lake to its lowest point in view, and two sheets came out hundreds of feet apart). Known limits: a big lake is level only within about a mile of the course, a painted lake falls with the stream, and streams drawn in a tangle can still read up to about 30 ft uneven, because land is stored by the eighth of a mile. Heights only: the terrain and the fingerprint don't change. `withProfiles` in `main.mjs` works the profile out over the whole course from the full survey, so every sheet and encounter map agrees; `exportSheet` sends it with each line (`profile`, kept in the sheet's `state.profiles`; `cleanLines` drops it on the way back). A profile carries the key of the lines it was worked out for (`profileKey`), and `buildLand` ignores one that no longer fits and uses the stretch its own slice covers, which can differ by a few feet.

Seasons (`seasonState`) combine the calendar date with warmth from latitude and height. Day length uses latitude 45° at the origin, +25° per 1,150 mi north.

## Sheets
Picked hexes plus a 3-mile margin, at 150 px per mile, capped near 16,000 px (WebGL's texture limit is 16,384). Trees are drawn side-on (storybook), so crowns stand north of their ground. Creeks, rivers and roads are drawn as overlays below the fog, so players see them only where explored. Bump `RENDER_VERSION` in `main.mjs` whenever the sheet image would change, or existing sheets won't redraw.

**Gates** (`gatesOf` in `rules.mjs`): one stretch of a sheet's edge leads to one sheet, the neighbour sharing the most ground, and no point lies in two gates. Nothing is ever set down inside a gate strip (`clearOfGates`): Foundry would send it on.

**The party token:** one marker on the World Map, one party token on every sheet covering the spot. The party token that moved is where the party is, and any double is deleted. Through a gate Foundry puts the token on the new sheet first and removes the old one a moment later, so `markerFollow` waits (`gateDone`) before it touches the other sheets. A marker off every sheet takes the party tokens off the sheets; the characters' own tokens stay.

**What the GM sets by hand stays:** a pin's name and "players know it" reach its journal when the pin is made and when `applySheet` brings a change of them, never on a redraw. Renaming a sheet renames its World Map pin, journal and gates; deleting it removes them, but a journal the GM has written in stays.

**Exploration** is one image per account and scene, so carrying it round is a round trip: a cell counts as seen when its centre is, and is painted as whole pixels. Anything looser grows a little on every carry (`tools/test/explore.js`).

## Encounter maps
- **Input:** `encounterInput` builds a survey slice 1.5 mi around the spot, plus the world's seed, paint, lines and pins. `planEncounter` reads terrain with the same warp the sheet uses, adds close-range raggedness, and uses bicubic heights (bilinear left visible creases in the shading).
- **What you see is what you get:** at creation the module reads the sheet *picture* around the spot into a crown mask (`sheetCover`), so trees grow where the sheet shows crowns, even where the land grid says rough ground or snow. Lines aren't in the picture, so a click within 300 ft of a creek, river or road snaps to that line (`nearestWater` uses `lineCourse`, the exact course the sheet draws). The dialog compares the picture's ground mix around the cursor with nearby map centres (`groundAt`).
- **Lines:** use the sheet's `lineCourse` plus only a gentle extra meander and Chaikin rounding. Keep line points by segment-to-box distance, not point distance.
- **A creek's size** (0.19.0; Rhea, 2026-12-22: "something in between" at the village, then yes to samples of these sizes): a creek line of the world is as wide as the miles it has run allow (`creekFt`: 3 ft at its source, 30 ft at 31 miles, by miles to the power .6, 40 at most; a real one would be two to four times wider). `creekSize` reads miles run and place in the run of pools from the whole course, downhill by its profile, so every map agrees; a creek drawn as two lines carries on where the upper one ends (`runBefore`). `creekAt` gives the depth: one pool every six widths, too deep to wade once the creek is about 10 ft wide; wading runs between; a bar inside each bend; and no pool within about 45 ft of a road, so a road always crosses at a ford. A creek from a note keeps its small size. A creek never freezes (`runAt`), not even across damp ground. The bed's material is a guess: nothing records it. The sheet still draws every creek at one width.
- **Lines are kept up to 600 ft off the map** (`pad`): a creek's water and trees reach over 100 ft from its line, and a tree the slider adds looks 450 ft round for its kind. With the old 60 ft, Extend changed trees and water beside a creek just off the edge.
- **A river from the notes** (0.13.0; Rhea asked for one 2026-11-09 and chose this look from samples 2026-11-12): "a river" (with "small", "big", a place and "running …") makes a `river` line across the map, deep and flowing in its channel, where "a stream" stays a shallow `creek`. `riverCourse` finds its way along the low ground (a cheapest path over cross-sections, cost = the ground's height plus a price on sharp turns and on straying from the named spot; with no direction, the axis whose path lies lowest) and adds meander loops about twelve widths long of wandering size. `riverAt` gives every river line, including one drawn on the World Map, its depth: the width swells and pinches along the length, and at a bend the deep line moves to the outside bank while the inside shelves into a shallow bar. A narrow run can have no deep square at all, which reads as a ford. Rivers stay open in winter; still water freezes.
- **A campsite's fire** (0.14.0; Rhea, 2026-11-15, from the live test: a camp can have no fire or a dead one): the notes say it, "a campsite with a cold fire" (also dead, burnt-out, extinguished, "a cold campsite") or "a campsite, no fire" (also unlit, fireless); a lit fire is the default ("roaring", "burning" are read as lit). `parseNotes` joins the fire phrase to its campsite before it splits the notes (the split would make "with a cold fire" a feature of its own) and sets `fire` to `lit`, `cold` or `none`; it is kept on the stored feature and reaches `feats.camps`. `campsite()` draws a lit fire with embers, a cold one as grey ash, charred sticks and a half-burnt log inside the same stone ring, and none as no pit at all; the bedrolls and the log seat stay in the same places for all three (the draws are kept in step). Only a lit fire gets an AmbientLight.
- **Notes** (`parseNotes`): a phrase is cut where it names two things ("a campsite near a pond"); a phrase that only says where belongs to the thing before it ("a lake, in the north"); the direction something faces or runs is taken out before its place is read; a number counts only the thing it stands before. What isn't understood is handed back, never dropped.
- **Water** the survey or the paint shows (`T.water`) is real water: wading for about the first 20 ft, deep past about 40. When enough snow lies (`season.snow` over .25, so by calendar, latitude and height) still water is drawn as ice: lakes, ponds and swamp pools, the land's own as well as those from notes (`stillAt`). Creeks, rivers and the sea (open water less than a mile from the survey's ocean) stay open. Only the picture changes: a frozen square still costs what the water under it does.
- **Built features** step off water to the nearest dry spot and the spot is kept with the feature (`at`), so Extend doesn't find them a new one (the map's centre is stored unrounded for the same reason: a hundredth of a foot changed the cost of a few border squares); water added there later moves them again. With no dry ground they stay put, marked `wet`, and the GM is told.
- **`GENERATOR`** in main.mjs: raise it when the same spot would be laid out differently. A map keeps the number it was drawn by; `readEncounterMap` marks an older one `stale`, and Extend's window says the whole map is drawn afresh.
- **Fallen logs** (first drawn in 0.18.0: their old water test asked for more than `waterAt` can answer, so none ever was): clear of water, road, trunks, stumps and placed features along their whole length. They cost nothing to cross; only a fallen giant does.
- **Woods as counted in real forests** (0.19.0; sources in the private repo's cartography study; Rhea chose realistic trunks, and said yes to the samples, 2026-12-22): 50 to 75 stems on 100 × 100 ft, most of them thin. Trunk size follows the size curve of the wood (`GIRTH`, `trunkOf`): in old growth one or two 3-ft trunks an acre. The thin growth (4 to 10 inches, `thin`) is its own 11-ft lattice, has no wall and gives no cover. About 6 in 100 stand dead (`SNAGS`). Up close `makeStory(land, close)` picks species by feet, not by the sheet's quarter-mile cells: willow within 55 ft of running water and on damp ground, birch by open ground or in cut stands, oak first on dry ridges, beech mostly in the thin growth. Without `close` (the sheets) species are as they were.
- **Trees:** none grow where the land's own chance is nil (snow, crag, bad ground, water), whatever the slider. Species come from `speciesAt`, which is altitude-aware. Trees added by the Tree cover slider where the land names no species copy the nearest real tree's species.
- **Sliders** (−1..1, 0 = the land as it is):
  - `trees`.
  - `brush`, shown as "Rough going": undergrowth, plus drifts, mud, scree or stones by terrain, through `goingF`.
  - `rocks`.
  - `water`, which sets width and swamp pools.
  - `relief`: rises and hollows. It must never multiply the land's own slope.
  - `decay`, shown as "Growth" and flipped in the dialog: blighted ↔ lush.
- **Scene:**
  - Ground image as the level background.
  - Canopy as one overhead tile at elevation 20 with RADIAL occlusion. FADE fades the whole tile, and the tile's x/y is its centre.
  - Trunk walls graded by thickness: medium trunks block movement and give LIMITED sight; thick trunks block sight fully. Each is a one-way hexagon ring, so a sight line counts it once.
  - Trunk cover (Rhea, 2026-11-06): 3 ft across or more is standard cover, thinner is lesser, under 10 inches (`TRUNK_THIN`, a radius of .42 ft) has no wall and gives none. `trunkCover` sets Visioner's wall flag `coverOverride`, which Visioner uses when the line between the two creatures' centres crosses the wall. Without the flag, Visioner's percentage of blocked sample lines gave greater cover behind most trunks of any size (tested on a woods map). Maps built before 0.12.2 keep the old walls until rebuilt.
  - Feature walls for stones, outcrops, ruins and caves.
  - Difficult terrain as PF2e `modifyMovementCost` regions with **walk and travel** set. PF2e tokens use travel outside combat.
  - Campfire lights.
  - Darkness follows the world clock (active GM, `updateWorldTime`) until the GM sets it by hand; it follows again once they put it back near the clock's value. All maps change in one update (scene by scene, the last of 14 maps was over 2 seconds late).
- **Party placement:** `partySpots` gives each member open ground as near the start as it can: no wall, trunk or rock through the space, by the token's size, nobody there. Slow ground is used only when open ground runs out, deep water never. The GM is told when some don't fit.
- **Tools:** the left-bar group "Lythara Maps" holds Pick Hexes, Fight Here (centred on the party; places them at the edge they came in by, from `heading`), Encounter Map Here (any spot), Extend, Back to the overland, and the Survey Sheet window. If an encounter map already covers a spot, the dialog offers to reuse it.

## Reading a map from another module
`api.readEncounterMap(scene)` (GM only; `null` if the scene isn't an encounter map) gives other modules what is on a map as plain data, so nothing outside this module has to know how maps are generated. `readPlan` in `encounter.mjs` does the work and is pure; `tools/test/read.js` checks it on every known spot.
- **Fields:** `schema` (a reader refuses a number it doesn't know; bump it whenever a field changes meaning), `rev`, `stale` (since 0.16.0: drawn by an older generator, so this read can differ from the picture, walls and regions until the map is drawn again), `cols`, `rows`, `sqFt`, `pxPerSq`, `originPx`, `world` (`x`, `y`, `from`), `when` (`yearFrac`, `drawnFor`), `tune`, `features`, `notes`, `unknown`, `terrainCodes`, `grids`, `things`, `lines`, `entry`.
- **`grids`** hold one number per square, row by row (`j * cols + i`): `terrain` (a code from `terrainCodes`), `cost` (0 plain, 1 difficult, 2 greater; the same `squareCosts` the regions are made from), `elev` (feet), and the shares 0..1 of 25 samples `water`, `canopy` (crowns of living trees) and `brush` (undergrowth, or climbing over a fallen tree or big boulder).
- **`things`** give squares as `at: [i, j]`: `trees` (`trunk`, `kind`, `dead`, `thin` (since 0.19.0: under 10 inches, no wall; `species` counts leave these out), `sight`: `open` no wall, `limited`, `blocks`, and `cover`: `none`, `lesser`, `standard`), `rocks` (2.5 ft and over; `climb` when they count as difficult), `logs`, `fallen`, `stones`, `ruins` (`from`, `to`), `outcrops`, `camps` (`fire`: `lit`, `cold` or `none`, since 0.14.0; a reader that ignores it still sees every camp), `caves`, `placed` (features from the notes where they ended up). `lines` give `kind` and the squares crossed in order. **No line names, line ids or pins**, so nothing named leaves this module this way; `features` and `notes` are the GM's own text from the scene flag.
- **It uses the stored `yearFrac`, not today's date,** so the read matches the picture. Season changes nothing positional anyway.
- **`entry`** is the `heading` setting and the edge and square Fight Here would use right now. `heading` is a live world setting, not stored with the map.
- **It recomputes from the current world data.** If a line or paint near the map changes after the map was drawn, the read shows the new land until the map is redrawn. Walls and regions on the scene stay the truth for anything a GM can edit, so a reader takes those from the documents.
- **Cost:** about 40 ms for a 40×40 map with no water line near it, about 150 to 250 ms with one, about 5 s at 120×120 with a creek and road. Cache it by `rev`.
- **Hook:** `Hooks.callAll("lythara-survey-sheet.encounterDrawn", scene, { rev, reason })` at the end of every draw, with `reason` `build`, `redraw` or `extend`. It fires only on the client that drew, right after the update that makes clients redraw, so don't create placeables from it (see below). Other clients notice by comparing `rev` in the scene flag.

## Reading the land at a spot (0.15.0)
`api.readLand({ x, y, cols, rows, from, yearFrac })` (GM only) reads the land round a world point (miles) without making a scene: the same `planEncounter` an encounter map is drawn from (no notes, no sliders), read by `readLand` in `encounter.mjs` (pure). Angel's Map Generator uses it for the yard round a building on a spot. `from` (a sheet scene's id) makes trees grow where that sheet's picture shows crowns, as an encounter map made there would; `yearFrac` defaults to the calendar now. `cols` and `rows` are clamped to 4..120.
- **Fields:** `schema` (`api.landSchema`, now 1: a reader refuses a number it doesn't know; bump it whenever a field changes meaning), `cols`, `rows`, `sqFt`, `terrainCodes` (name to code, as in `readEncounterMap`), `world` (`x`, `y`), `from`, `latitude` (degrees, by the same rule as the darkness), `elev` (`centre`, `min`, `max`, feet), `slope` (`rise` in feet between opposite edge bands, `down`: the way the ground falls, or null under 2 ft), `ground` (`main` terrain name and `mix`, shares by terrain name), `canopy` (the map's share under living crowns), `season` (the encounter map's season state at the spot's height and latitude: `yearFrac`, `warmth`, `rising`, `leaf`, `autumn`, `snow`, `fresh`, `dormant`), `trees` (`at` [i, j], `u`/`v` feet from the north-west corner, `crown` radius and `trunk` in feet, `kind` as drawn, `species` (oak, beech, birch, willow, pine, hemlock; the big dark old-growth tree reads as oak, a guess), `young`, `dead`, `evergreen`), `species` (living trees by species), `water` (`squares` half or more under water, `share`, `lines` crossing: `kind` and how many squares), and `grids` (`terrain` codes, `elev`, `water`, `canopy`, one per square, row by row). No names, no pins.
- `api.worldPoint(scene, {x, y})` turns a canvas point on a sheet or the World Map into world miles (null elsewhere); `api.partyPoint()` is where the party stands (`{ x, y, from }`, or null).
- **Test:** `node tools/test/land.mjs` reads every known spot at four times of year and checks the fields.
- **Cost:** about 15 ms for 26×22 squares with no water line near, about 100 ms with one (Node, the test data).

## Foundry v14 behaviour the code relies on
- `updateToken` fires before the token's position changes, and the dragging client sees the old x/y. Use the update's `change`, or the `moveToken` hook's `origin`/`destination`.
- Hooks that change documents run on the active GM only. The module's own updates carry `{ "lythara-survey-sheet": { sync: true } }` and are ignored by its hooks.
- DialogV2 strips `<style>` from dialog content, so dialog styles are injected into `document.head` (`encStyle`). Browsers cache module CSS across releases. The encounter dialog is a form of a scrolling `.dialog-content` and a pinned `.form-footer` inside a window that doesn't scroll itself: with the window scrolling, the submit button sat below the fold (on the bottom edge) and a click at its old place landed on the canvas (0.14.0).
- Scripted moves stop at walls even for the GM, unless the update's `movement` option carries `constrainOptions: { ignoreWalls: true, ignoreCost: true }` (what Extend's shift uses). Even then, a token is stopped without an error at the edge of the canvas **as drawn on the moving client** (`Token#constrainMovementPath` reads `canvas.dimensions.rect`, 14.371), and that canvas follows a resize a moment later. So Extend moves the tokens that fit before its resize and the rest once the bigger canvas is drawn (`tokensTo`).
- **A region created while a client is redrawing its canvas gets drawn twice.** A scene size or level picture change makes every client viewing the scene run `canvas.draw()`. During that redraw `canvas.regions.objects` is null, but `RegionDocument#_onCreate` still makes an object and draws it, which adds its highlight mesh to `canvas.regions._highlights`. Then the layer's own draw makes a second object for the same document. The first is in no container, so nothing ever destroys it; `_highlights` survives teardown, so its mesh stays on screen across scenes as a 50% white patch (it never gets its tint or visibility refreshed). Checked on 14.370; 14.369 not tested. Two things follow:
  - `drawEncounterScene` makes every document change first and the update that causes the redraw last. Extend puts the new size and picture in one `scene.update`, so each client redraws once. Keep it that way: never create or delete placeables after that update.
  - A client can still be mid-redraw for its own reasons (joining, changing scene), so a `canvasReady` hook on every client destroys any region whose document's object is no longer it. `PlaceableObject#destroy` clears `document._object` and sets `document._destroyed`, so the hook restores both for the live object.
- **Explored fog is one image per account, stretched over the scene rectangle** (`FogManager#_createExplorationObject`), so a resize moves and stretches it. Before Extend's resize, `growExplored` redraws every account's record onto the new rectangle, with `loadFog: false` so clients don't reload it early. `FogManager#clear` saves pending exploration during teardown, which would overwrite the moved image, so an `updateScene` hook clears `canvas.fog._updated` on every client before the teardown starts. That drops at most two seconds of unsaved walking (the save is debounced by 2 s).
- Since 14.370, a tile created with no name is auto-named from its file, so the canopy tile sets `name` itself.
- Walls use `CONST.EDGE_SENSE_TYPES` and `CONST.EDGE_DIRECTIONS` (the `WALL_` versions go in V16). `CONST.WALL_MOVEMENT_TYPES` is not deprecated and has no `EDGE_` version. Measured templates are regions in v14, so Extend's shift doesn't list them separately.

## Performance
- Blur tree shadows on a small scratch canvas and multiply them in. A blur filter on the full canvas cost a whole-canvas pass per tree.
- Batch leaves per tone into Path2D passes, and cache per-map seed points.
- Chrome defers canvas work: time a stage with `getImageData(0,0,1,1)` after it.
- The noise table `tbl` has features about 23 units across, so `tbl(x * 23 / F)` gives features F feet wide.
- Avoid per-pixel random texture (it reads as static); build texture from shapes.

## Testing
- **Local:** `tools/test/` (see its README) renders encounter maps in headless Chromium from sheet exports kept in the git-ignored `tools/test/data/`. Check every terrain, season, and each slider at both ends, at full view and close up. `node tools/test/read.js` checks the map read on every known spot.
- **With no private data or browser:** `node tools/test/unit.mjs` (notes, Extend, gates, water, placement, on a made-up world) and `node tools/test/party.mjs` (party token, pins, gates, sheets and darkness, on a small stand-in for Foundry). `node tools/test/explore.js` carries exploration round in Chromium.
- **In Foundry, after installing:** use the real buttons and clicks. Check as GM and as a player in a second tab, run an ordinary build as a regression test, and check land parity after land changes.

## Releasing
First bring this file up to date with the change: run `python3 tools/doccheck.py` (it lists names this file mentions that are no longer in the code) and reread the sections the change touched. Then bump `version` in `module.json` and rebuild `dist/lythara-survey-sheet.zip`; the manifest downloads this committed zip:

```sh
rm dist/lythara-survey-sheet.zip && zip -qr dist/lythara-survey-sheet.zip module.json styles scripts icons
```

Then push.

## Keep out of this repo
Campaign content: place names, plot, the companion page's source. The repo is public.
