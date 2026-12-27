/* Everything that can be checked with no browser, no Foundry and no private data: node tools/test/unit.mjs [name part]
   The expected answers were worked out by hand from the README, the dialog's own words and DEVELOPING.md, not from the code. */
import assert from "node:assert/strict";
import * as E from "../../scripts/encounter.mjs";
import * as R from "../../scripts/rules.mjs";
import { T, decodePaint, encodePaint, buildLand, snowlineAt, lineCourse, streamProfiles, heightCourse, paintSet, hash, profileKey, groundReader } from "../../scripts/land.mjs";
import { makeSliceReader, decodeCells, encodeCells } from "../../scripts/survey.mjs";
import { paintGround } from "../../scripts/render.mjs";
import { WORLD, SPOTS } from "./world.mjs";
const only = process.argv[2], F = 5280; let ran = 0, failed = 0;
const test = (name, fn) => { if (only && !name.includes(only)) return; ran++; try { fn(); console.log("PASS", name); } catch (e) { failed++; console.log("FAIL", name, "\n    ", String(e.message).split("\n").slice(0, 6).join("\n     ")); } };
const feats = (text, cx, cy, sq = 40) => E.parseNotes(text).features.map(f => ({ ...f, x: cx + (f.fx - .5) * sq * 5 / F, y: cy - (f.fy - .5) * sq * 5 / F }));
const plan = (spot, o = {}) => { const [cx, cy] = Array.isArray(spot) ? spot : SPOTS[spot]; return E.planEncounter(WORLD, { cx, cy, cols: 40, rows: 40, yearFrac: .5, ...o, features: o.notes ? feats(o.notes, cx, cy) : o.features }); };

/* ---------- the notes box ---------- */
const place = { north: [.5, .2], south: [.5, .8], east: [.8, .5], west: [.2, .5], ne: [.78, .22], nw: [.22, .22], se: [.78, .78], sw: [.22, .78], middle: [.5, .5] };
const water = k => k === "stream" || k === "river";   /* a line: north and south are the same way */
const deg = a => a == null ? null : Math.round(a * 180 / Math.PI);
for (const [text, want, unknown = 0] of [
  ["a pond in the north-east, a stand of dead trees, a cave entrance on the west side facing east", [["pond", "ne"], ["dead"], ["cave", "west", 0]]],   /* the dialog's own example */
  ["a cave entrance on the west side facing north-east", [["cave", "west", -45]]],
  ["a cave in the south-east corner opening to the north", [["cave", "se", -90]]],
  ["a north-facing cave in the east", [["cave", "east", -90]]],
  ["a lake, in the north", [["lake", "north"]]], ["ruins, on the west side", [["ruins", "west"]]],
  ["a stream running north", [["stream", null, -90]]], ["a stream running north-south on the west side", [["stream", "west", 90]]], ["a stream running east to west in the south", [["stream", "south", 0]]],
  ["a river from north to south", [["river", null, 90]]],
  ["a campsite near a pond in the east", [["camp", "east"], ["pond", "east"]]], ["a fallen tree across a stream", [["fallen"], ["stream"]]],
  ["a stone bridge over the river", [["river"]], 1],
  ["no ponds", [], 1], ["it is spring", [], 1], ["spring flowers", [], 1], ["a hot spring", [["pond"]]],
  ["a fallen stone wall", [["ruins"]]], ["the dead king's standing stones", [["stones"]]], ["a fallen tree", [["fallen"]]],
  ["two ponds", [["pond"], ["pond"]]], ["three standing stones", [["stones"]]],
  ["top right cave", [["cave", "ne"]]], ["northwest: ruins", [["ruins", "nw"]]], ["a pond in the center", [["pond", "middle"]]],
  ["a campsite with a cold fire", [["camp"]]], ["a campsite in the middle, no fire", [["camp", "middle"]]], ["a dead campfire", [["camp"]]],
  ["a tree-wide clearing", [["clearing"]]], ["", []]
]) test(`notes: "${text}"`, () => {
  const r = E.parseNotes(text); assert.deepEqual(r.features.map(f => f.kind), want.map(w => w[0]));
  want.forEach(([, p, a], k) => { const f = r.features[k]; if (p) assert.deepEqual([f.fx, f.fy], place[p]); if (a !== undefined) assert.equal(water(f.kind) ? (deg(f.ang) + 180) % 180 : deg(f.ang) + 0, water(f.kind) ? (a + 180) % 180 : a); });
  assert.equal(r.unknown.length, unknown);
});
test("notes: every feature's fire, and a wide place stays on the map", () => {
  assert.deepEqual(["a campsite", "a campsite with a cold fire", "a campsite, no fire", "a burnt-out camp"].map(t => E.parseNotes(t).features[0].fire), ["lit", "cold", "none", "cold"]);
  for (const k of ["two ponds on the far north edge", "four caves in the west", "three camps in the south-east"]) for (const f of E.parseNotes(k).features) assert.ok(f.fx >= .05 && f.fx <= .95 && f.fy >= .05 && f.fy <= .95, k);
});

