/* readLand (0.15.0) on every known spot and four times of year: node tools/test/land.mjs (data as for read.js: tools/test/data or TEST_DATA).
   Checks the fields a reader relies on: sizes, grids, trees inside the map with a species, the season, the main ground. */
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
const E = await import(new URL("../../scripts/encounter.mjs", import.meta.url));
const dir = process.env.TEST_DATA ?? new URL("./data/", import.meta.url).pathname, spots = JSON.parse(fs.readFileSync(path.join(dir, "spots.json")));
let n = 0;
for (const [name, [file, x, y]] of Object.entries(spots)) {
  const d = JSON.parse(fs.readFileSync(path.join(dir, file)));
  for (const yf of [0, 0.3, 0.5, 0.8]) {
    const cols = 26, rows = 22, t0 = Date.now(), L = E.readLand(E.planEncounter(d, { cx: x, cy: y, cols, rows, yearFrac: yf, features: [] }));
    assert.equal(L.schema, E.LAND_SCHEMA); assert.equal(L.cols, cols); assert.equal(L.rows, rows);
    for (const k of ["terrain", "elev", "water", "canopy"]) assert.equal(L.grids[k].length, cols * rows, `${name}: grid ${k}`);
    for (const t of L.trees) { assert.ok(t.u >= 0 && t.v >= 0 && t.u < cols * 5 && t.v < rows * 5, `${name}: tree in the map`); assert.ok(["oak", "beech", "birch", "willow", "pine", "hemlock", "spruce"].includes(t.species), `${name}: species ${t.species}`); }
    assert.ok(Math.abs(Object.values(L.ground.mix).reduce((a, b) => a + b, 0) - 1) < 0.05, `${name}: ground mix sums to 1`);
    assert.ok(L.season.leaf >= 0 && L.season.leaf <= 1 && L.season.snow >= 0 && L.season.snow <= 1);
    assert.equal(L.latitude, +(45 + y / 1150 * 25).toFixed(2));
    n++; if (yf === 0.5) console.log(`PASS ${name} ${Date.now() - t0}ms ${L.ground.main} trees ${L.trees.length} ${JSON.stringify(L.species)} elev ${L.elev.centre} slope ${L.slope.rise} ${L.slope.down ?? ""}`);
  }
}
console.log(`land: ${n} reads passed`);
