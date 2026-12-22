/* The small streams (flow.mjs) on a made-up world: node tools/test/flow.mjs. Needs no data.
   Checks that every stream runs down to the sea, the survey's edge or the GM's own water, that sheets and encounter maps which share ground share
   its streams, that a village stays dry, and that the GM's creek stays the bigger one. */
import assert from "node:assert/strict";
const at = f => import(new URL("../../scripts/" + f, import.meta.url));
const L = await at("land.mjs"), S = await at("survey.mjs"), F = await at("flow.mjs"), E = await at("encounter.mjs");
const w = 220, h = 160, seed = 77, origin = { x: 120.25, y: 80.5 }, cells = new Uint8Array(w * h);
for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const n = L.fbm(i / 14, j / 14, 3, 5), shore = 18 + 14 * L.fbm(j / 20, 3.3, 2, 6);
  cells[j * w + i] = i < shore ? 2 << 4 : i > 175 && n > .5 ? (n > .62 ? 4 : 3) << 4 : Math.hypot(i - 90, j - 40) < 4 ? 2 << 4 : n > .55 ? 1 << 4 : n < .36 ? 5 << 4 | 9 : 8; }
const survey = { w, h, cells, ...S.surveyDistances(cells, w, h) }, { slice, ground } = F.worldReader(survey, origin, seed);
const raw = [{ id: "creek-1", kind: "creek", pts: [{ x: 30, y: 18 }, { x: 18, y: 8 }, { x: 6, y: 2 }, { x: -8, y: -6 }, { x: -22, y: -9 }] }, { id: "road-1", kind: "road", pts: [{ x: -40, y: 20 }, { x: 0, y: 3 }, { x: 50, y: -12 }] }];
const own = raw.filter(L.isStream), P = L.streamProfiles(own.map(l => ({ course: L.lineCourse(l, seed), ground, inside: slice.inside })));
const lines = raw.map(l => L.isStream(l) ? { ...l, profile: { ...P[own.indexOf(l)], of: L.profileKey(raw, seed) } } : l), pins = [{ id: "v", kind: "village", x: 2, y: -14 }];
const input = { survey, origin, seed, lines, pins }, opt = { ground, seed, lines, streamFt: E.streamFt };
const T0 = performance.now(), flow = await F.worldFlow(input), ms = Math.round(performance.now() - T0), all = F.streamsIn(flow, { x0: -110, x1: 90, y0: -70, y1: 70 }, opt);
let failed = 0; const test = (name, fn) => { try { fn(); console.log("PASS", name); } catch (e) { failed++; console.log("FAIL", name, "\n", e.message); } };
const key = p => [p.x, p.y, p.h, p.cut, p.run].join(), miles = l => l.pts.reduce((t, p, i) => t + (i ? Math.hypot(p.x - l.pts[i - 1].x, p.y - l.pts[i - 1].y) : 0), 0);
const DX = [1, -1, 0, 0, 1, 1, -1, -1], DY = [0, 0, 1, -1, 1, -1, 1, -1];

test(`streams run, about a mile of them to every six square miles (${all.length} streams, ${Math.round(all.reduce((t, l) => t + miles(l), 0))} miles, ${ms} ms)`, () => {
  const land = survey.sea.reduce((n, v) => n + (v > 0), 0), share = all.reduce((t, l) => t + miles(l), 0) / land; assert.ok(all.length > 20 && share > .1 && share < .3, String(share)); });
test("each mile's water reaches the sea, the edge or the GM's own water, and no bed lies under the next one down", () => {
  for (let k = 0; k < w * h; k++) { if (!flow.area[k]) continue; let c = k, n = 0;
    for (; flow.area[c] && flow.dir[c] < 8; n++) { assert.ok(n < w * h, "a loop"); const q = c + DX[flow.dir[c]] + w * DY[flow.dir[c]]; if (flow.area[q]) assert.ok(flow.bed[q] <= flow.bed[c], "uphill"); c = q; }
    assert.ok([8, 9, 15].includes(flow.dir[c]), `a stream stops on land at ${c}`); } });