/* ---------- seasons and heights (0.18.0) ---------- */
const day = (m, d) => (((Date.UTC(2025, m - 1, d) - Date.UTC(2025, 0, 20)) / 864e5 / 365) % 1 + 1) % 1;   /* a date as a share of the year from the coldest day */
test("season: no autumn colour in August at any height or latitude that grows trees; all of it by mid-October", () => {
  for (const [e, y] of [[400, 0], [1500, 0], [2223, -43], [3500, 0], [4500, 0], [300, 400], [100, 780]]) for (const d of [1, 9, 15]) assert.equal(E.seasonState(day(8, d), e, y).autumn, 0, `${e} ft, y ${y}, ${d} August`);
  assert.ok(E.seasonState(day(10, 18), 400, 0).autumn > .95); assert.equal(E.seasonState(day(7, 20), 4500, 0).leaf, 1); assert.equal(E.seasonState(day(1, 20), 400, 0).leaf, 0);
  const turn = e => { for (let d = 0; d < 365; d++) if (E.seasonState(d / 365, e, 0).autumn > .5) return d; }; assert.ok(turn(4000) < turn(2000) && turn(2000) < turn(400), "higher ground turns first");
});
test("season: snow lasts the summer only above the snowline, and lies everywhere there in winter", () => {
  for (const y of [-300, 0, 500, 1150]) { const L = snowlineAt(y); assert.equal(E.seasonState(.5, L - 500, y).snow, 0); assert.ok(E.seasonState(.5, L + 500, y).snow > .9); if (L > 1500) assert.ok(E.seasonState(0, L - 1000, y).snow > .9); }
  assert.ok(Math.abs(snowlineAt(1150) - 2375) < 1, "2,375 ft at 70 degrees north"); assert.equal(snowlineAt(0), 7000);
});
test("painted snow: bare rock in summer, white in winter, and no square costs more or less for it", () => {
  assert.ok(E.readPlan(plan("snow", { yearFrac: .5 })).grids.terrain.every(v => v === T.snow), "a wide range above the snowline keeps its snow all summer");
  const W1 = { ...WORLD, slice: { ...WORLD.slice, mass: "1*3600" } }, at = { cx: SPOTS.snow[0], cy: SPOTS.snow[1], cols: 40, rows: 40 }, a = E.planEncounter(W1, { ...at, yearFrac: .5 }), b = E.planEncounter(W1, { ...at, yearFrac: 0 }), ra = E.readPlan(a), rb = E.readPlan(b), only = (r, t) => r.grids.terrain.every(v => v === t);
  assert.ok(a.land.elevAt(...SPOTS.snow) < snowlineAt(14)); assert.ok(only(ra, T.crag), "rock in summer"); assert.ok(only(rb, T.snow), "snow in winter");
  assert.deepEqual(ra.grids.cost, rb.grids.cost); assert.deepEqual(ra.things, rb.things);
  /* the same white far north, on low ground, is tundra: open rough ground */
  const flat = { ...WORLD, slice: { ...WORLD.slice, y1: 1030 } }, n = E.readPlan(E.planEncounter(flat, { cx: SPOTS.snow[0], cy: 1014, cols: 40, rows: 40, yearFrac: .5 })); assert.ok(only(n, T.rough), "tundra");
  /* snow the GM paints by hand stays */
  const rows = new Map(); for (let j = 100; j < 124; j++) rows.set(j, [[-130, 24, T.snow]]); assert.ok(only(E.readPlan(E.planEncounter({ ...WORLD, paint: encodePaint(rows) }, { cx: -14.75, cy: 14, cols: 40, rows: 40, yearFrac: .5 })), T.snow), "hand-painted snow");
});
test("a creek never runs uphill, its course and the terrain stay, and ground far from it keeps its height", () => {
  const o = { seed: WORLD.seed, frame: { x0: -29, x1: 0, y0: -8, y1: 20 }, slice: makeSliceReader(WORLD.slice) }, L = buildLand({ ...o, lines: WORLD.lines }), dry = buildLand({ ...o, lines: [WORLD.lines[1]] });
  const c = L.lines[0].course, h = c.filter(p => p.x > -28).map(p => L.elevAt(p.x, p.y)), d = h[0] > h[h.length - 1] ? h : h.reverse(); let lo = 1e9, climb = 0, was = 0, lo2 = 1e9;
  for (const v of d) { climb = Math.max(climb, v - lo); lo = Math.min(lo, v); } const h2 = c.filter(p => p.x > -28).map(p => dry.elevAt(p.x, p.y)), e = h2[0] > h2[h2.length - 1] ? h2 : h2.reverse(); for (const v of e) { was = Math.max(was, v - lo2); lo2 = Math.min(lo2, v); }
  assert.ok(climb < 4, `climbs ${climb} ft`); assert.ok(was > 15, `the bare ground would have made it climb ${was} ft`);
  for (let k = 0; k < L.elev.length; k++) { const x = (L.i0 + k % L.gw + .5) / 8, y = (L.j1 - Math.floor(k / L.gw) - .5) / 8; if (c.every(p => Math.hypot(p.x - x, p.y - y) > 1.8)) assert.equal(L.elev[k], dry.elev[k]); assert.ok(L.elev[k] <= dry.elev[k] + .01, "never raised"); }
});
const withProfile = (W, lines) => { const S = makeSliceReader(W.slice), on = lines.filter(l => l.kind !== "road"), P = streamProfiles(on.map(l => ({ course: lineCourse(l, W.seed), ground: groundReader(S, W.seed), inside: S.inside }))), of = profileKey(lines, W.seed); return on.map((l, i) => ({ ...l, profile: { ...P[i], of } })); };
/* the largest climb along a course, walked downstream */
const climbOf = (L, l) => { const h = l.course.filter(p => p.x > L.x0 + 1.5 && p.x < L.x1 - 1.5 && p.y > L.y0 + 1.5 && p.y < L.y1 - 1.5).map(p => L.elevAt(p.x, p.y)); const q = l.profile.h.filter(v => v != null); if (q[0] < q.at(-1)) h.reverse(); let lo = 1e9, c = 0; for (const v of h) { c = Math.max(c, v - lo); lo = Math.min(lo, v); } return c; };
test("a river past the foot of a range makes no cliff", () => {
  const river = [{ id: "r", kind: "river", pts: [{ x: -1.5, y: -20 }, { x: -1.5, y: 20 }] }], o = { seed: WORLD.seed, frame: { x0: -8, x1: 8, y0: -18, y1: 18 }, slice: makeSliceReader(WORLD.slice) }, L = buildLand({ ...o, lines: river }), dry = buildLand(o);
  const c = L.lines[0].course; let worst = 0, cut = 0, old = 0, top = 0; for (let j = 0; j < L.gh; j++) for (let i = 1; i < L.gw; i++) { const k = j * L.gw + i, st = q => Math.abs(q.elev[k] - q.elev[k - 1]); old = Math.max(old, st(dry)); const x = (L.i0 + i + .5) / 8, y = (L.j1 - j - .5) / 8, d = Math.min(...c.map(p => Math.min(Math.hypot(p.x - x, p.y - y), Math.hypot(p.x - x + .125, p.y - y)))); if (d > .93) worst = Math.max(worst, st(L) - st(dry)); else top = Math.max(top, st(L)); cut = Math.max(cut, dry.elev[k] - L.elev[k]); }
  assert.ok(cut > 100, "the river does cut"); assert.ok(top <= old, "its gorge is no steeper than the range itself"); assert.ok(worst < 500, `at the valley's edge a step grew by ${worst} ft in one cell`);
});
test("where a stream joins a river, neither runs uphill", () => {
  let n = 0; const S = makeSliceReader(WORLD.slice), G = groundReader(S, WORLD.seed);
  for (let q = 0; q < 60; q++) { const y = -20 + q * .66, main = { id: "m", kind: "river", pts: [{ x: -3, y }, { x: -15, y: y + 2 }, { x: -28, y }] }, c = lineCourse(main, WORLD.seed), j = c[Math.floor(c.length * (.3 + .4 * (q % 7) / 7))];
    for (const sg of [1, -1]) { const src = { x: j.x + 2, y: j.y + sg * 6 }; if (Math.abs(src.y) > 26 || G(src.x, src.y).e < G(j.x, j.y).e + 60) continue; n++;
      const L = buildLand({ seed: WORLD.seed, frame: { x0: -29.5, x1: 0, y0: -28, y1: 28 }, slice: S, lines: withProfile(WORLD, [main, { id: "t", kind: "creek", pts: [src, { x: (src.x + j.x) / 2, y: (src.y + j.y) / 2 }, { x: j.x, y: j.y }] }]) });
      for (const l of L.lines) { const up = climbOf(L, l), h = l.profile.h.filter(v => v != null); if (h[0] < h.at(-1)) h.reverse(); assert.ok(h.every((v, i) => !i || v <= h[i - 1] + .06), 'the bed itself climbs');
        /* the ground is read by the eighth of a mile, so a torrent dropping hundreds of feet can read a little uneven */
        assert.ok(up < Math.max(8, .12 * (h[0] - h.at(-1))), `${l.kind} climbs ${up.toFixed(1)} ft (${q}, ${sg})`); } } }
  assert.ok(n > 20, `${n} joins`);
});
test("no stream's valley digs away another's bed, however they meet, cross or pass", () => {
  const S = makeSliceReader(WORLD.slice), R = k => hash(k, 5, 77); let n = 0;
  for (let q = 0; q < 24; q++) { const line = (id, k) => ({ id, kind: k % 2 ? "river" : "creek", pts: [{ x: -28, y: -24 + 48 * R(k) }, { x: -15, y: -24 + 48 * R(k + 1) }, { x: -2, y: -24 + 48 * R(k + 2) }] });
    const L = buildLand({ seed: WORLD.seed, frame: { x0: -29.5, x1: 0, y0: -28, y1: 28 }, slice: S, lines: withProfile(WORLD, [line("a", q * 7), line("b", q * 7 + 3), line("c", q * 7 + 31)]) });
    for (const l of L.lines) { const up = climbOf(L, l), h = l.profile.h.filter(v => v != null); if (h[0] < h.at(-1)) h.reverse(); assert.ok(up < Math.max(35, .12 * (h[0] - h.at(-1))), `${l.id} climbs ${up.toFixed(1)} ft (${q})`); n++; } }
  assert.equal(n, 72);
});
test("a river painted as water keeps its fall, and every sheet agrees on it", () => {
  const c = lineCourse(WORLD.lines[0], WORLD.seed), P = new Map(); for (const p of heightCourse(c)) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) paintSet(P, Math.floor(p.x * 8) + a, Math.floor(p.y * 8) + b, T.water);
  const at = f => buildLand({ seed: WORLD.seed, frame: f, slice: makeSliceReader(WORLD.slice), paint: P, lines: withProfile(WORLD, WORLD.lines) }), a = at({ x0: -29, x1: -8, y0: -6, y1: 14 }), b = at({ x0: -14, x1: 0, y0: -6, y1: 14 });
  for (let x = -13.9; x < -8.1; x += .125) for (let y = -5.9; y < 13.9; y += .125) assert.equal(a.elevAt(x, y), b.elevAt(x, y));
  const h = a.lines[0].profile.h.filter(v => v != null), e = c.filter(p => p.x > -28.5 && p.x < -8.5).map(p => a.elevAt(p.x, p.y)); assert.ok(Math.max(...e) - Math.min(...e) > .4 * (Math.max(...h) - Math.min(...h)), "not one flat trench"); assert.ok(climbOf(a, a.lines[0]) < 6);
});
test("a lake on a river is level, and no higher than the river that feeds it", () => {
  const rows = new Map(); for (let j = 8; j < 34; j++) rows.set(j, [[-130, 20, T.water]]);
  for (const paint of ["", encodePaint(rows)]) { const cells = decodeCells(WORLD.slice.data, 3600); if (!paint) for (let j = 25; j < 29; j++) for (let i = 13; i < 17; i++) cells[j * 60 + i] = 2 << 4; const W = { ...WORLD, slice: { ...WORLD.slice, data: encodeCells(cells) } };
    const L = buildLand({ seed: W.seed, frame: { x0: -29.5, x1: 0, y0: -8, y1: 20 }, slice: makeSliceReader(W.slice), paint, lines: withProfile(W, WORLD.lines) }), l = L.lines[0], lake = []; for (const p of l.course) if (L.tAt(p.x, p.y) === T.water) lake.push(L.elevAt(p.x, p.y));
    assert.ok(lake.length > 5, "the creek crosses the lake"); assert.ok(Math.max(...lake) - Math.min(...lake) < (paint ? 40 : 1), `level: ${Math.min(...lake)} to ${Math.max(...lake)}`); assert.ok(climbOf(L, l) < 6, `climbs ${climbOf(L, l)} ft`); }
});
test("stream heights worked out for other lines are not used", () => {
  const o = { seed: WORLD.seed, frame: { x0: -29, x1: 0, y0: -8, y1: 20 }, slice: makeSliceReader(WORLD.slice) }, [l] = withProfile(WORLD, WORLD.lines), bad = { ...l, profile: { ...l.profile, h: l.profile.h.map(() => 1), of: 7 } };
  assert.deepEqual(buildLand({ ...o, lines: [bad] }).elev, buildLand({ ...o, lines: [WORLD.lines[0]] }).elev);
});
test("rock painted by hand stays rock above the snowline, and rock that high is snow for every reader", () => {
  const high = { ...WORLD, slice: { ...WORLD.slice, y1: 1030 } }, rows = new Map(); for (let j = 8060; j < 8140; j++) rows.set(j, [[20, 60, T.crag]]);
  const at = { cx: SPOTS.rock[0], cy: 1012, cols: 40, rows: 40, yearFrac: .5 }, share = (d, k) => E.readPlan(E.planEncounter(d, at)).grids.terrain.filter(t => t === k).length / 1600;
  assert.ok(share(high, T.snow) > .95, `snow ${share(high, T.snow)}`); assert.ok(share({ ...high, paint: encodePaint(rows) }, T.crag) > .95, "painted rock");
});
test("high grass is green at midsummer", () => { for (const e of [1000, 4000, 5500, 6500]) assert.ok(E.seasonState(.5, e, 0).dormant < .05, `${e} ft`); assert.ok(E.seasonState(0, 1000, 0).dormant > .9, "and straw in winter"); });
test("a creek has the same bed on two sheets and on an encounter map, given its whole profile", () => {
  const S = makeSliceReader(WORLD.slice), lines = withProfile(WORLD, WORLD.lines), at = f => buildLand({ seed: WORLD.seed, frame: f, slice: S, lines });
  const a = at({ x0: -20, x1: -8, y0: -4, y1: 10 }), b = at({ x0: -12, x1: 2, y0: -4, y1: 10 }); for (let x = -11.9; x < -8.1; x += .125) for (let y = -3; y < 9; y += .125) assert.equal(a.elevAt(x, y), b.elevAt(x, y));
});
test("contour lines: one weight each, dark on every 500 ft, also where the step changes", () => { for (const down of [false, true]) {
  /* a plain slope from 2,000 to 5,600 ft, west to east; read the ground's darkness along one row */
  const gw = 200, gh = 40, n = gw * gh, elev = Float32Array.from({ length: n }, (_, k) => 2000 + (down ? gw - 1 - k % gw : k % gw) * 18), z = new Float32Array(n), land = { terrain: new Uint8Array(n).fill(T.crag), elev, base: z, relief: z, wet: z, shore: z, byHand: new Uint8Array(n), gw, gh, i0: 0, j1: 40, s: 1 };
  const w = 6000, h = 60, ppm = 240, buf = new Uint32Array(w * h), none = new Uint32Array(w * h), V = { ppm, wx: x => x / ppm, wy: y => 2.5 - y / ppm }; paintGround(land, buf, w, h, V); paintGround({ ...land, style: { hills: "marks" } }, none, w, h, V);
  const lum = v => (v & 255) + (v >> 8 & 255) + (v >> 16 & 255), seen = {};
  for (let y = 4; y < h; y++) for (const ft of [2100, 2500, 2750, 3000, 4500, 4750, 5000, 5500]) { const f = (ft - 2000) / 18, x0 = Math.round(((down ? gw - 1 - f : f) + .5) / 8 * ppm); let dark = 0; for (let x = x0 - 3; x <= x0 + 3; x++) { const g = lum(none[y * w + x]); dark = Math.max(dark, 1 - (lum(buf[y * w + x]) - 126) / Math.max(1, g - 126)); } (seen[ft] ??= []).push(dark); }
  for (const [ft, v] of Object.entries(seen)) { const lo = Math.min(...v), hi = Math.max(...v); assert.ok(ft % 500 ? hi < .6 : lo > .6, `${ft} ft: ${lo.toFixed(2)} to ${hi.toFixed(2)}`); }
} });
test("fallen logs lie in the woods, clear of trunks, stumps, water and road", () => {
  let n = 0; for (const [cx, cy] of [[-25, 14], [-26, 20], [-24, 4.4], [-25, -8]]) for (const decay of [0, 1]) { const p = E.planEncounter(WORLD, { cx, cy, cols: 60, rows: 60, yearFrac: .5, tune: { decay, trees: -.3 } }); n += p.feats.logs.length;
    for (const g of p.feats.logs) for (let q = -.5; q <= .5; q += .1) { const u = g.u + Math.cos(g.ang) * g.len * q, v = g.v + Math.sin(g.ang) * g.len * q; assert.ok(p.waterAt(u, v) < 0, "in water"); assert.ok(p.roadAt(u, v) > 6, "on the road"); for (const t of [...p.feats.trees, ...(p.feats.stumps ?? [])]) assert.ok(Math.hypot(t.u - u, t.v - v) > (t.trunk ?? t.r), "through a trunk"); } }
  assert.ok(n > 60, `${n} logs`);
});

