/* The storybook drawing of the sheets, recorded instead of painted: node tools/test/sheet.mjs (data as for read.js: tools/test/data or TEST_DATA).
   Checks that no crown stands on a road, stream or number, that no number is cut by the sheet's edge, and that a sheet whose edge falls beside a number draws the same plants as its neighbour. */
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
const at = f => import(new URL("../../scripts/" + f, import.meta.url)), { buildLand, CELL } = await at("land.mjs"), { makeStory } = await at("story.mjs"), { makeSliceReader } = await at("survey.mjs");
const dir = process.env.TEST_DATA ?? new URL("./data/", import.meta.url).pathname, PPM = 150, K = .25 * PPM / 22;
/* every circle (crowns and bushes are made of them) and every number's box, in canvas pixels */
function record(land, V) {
  const arcs = [], numbers = []; let o = [0, 0, 0]; const stack = [];
  const c = new Proxy({ arc: (x, y, r) => { if (!o[0] && !o[1]) arcs.push([x, y, r]); }, save: () => stack.push(o), restore: () => { o = stack.pop(); }, translate: (x, y) => { o = [o[0] + x, o[1] + y, o[2]]; }, rotate: a => { o = [o[0], o[1], o[2] + a]; },
    measureText: s => ({ width: s.length * 5.5 * K }), fillRect: (x, y, w, h) => numbers.push({ o, box: [x, y, w, h] }) }, { get: (t, k) => t[k] ?? (() => {}), set: () => true });
  makeStory(land).draw(c, V, .25, K, K); return { arcs, numbers };
}
const view = (x0, x1, y0, y1) => ({ x0, x1, y0, y1, edge: true, X: x => (x - x0) * PPM, Y: y => (y1 - y) * PPM });
const toSeg = (x, y, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy); };
let failed = 0;
for (const name of ["sheetA", "sheetB"]) try {
  const d = JSON.parse(fs.readFileSync(path.join(dir, name + ".json"))), f = d.frame, snap = (v, up) => Math[up ? "ceil" : "floor"](v / CELL) * CELL;
  const land = buildLand({ seed: d.seed, frame: { x0: f.x0 - 1, x1: f.x1 + 1, y0: f.y0 - 1, y1: f.y1 + 1 }, slice: makeSliceReader(d.slice), paint: d.paint, lines: d.lines, pins: d.pins });
  const V = view(snap(f.x0), snap(f.x1, 1), snap(f.y0), snap(f.y1, 1)), { arcs, numbers } = record(land, V), W = V.X(V.x1), H = V.Y(V.y0);
  assert.ok(arcs.length > 1000 && numbers.length, "something is drawn");
  const corners = ({ o, box: [x, y, w, h] }) => [[x, y], [x + w, y], [x, y + h], [x + w, y + h]].map(([u, v]) => [o[0] + u * Math.cos(o[2]) - v * Math.sin(o[2]), o[1] + u * Math.sin(o[2]) + v * Math.cos(o[2])]);
  for (const q of numbers) for (const [x, y] of corners(q)) assert.ok(x >= 0 && y >= 0 && x <= W && y <= H, "a number is cut by the edge");
  const lines = land.lines.map(l => l.course.map(p => [V.X(p.x), V.Y(p.y)]));
  let onLine = 0, onNumber = 0;
  for (const [x, y, r] of arcs) {
    if (lines.some(P => P.some((b, i) => i && Math.min(b[0], P[i - 1][0]) < x + r && Math.max(b[0], P[i - 1][0]) > x - r && toSeg(x, y, P[i - 1], b) < r))) onLine++;
    if (numbers.some(({ o, box: [a, b, w, h] }) => { const dx = x - o[0], dy = y - o[1], u = dx * Math.cos(o[2]) + dy * Math.sin(o[2]), v = dy * Math.cos(o[2]) - dx * Math.sin(o[2]); return Math.hypot(Math.max(a - u, 0, u - a - w), Math.max(b - v, 0, v - b - h)) < r; })) onNumber++;
  }
  assert.equal(onLine, 0, "crowns on a road or stream"); assert.equal(onNumber, 0, "crowns on a number");
  /* the same ground with the sheet's edge through each number: the plants that both draw must be the same ones */
  let cuts = 0;
  for (const q of numbers.slice(0, 24)) for (const side of [0, 1, 2, 3]) {
    const c = corners(q), cx = (c[0][0] + c[3][0]) / 2, cy = (c[0][1] + c[3][1]) / 2, wx = V.x0 + cx / PPM, wy = V.y1 - cy / PPM, s = 1.5, e = .03;
    const v = side === 0 ? view(wx - e, wx + s, wy - s, wy + s) : side === 1 ? view(wx - s, wx + e, wy - s, wy + s) : side === 2 ? view(wx - s, wx + s, wy - e, wy + s) : view(wx - s, wx + s, wy - s, wy + e);
    if (v.x0 < V.x0 || v.x1 > V.x1 || v.y0 < V.y0 || v.y1 > V.y1) continue; cuts++;
    const inside = (x, y) => x > v.x0 + .3 * (side !== 0) + .02 && x < v.x1 - .3 * (side !== 1) - .02 && y > v.y0 + .3 * (side !== 2) + .02 && y < v.y1 - .3 * (side !== 3) - .02;
    const set = (list, w) => new Set(list.map(([x, y, r]) => [w.x0 + x / PPM, w.y1 - y / PPM, r]).filter(([x, y]) => inside(x, y)).map(p => p.map(n => n.toFixed(3)).join()));
    const a = set(arcs, V), b = set(record(land, v).arcs, v), odd = [...a].filter(k => !b.has(k)).length + [...b].filter(k => !a.has(k)).length;
    assert.ok(odd <= a.size * .002, `edge beside a number at ${wx.toFixed(2)}, ${wy.toFixed(2)}, side ${side}: ${odd} of ${a.size} circles differ`);
  }
  console.log(`PASS ${name}: ${arcs.length} circles, ${numbers.length} numbers, ${cuts} edges beside a number`);
} catch (e) { failed++; console.log(`FAIL ${name}: ${e.message}`); }
process.exit(failed ? 1 : 0);