test("no finished stream climbs, and every number is one", () => { for (const l of all) l.pts.forEach((p, i) => { for (const v of Object.values(p)) assert.ok(Number.isFinite(v)); if (i) { assert.ok(p.h <= l.pts[i - 1].h, `${l.id} climbs`); assert.ok(Math.hypot(p.x - l.pts[i - 1].x, p.y - l.pts[i - 1].y) < .6, `${l.id} jumps`); } }); });
test("frames that share ground share its streams, and none is missing from the smaller", () => { const whole = new Set(all.flatMap(l => l.pts.map(key)));
  for (let q = 0; q < 30; q++) { const x = -90 + (q * 37) % 160, y = -50 + (q * 23) % 100, r = 1 + q % 6, part = new Set(F.streamsIn(flow, { x0: x - r, x1: x + r, y0: y - r, y1: y + r }, opt).flatMap(l => l.pts.map(key)));
    for (const k of part) assert.ok(whole.has(k), `a point of its own near ${x}, ${y}`);
    for (const p of all.flatMap(l => l.pts)) if (Math.abs(p.x - x) < r && Math.abs(p.y - y) < r) assert.ok(part.has(key(p)), `a point missing near ${x}, ${y}`); } });
test("streams join the GM's creek on its course and at its height, never cross it, and are smaller than it is there", () => { const c = L.heightCourse(L.lineCourse(own[0], seed)), H = P[0].h; let joins = 0;
  const side = (p, q, a) => (q.x - p.x) * (a.y - p.y) - (q.y - p.y) * (a.x - p.x);
  for (const l of all) { for (let i = 1; i < l.pts.length - 1; i++) for (let n = 1; n < c.length; n++) { const [a, b, p, q] = [l.pts[i - 1], l.pts[i], c[n - 1], c[n]]; assert.ok(!(side(a, b, p) * side(a, b, q) < 0 && side(p, q, a) * side(p, q, b) < 0), `${l.id} crosses the creek`); }
    if (!l.joins) continue; joins++; const e = l.pts.at(-1); let run = 0, best = { d: 9 }; c.forEach((p, i) => { run += i ? Math.hypot(p.x - c[i - 1].x, p.y - c[i - 1].y) : 0; const d = Math.hypot(p.x - e.x, p.y - e.y); if (d < best.d) best = { d, run, h: H[i] }; });
    assert.ok(best.d < .15, `${l.id} ends ${best.d} mi off`); assert.ok(e.h >= best.h - 1 && e.h <= best.h + 3, `${l.id} at ${e.h}, creek at ${best.h}`); assert.ok(e.run <= Math.max(1.5, best.run + .5), `${l.id} is bigger: ${e.run} against ${best.run}`); }
  assert.ok(joins > 2, `only ${joins} joins`); });
test("the creek's water runs on past its last point", () => { const e = L.lineCourse(own[0], seed).at(-1); assert.ok(all.some(l => l.pts.some(p => Math.hypot(p.x - e.x, p.y - e.y) < .02))); });
test("no stream runs through a village", () => { for (const l of all) for (const p of l.pts) assert.ok(Math.hypot(p.x - 2, p.y + 14) > .8, l.id); });
test("the record goes into a picture and back unchanged", () => { const px = new Uint8ClampedArray(w * h * 4); F.flowToPixels(flow, px); const G = F.flowFromPixels(px, w, h, origin); for (const k of ["dir", "area", "bed"]) assert.deepEqual(G[k], flow[k]); });
test("an encounter map on a stream has it, and one twice as tall has the same one", () => {
  const from = (b, m) => S.surveySlice(survey, { origin }, { x0: b.x0 - m, x1: b.x1 + m, y0: b.y0 - m, y1: b.y1 + m });
  for (const l of [all.find(l => l.joins), ...all.filter(l => l.pts.length > 30).slice(0, 4)]) { const c = l.joins ? l.pts.at(-1) : l.pts[l.pts.length >> 1], ft = 1 / 5280;
    const plan = rows => { const cy = c.y - (rows - 40) / 2 * 5 * ft, b = { x0: c.x - .1, x1: c.x + .1, y0: cy - rows * ft * 2.5, y1: cy + rows * ft * 2.5 };
      return E.planEncounter({ seed, slice: from(b, 1.5), paint: "", lines: [...lines, ...F.streamsIn(flow, { x0: b.x0 - 3, x1: b.x1 + 3, y0: b.y0 - 3, y1: b.y1 + 3 }, opt)], pins }, { cx: c.x, cy, cols: 40, rows, yearFrac: .5, features: [] }); };
    const a = plan(40), b = plan(80); let wet = 0; for (let v = 5; v < 200; v += 5) for (let u = 5; u < 200; u += 5) { const p = a.waterAt(u, v), q = b.waterAt(u, v); wet += p > 0; assert.ok(Math.abs(p - q) < 1e-4, `${l.id} at ${u}, ${v}: ${p} and ${q}`); } assert.ok(wet > 8, `${l.id} is dry (${wet})`); } });
console.log(failed ? `flow: ${failed} failed` : "flow: all passed"); process.exit(failed ? 1 : 0);