/* ---------- the land ---------- */
test("water on the World Map is water on the encounter map", () => {
  const p = plan("water"), r = E.readPlan(p), share = r.grids.water.reduce((a, b) => a + b, 0) / 1600;
  assert.ok(share > .95, `water share ${share}`); assert.ok(r.grids.cost.filter(c => c === 2).length > 1000, "deep in the middle of a lake");
});
test("a lake shore: dry, then wading, then deep, in that order", () => {
  /* walk east from the hills' dry land into a painted lake: 1 mile of water cells */
  const rows = new Map(); for (let j = 100; j < 124; j++) rows.set(j, [[-44, 16, T.water]]);
  const d = { ...WORLD, paint: encodePaint(rows) }, cy = 14; let shore = null;
  for (let x = -5.9; x < -5; x += .01) if (E.planEncounter(d, { cx: x, cy, cols: 10, rows: 10 }).terrainAt(x, cy) === T.water) { shore = x; break; }
  const p = E.planEncounter(d, { cx: shore, cy, cols: 60, rows: 60 }), c = E.squareCosts(p), n = k => c.filter(v => v === k).length;
  assert.ok(n(0) > 300 && n(1) > 60 && n(2) > 300, `dry ${n(0)}, wading ${n(1)}, deep ${n(2)}`);
  /* no dry square touches a deep one */
  let bad = 0; for (let j = 0; j < 60; j++) for (let i = 1; i < 60; i++) if (Math.abs(c[j * 60 + i] - c[j * 60 + i - 1]) === 2) bad++; assert.ok(bad < 12, `${bad} drops from dry to deep`);
});
test("lakes, ponds and swamp pools freeze in winter; the sea and running water don't", () => {
  const at = { cx: SPOTS.water[0], cy: SPOTS.water[1], cols: 40, rows: 40 }, half = 100, p = E.planEncounter(WORLD, at); assert.ok(p.waterAt(half, half) > 0 && p.stillAt(half, half), "the land's own lake");
  const salt = { ...WORLD, slice: { ...WORLD.slice, sea: "0*3600" } }, q = E.planEncounter(salt, at); assert.ok(q.waterAt(half, half) > 0 && !q.stillAt(half, half), "the sea");
  const old = { ...WORLD, slice: { ...WORLD.slice, sea: undefined, mass: undefined } }; assert.ok(E.planEncounter(old, at).stillAt(half, half), "a survey from before the sea was measured");
  const c = E.planEncounter(WORLD, { cx: -15, cy: 2, cols: 40, rows: 40 }); let wet = 0; for (let v = 2; v < 200; v += 4) for (let u = 2; u < 200; u += 4) if (c.waterAt(u, v) > 0) { wet++; assert.ok(!c.stillAt(u, v), "a creek"); } assert.ok(wet > 5);
  const n = plan("open", { notes: "a pond in the middle" }); assert.ok(n.stillAt(n.placed[0].u, n.placed[0].v)); });
test("no slider grows a tree in open water, or on ground that has none", () => {
  for (const s of ["water", "rock", "snow"]) for (const trees of [0, .3, 1]) { const t = plan(s, { tune: { trees } }); const n = t.feats.trees.filter(q => { const w = t.W(q.u, q.v), k = t.terrainAt(w.x, w.y); return t.waterAt(q.u, q.v) > 0 || [T.water, T.bad, T.crag, T.snow].includes(k); }).length; assert.equal(n, 0, `${s} at ${trees}`); }
});
test("the sliders' ends do what they say", () => {
  const count = (k, v, f) => f(plan("forest", { tune: { [k]: v } }));
  assert.equal(count("trees", -1, p => p.feats.trees.length), 0); assert.ok(count("trees", 1, p => p.feats.trees.length) > count("trees", 0, p => p.feats.trees.length));
  assert.equal(count("rocks", -1, p => p.feats.rocks.length), 0); assert.ok(count("rocks", 1, p => p.feats.rocks.length) > 100);
  const dead = p => p.feats.trees.filter(t => t.dead).length / p.feats.trees.length; assert.ok(count("decay", 1, dead) > .5); assert.equal(count("decay", -1, dead), 0);
});
/* ---------- growing a map moves nothing ---------- */
const inside = P => q => q.u >= 0 && q.v >= 0 && q.u < P.Wft && q.v < P.Hft;
function moved(P, Q) {
  const du = (P.x0 - Q.x0) * F, dv = (Q.y1 - P.y1) * F, out = [];
  for (const k of ["trees", "brush", "logs", "rocks", "stumps", "outcrops", "stones", "camps", "fallen", "caves"]) {
    const a = (P.feats[k] ?? []).filter(inside(P)), b = (Q.feats[k] ?? []).map(q => ({ ...q, u: q.u - du, v: q.v - dv }));
    for (const q of a) if (!b.some(z => Math.hypot(z.u - q.u, z.v - q.v) < .3 && z.kind === q.kind && Math.abs((z.face ?? z.ang ?? 0) - (q.face ?? q.ang ?? 0)) < .01 && !!z.dead === !!q.dead)) out.push(k);
  }
  for (let v = 2.5; v < P.Hft; v += 5) for (let u = 2.5; u < P.Wft; u += 5) if (P.waterAt(u, v) > .02 !== Q.waterAt(u + du, v + dv) > .02 && Math.abs(P.waterAt(u, v) - Q.waterAt(u + du, v + dv)) > .05) out.push("water");
  return [...new Set(out)];
}
const SIDES = [["east", 1, 0], ["west", -1, 0], ["north", 0, 1], ["south", 0, -1]];
for (const [name, spot, o] of [["a forest", "forest", {}], ["open ground, Tree cover full", "open", { tune: { trees: 1 } }], ["hills, Tree cover full", "hills", { tune: { trees: 1 } }], ["the creek", [-15, 2], {}], ["a lake shore", [19.6, 14], {}],
  ...["a stream", "a river", "a cave", "a cave in the middle", "a lake in the middle, ruins in the middle, a campsite in the middle", "a stream in the middle, standing stones in the middle", "two ponds, an outcrop, a fallen tree", "a huge lake in the east, ruins in the east, a campsite in the south-east"].map(n => [n, "open", { notes: n }])])
  test(`extend moves nothing: ${name}`, () => {
    const [cx, cy] = Array.isArray(spot) ? spot : SPOTS[spot], P = plan(spot, o);
    /* the scene keeps where features ended up, as drawEncounterScene does */
    const features = (o.notes ? feats(o.notes, cx, cy) : []).map((f, i) => P.placed[i].at ? { ...f, at: P.placed[i].at } : f);
    for (const [side, a, b] of SIDES) { const Q = E.planEncounter(WORLD, { cx: cx + a * 50 / F, cy: cy + b * 50 / F, cols: 40 + Math.abs(a) * 20, rows: 40 + Math.abs(b) * 20, yearFrac: .5, tune: o.tune, features }); assert.deepEqual(moved(P, Q), [], side); }
  });
test("extend changes no tree's kind where Tree cover fills open land", () => {   /* a tree the slider adds takes after its nearest real neighbour, on the map or off it */
  for (const [x, y] of [[-19.5, -1.7], [-7.6, -1.7], [-7.6, 16.6], [-5.9, 10.5]]) { const P = E.planEncounter(WORLD, { cx: x, cy: y, cols: 20, rows: 20, tune: { trees: 1 } }); assert.ok(P.feats.trees.length > 20);
    for (const [side, a, b] of SIDES) assert.deepEqual(moved(P, E.planEncounter(WORLD, { cx: x + a * 50 / F, cy: y + b * 50 / F, cols: 20 + Math.abs(a) * 20, rows: 20 + Math.abs(b) * 20, tune: { trees: 1 } })), [], `${x}, ${y} ${side}`); }
});
test("extend moves nothing beside a big creek that lies off the map", () => {
  const W2 = { ...WORLD, lines: [{ id: "brook", kind: "creek", pts: [{ x: -15, y: 29 }, { x: -14.5, y: 0 }, { x: -15, y: -29 }] }] }, c = heightCourse(lineCourse(W2.lines[0], W2.seed)); let near = 0;
  for (const y of [17.64, 5, -8, -20]) for (const sg of [1, -1]) for (const off of [112, 124, 140]) { const p = c.reduce((b, q) => Math.abs(q.y - y) < Math.abs(b.y - y) ? q : b), cx = p.x + sg * off / F, o = { cy: p.y, rows: 20, tune: { water: 1 } };
    const P = E.planEncounter(W2, { ...o, cx, cols: 20 }); near += P.feats.trees.length; assert.deepEqual(moved(P, E.planEncounter(W2, { ...o, cx: cx - sg * 50 / F, cols: 40 })), [], `${y} ${sg} ${off}`); }
  assert.ok(near > 0, "trees of the creek's strip stand on some of them");
});
test("a creek is about 30 ft wide 31 miles down, carries on across two drawn lines, and a road crosses it where it can be waded", () => {
  const width = (lines, cx, cy) => { const P = E.planEncounter({ ...WORLD, lines }, { cx, cy, cols: 20, rows: 20 }), l = P.lines.find(l => l.kind === "creek"); return Math.max(...l.pts.map(p => p.hw)) * 2; };
  const one = [{ id: "brook", kind: "creek", pts: [{ x: -15, y: 29 }, { x: -14.5, y: 0 }, { x: -15, y: -29 }] }], c = heightCourse(lineCourse(one[0], WORLD.seed)), h = P => P.lines.find(l => l.kind === "creek").pts.map(p => p.hw);
  let run = 0, at31 = null; const L = buildLand({ seed: WORLD.seed, frame: { x0: -18, x1: -12, y0: -29, y1: 29 }, slice: makeSliceReader(WORLD.slice), lines: one }), prof = L.lines[0].profile.h.filter(v => v != null), d = prof[0] < prof[prof.length - 1] ? c.slice().reverse() : c;
  for (let i = 1; i < d.length && !at31; i++) { run += Math.hypot(d[i].x - d[i - 1].x, d[i].y - d[i - 1].y); if (run >= 31) at31 = d[i]; }
  const w = width(one, at31.x, at31.y); assert.ok(w > 28.5 && w < 31.5, `${w}`);
  const road = { id: "way", kind: "road", pts: [{ x: at31.x - 4, y: at31.y }, at31, { x: at31.x + 4, y: at31.y }] }, rc = heightCourse(lineCourse(road, WORLD.seed)); let best = 1e9, x; for (const p of rc) for (const q of c) { const z = Math.hypot(p.x - q.x, p.y - q.y); if (z < best) { best = z; x = q; } }
  const P = E.planEncounter({ ...WORLD, lines: [...one, road] }, { cx: x.x, cy: x.y, cols: 60, rows: 60 }), cost = E.squareCosts(P), rl = P.lines.find(l => l.kind === "road"); let wet = 0;
  for (let k = 1; k < rl.pts.length; k++) { const a = rl.pts[k - 1], b = rl.pts[k], n = Math.ceil(Math.hypot(a.u - b.u, a.v - b.v)); for (let q = 0; q < n; q++) { const u = a.u + (b.u - a.u) * q / n, v = a.v + (b.v - a.v) * q / n; if (u < 0 || v < 0 || u >= 300 || v >= 300 || P.waterAt(u, v) <= 0) continue; wet++; assert.ok(cost[(v / 5 | 0) * 60 + (u / 5 | 0)] < 2, `deep on the road at ${u | 0}, ${v | 0}`); } }
  assert.ok(wet > 10, "the road crosses the creek");
});
test("built features stand on dry ground when there is any, and say so when there isn't", () => {
  for (const k of ["ruins", "a campsite", "standing stones", "a cave", "an outcrop"]) {
    const p = plan("open", { notes: `a lake in the middle, ${k} in the middle` }), f = p.placed[1]; assert.ok(!f.wet && p.waterAt(f.u, f.v) < 0, k);
    assert.ok(plan("water", { notes: `${k} in the middle` }).placed[0].wet, `${k} in a sea`); }
});
test("nothing grows through a fallen giant", () => { const p = plan("forest", { notes: "a fallen tree in the middle" }), g = p.feats.fallen[0], ca = Math.cos(g.ang), sa = Math.sin(g.ang);
  assert.equal(p.feats.trees.filter(t => Math.abs((t.u - g.u) * ca + (t.v - g.v) * sa) < g.len / 2 && Math.abs(-(t.u - g.u) * sa + (t.v - g.v) * ca) < g.w / 2).length, 0); });

/* ---------- pasted data ---------- */
test("paint: good rows pass and read back, damaged rows are refused before anything is saved", () => {
  for (const t of ["", "3:1*2*2", "-4:-10*3*5,2*1*0;7:1*1*9"]) { assert.equal(R.cleanPaint(t), t); decodePaint(t); }
  for (const t of ["5", "3:1*2*2;7", "3:", "3:1*2", "x", "3:1*2*2,"]) assert.throws(() => R.cleanPaint(t), /damaged/, t);
});
test("pins, lines and hexes: damaged ones are refused, unknown kinds fall back", () => {
  const pin = { id: "a", name: "x", kind: "zzz", x: 1, y: 2, icon: "https://x.example/a.png" }, [p] = R.cleanPins([pin]); assert.equal(p.kind, "site"); assert.equal(p.icon, null);
  for (const bad of [[{ ...pin, x: "q" }], [{ ...pin, id: "a b" }], "no", Array(301).fill(pin)]) assert.throws(() => R.cleanPins(bad));
  assert.throws(() => R.cleanLines([{ id: "l", pts: [{ x: 0, y: 0 }] }])); assert.throws(() => R.cleanHexes([])); assert.throws(() => R.cleanHexes([{ i: .5, j: 0 }])); assert.equal(R.cleanHexes(Array(60).fill({ i: 1, j: 1 })).length, 60);
});

/* ---------- gates ---------- */
const box = (x0, x1, y0, y1) => ({ x0, x1, y0, y1 }), hits = (p, r) => p.x > r.x0 && p.x < r.x1 && p.y > r.y0 && p.y < r.y1;
test("gates: two sheets side by side lead to each other at the same place", () => {
  const A = box(0, 20, 0, 20), B = box(14, 34, 0, 20), [g, ...more] = R.gatesOf(A, [{ id: "B", frame: B }]); assert.equal(more.length, 0);
  assert.deepEqual([g.side, g.to, g.gate, g.land], ["east", "B", box(19.5, 20, 0, 20), box(19.5, 20, 0, 20)]);
  assert.equal(R.gatesOf(A, [{ id: "C", frame: box(20.1, 40, 0, 20) }]).length, 0, "no shared ground, no gate");
  assert.equal(R.gatesOf(A, [{ id: "C", frame: box(5, 15, 5, 15) }]).length, 0, "a sheet inside this one");
});
test("gates: no point of a sheet lies in two, however many sheets meet", () => {
  const frames = [box(0, 20, 0, 20), box(14, 34, 8, 28), box(14, 34, -8, 12), box(-10, 6, 10, 30), box(5, 18, 16, 40), box(-30, 60, -30, 3)].map((frame, k) => ({ id: "s" + k, frame }));
  for (const A of frames) { const gs = R.gatesOf(A.frame, frames.filter(f => f !== A)); assert.ok(gs.length);
    for (let x = A.frame.x0 + .05; x < A.frame.x1; x += .1) for (let y = A.frame.y0 + .05; y < A.frame.y1; y += .1) { const n = gs.filter(g => hits({ x, y }, g.gate)).length; if (n > 1) assert.fail(`${A.id}: ${n} gates at ${x.toFixed(2)}, ${y.toFixed(2)}`); }
    for (const g of gs) { const B = frames.find(f => f.id === g.to).frame; for (const [a, b] of [["x0", "x1"], ["y0", "y1"]]) assert.ok(g.land[a] >= B[a] - 1e-6 && g.land[b] <= B[b] + 1e-6, "lands on the far sheet"); } }
});
test("gates: in a row of three the middle sheet isn't jumped over; and of sheets that share ground, each can be reached", () => {
  const name = (A, fs) => R.gatesOf(A.frame, fs.filter(f => f !== A)).map(g => g.to), row = [["A", 0, 20], ["B", 14, 34], ["C", 19, 39]].map(([id, a, b]) => ({ id, frame: box(a, b, 0, 20) }));
  assert.deepEqual(row.map(f => name(f, row).sort().join("")), ["B", "AC", "B"]);
  let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647; let bad = 0, n = 0;
  for (let k = 0; k < 400; k++) { const fs = [{ id: "0", frame: box(0, 20, 0, 20) }];   /* each new sheet overlaps the last by some miles, as sheets made from neighbouring hexes do */
    for (let i = 1; i < 4; i++) { const p = fs[i - 1].frame, dx = Math.round(rnd() * 28 - 14), dy = Math.round(rnd() * 28 - 14); if (Math.max(Math.abs(dx), Math.abs(dy)) < 6) { i--; continue; } fs.push({ id: String(i), frame: box(p.x0 + dx, p.x0 + dx + 20, p.y0 + dy, p.y0 + dy + 20) }); }
    const seen = new Set(["0"]), todo = [fs[0]]; while (todo.length) for (const t of name(todo.pop(), fs)) if (!seen.has(t)) { seen.add(t); todo.push(fs[+t]); } n++; if (seen.size < 4) bad++; }
  assert.ok(bad <= n * .02, `${bad} of ${n} layouts have a sheet no gate reaches`); });
test("where a thing stands and which way it faces, both named, in either order", () => {
  for (const [t, fx, ang] of [["a cave in the west facing east", .2, 0], ["a cave on the west side, facing east", .2, 0], ["an east-facing cave in the west", .2, 0], ["a cave in the east facing west", .8, Math.PI]]) { const [f] = E.parseNotes(t).features; assert.ok(Math.abs(f.fx - fx) < .01 && Math.abs(Math.abs(f.ang) - ang) < 1e-6, `${t}: ${f.fx}, ${f.ang}`); } });
test("a number counts only the thing it stands before", () => {
  const n = t => E.parseNotes(t).features.map(f => f.kind).join(" ");
  for (const [t, want] of [["a campsite for 4 people", "camp"], ["a camp of three tents", "camp"], ["a cave 3 squares wide", "cave"], ["a pond 4 squares across", "pond"], ["ruins of two towers", "ruins"], ["a pond 2 squares from the west edge", "pond"], ["two small ponds", "pond pond"], ["a couple of old ruined towers", "ruins ruins"], ["3 caves", "cave cave cave"]]) assert.equal(n(t), want, t); });
test("a ruin that stepped off a pond steps off a lake added on its new spot, and keeps its place otherwise", () => {
  const [x, y] = [-7.6, 16.6], at = { cx: x, cy: y, cols: 40, rows: 40 }, ruin = { kind: "ruins", x, y, size: 1 }, pond = { kind: "pond", x, y, size: 1 };
  const P = E.planEncounter(WORLD, { ...at, features: [ruin, pond] }), a = P.placed[0].at; assert.ok(a);
  const same = E.planEncounter(WORLD, { ...at, features: [{ ...ruin, at: a }, pond] }).placed[0].at; assert.deepEqual(same, a);
  const Q = E.planEncounter(WORLD, { ...at, features: [{ ...ruin, at: a }, pond, { kind: "lake", x: a.x, y: a.y, size: .65 }] }), b = Q.placed[0]; assert.ok(b.wet || Math.hypot(b.at.x - a.x, b.at.y - a.y) * F > 30); });
test("a point in a gate strip is moved just beside it, and stays on the sheet", () => {
  const strip = { x: 90, y: 0, width: 10, height: 100 }, top = { x: 0, y: 0, width: 90, height: 10 }, sheet = { x: 0, y: 0, width: 100, height: 100 };
  assert.deepEqual(R.outside({ x: 50, y: 50 }, [strip], sheet), { x: 50, y: 50 }); assert.deepEqual(R.outside({ x: 95, y: 50 }, [strip], sheet), { x: 89, y: 50 });
  const c = R.outside({ x: 95, y: 5 }, [strip, top], sheet); assert.ok(c.x < 90 && c.y > 10, JSON.stringify(c));
});

/* ---------- where a party can stand ---------- */
const ringAt = (x, y, r, n = 8) => [...Array(n)].map((_, k) => ({ ring: true, c: [x + Math.cos(k / n * 6.2832) * r, y + Math.sin(k / n * 6.2832) * r, x + Math.cos((k + 1) / n * 6.2832) * r, y + Math.sin((k + 1) / n * 6.2832) * r] }));
test("party: never inside a rock, across a wall, in deep water, on someone, or off the map; a big one gets its room", () => {
  const walls = [...ringAt(10, 10, 3.2), ...ringAt(12, 10, 3.2), { c: [14, 0, 14, 20] }], deep = new Set(["9,5", "10,5"]), taken = new Set(["10,14"]);
  assert.ok(!R.openSpace(9.5, 9.5, 1, walls), "wholly inside a rock"); assert.ok(!R.openSpace(13.5, 2, 1, walls)); assert.ok(R.openSpace(14, 2, 1, walls), "beside a wall on a grid line");
  const s = R.partySpots({ cols: 20, rows: 20, ci: 10, cj: 10, sizes: [1, 1, 2, 1, 1, 1], walls, deep, taken }); assert.ok(s.every(Boolean));
  const all = s.flatMap((q, k) => k === 2 ? [[0, 0], [1, 0], [0, 1], [1, 1]].map(([a, b]) => `${q.i + a},${q.j + b}`) : [`${q.i},${q.j}`]); assert.equal(new Set(all).size, all.length);
  for (const q of all) { assert.ok(!deep.has(q) && !taken.has(q), q); const [i, j] = q.split(",").map(Number); assert.ok(i >= 0 && j >= 0 && i < 20 && j < 20); }
});
test("party: slow ground is used when there is no other, deep water never; whoever doesn't fit is null", () => {
  const every = new Set([...Array(100)].map((_, k) => `${k % 10},${Math.floor(k / 10)}`)), o = { cols: 10, rows: 10, ci: 5, cj: 5, sizes: Array(6).fill(1) };
  assert.ok(R.partySpots({ ...o, slow: every }).every(Boolean)); assert.ok(R.partySpots({ ...o, deep: every }).every(q => q === null));
  const but3 = new Set([...every].slice(3)); assert.equal(R.partySpots({ ...o, deep: but3 }).filter(Boolean).length, 3);
});
test("party: comes in on the edge behind its heading, on the map at every size", () => {
  for (const st of [{ cols: 10, rows: 10 }, { cols: 120, rows: 12 }]) for (let a = 0; a < 6.3; a += .2) { const e = R.entrySquare(st, { x: Math.cos(a), y: Math.sin(a) }); assert.ok(e.ci >= 0 && e.cj >= 0 && e.ci < st.cols && e.cj < st.rows, JSON.stringify([st, a, e])); }
  assert.ok(R.entrySquare({ cols: 40, rows: 40 }, { x: 0, y: 1 }).cj > 30, "walking north, they come in from the south"); assert.ok(R.entrySquare({ cols: 40, rows: 40 }, null).cj > 30);
});

/* ---------- daylight ---------- */
test("daylight: noon is light and midnight dark at the origin, all year; polar day and night at the top of the world", () => {
  for (let f = 0; f < 1; f += 1 / 343) { const s = R.sunTimes(f, 0); assert.equal(R.darknessAt(12, s), 0); assert.equal(R.darknessAt(0, s), .95); assert.ok(s.day > 8 && s.day < 16); for (let h = 0; h < 24; h++) { const d = R.darknessAt(h, s); assert.ok(d >= 0 && d <= .95); } }
  assert.equal(R.darknessAt(0, R.sunTimes(.5, 1400)), 0); assert.equal(R.darknessAt(12, R.sunTimes(0, 1400)), .95);
});
test("windows: never with a corner on another's, a title bar down and right, always on the screen", () => {
  const size = { width: 480, height: 400 }, view = { width: 1000, height: 760 }, at = (spot, ...taken) => Object.values(R.openSpot(spot, taken, size, view));
  assert.deepEqual(at({ left: 100, top: 80 }), [100, 80]); assert.deepEqual(at({ left: 100, top: 80 }, { left: 112, top: 68 }), [136, 116]); assert.deepEqual(at({ left: 100, top: 80 }, { left: 113, top: 80 }), [100, 80]);
  assert.deepEqual(at({ left: 100, top: 80 }, { left: 100, top: 80 }, { left: 136, top: 116 }), [172, 152]); assert.deepEqual(at({ left: 4000, top: -50 }), [520, 0]); assert.deepEqual(at({ left: 520, top: 360 }, { left: 520, top: 360 }), [0, 0]);
  assert.deepEqual(Object.values(R.openSpot({ left: 30, top: 30 }, [{ left: 0, top: 0 }], { width: 1200, height: 900 }, view)), [0, 0]);   /* bigger than the screen: nowhere else to go */
});
test("terrain rectangles cover exactly the squares asked for, once", () => {
  const cols = 13, rows = 9, c = [...Array(cols * rows)].map((_, k) => (k * 7 + (k >> 3)) % 3); for (const want of [0, 1, 2]) { const got = new Uint8Array(cols * rows); for (const r of R.costRects(c, cols, rows, want)) for (let j = r.j; j < r.j + r.h; j++) for (let i = r.i; i < r.e; i++) got[j * cols + i]++; c.forEach((v, k) => assert.equal(got[k], v === want ? 1 : 0)); }
});
test("a page's pins: its own first, the journal's own only when the journal was opened, never another page's", () => {
  const n = (id, entryId, pageId = null) => ({ id, entryId, pageId }), all = [n("a", "J", "p1"), n("b", "J", "p2"), n("c", "J", "p2"), n("d", "K"), n("e", "J"), n("f")], ids = w => R.pinsOf(all, w).map(x => x.id).join("");
  assert.equal(ids({ entryId: "J", pageId: "p1", opened: true }), "a"); assert.equal(ids({ entryId: "J", pageId: "p2", opened: false }), "bc");
  assert.equal(ids({ entryId: "J", pageId: "p3", opened: true }), "e"); assert.equal(ids({ entryId: "J", pageId: "p3", opened: false }), "");
  assert.equal(ids({ entryId: "K", pageId: "k1", opened: true }), "d"); assert.equal(ids({ entryId: "L", pageId: null, opened: true }), "");
});
test("a clear spot: the middle when it is free, beside a window when it isn't, none when all is covered", () => {
  const view = { width: 1600, height: 1000 }, win = (x, y) => !(x > 400 && x < 1200);
  assert.deepEqual(R.clearSpot(view, () => true), { x: 800, y: 500 }); assert.equal(R.clearSpot(view, () => false), null);
  const s = R.clearSpot(view, win); assert.ok(s.x === 400 || s.x === 1200); assert.equal(s.y, 500);
});
const pin = (x, y, stays, w = 90) => ({ x, y, w, above: 24, below: 43, stays: !!stays });
test("crowded pins: the village stays, nothing overlaps or covers a true spot, no lines cross, lone pins don't move", () => {
  const pins = [pin(0, 0, true), pin(137, -237), pin(24, -12), pin(37, -49), pin(55, -95), pin(111, -95), pin(126, -141), pin(900, 0)], at = R.fanOut(pins);
  assert.ok(at.every(Boolean)); assert.deepEqual(at[0], { x: 0, y: 0 }); assert.deepEqual(at[7], { x: 900, y: 0 });
  at.forEach((a, i) => at.forEach((b, j) => { if (i < j) assert.ok(Math.abs(a.x - b.x) >= (pins[i].w + pins[j].w) / 2 || Math.abs(a.y - b.y) >= 67, `${i} on ${j}`); }));
  const side = (a, b, c) => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
  at.forEach((a, i) => { if (a.x !== pins[i].x || a.y !== pins[i].y) pins.forEach((p, j) => { if (i !== j) assert.ok(!(Math.abs(p.x - a.x) < 45 && p.y > a.y - 24 && p.y < a.y + 43), `${i} covers the spot of ${j}`); }); });
  for (let i = 0; i < at.length; i++) for (let j = i + 1; j < at.length; j++) assert.ok(!(side(pins[i], at[i], pins[j]) * side(pins[i], at[i], at[j]) < 0 && side(pins[j], at[j], pins[i]) * side(pins[j], at[j], at[i]) < 0), `${i} crosses ${j}`);
  assert.deepEqual(R.fanOut(pins), at);
});
test("crowded pins: a second village with a pin beside it stays too; no room gives null; none at all is fine", () => {
  const at = R.fanOut([pin(0, 0, true), pin(1000, 0, true), pin(1010, 5)]); assert.deepEqual(at[1], { x: 1000, y: 0 }); assert.ok(at[2]);
  const same = R.fanOut(Array.from({ length: 6 }, () => pin(0, 0, false, 200))); assert.ok(same.every(Boolean), "six on one spot");
  const many = R.fanOut(Array.from({ length: 150 }, () => pin(0, 0))); assert.ok(many.some(p => p === null) && many.some(Boolean)); assert.deepEqual(R.fanOut([]), []);
});
test("a sheet's own pin steps aside from the pins already there, no further than it must", () => {
  const c = { x: 100, y: 100 }; assert.deepEqual(R.asideSpot(c, [], 44), c); const at = R.asideSpot(c, [{ x: 100, y: 91 }], 44);
  assert.ok(Math.hypot(at.x - 100, at.y - 91) >= 44 && Math.hypot(at.x - 100, at.y - 100) <= 66);
});
console.log(`unit: ${ran - failed} of ${ran} passed`); process.exit(failed ? 1 : 0);
