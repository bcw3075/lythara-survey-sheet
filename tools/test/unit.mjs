/* Everything that can be checked with no browser, no Foundry and no private data: node tools/test/unit.mjs [name part]
   The expected answers were worked out by hand from the README, the dialog's own words and DEVELOPING.md, not from the code. */
import assert from "node:assert/strict";
import * as E from "../../scripts/encounter.mjs";
import * as R from "../../scripts/rules.mjs";
import { T, decodePaint, encodePaint } from "../../scripts/land.mjs";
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
test("terrain rectangles cover exactly the squares asked for, once", () => {
  const cols = 13, rows = 9, c = [...Array(cols * rows)].map((_, k) => (k * 7 + (k >> 3)) % 3); for (const want of [0, 1, 2]) { const got = new Uint8Array(cols * rows); for (const r of R.costRects(c, cols, rows, want)) for (let j = r.j; j < r.j + r.h; j++) for (let i = r.i; i < r.e; i++) got[j * cols + i]++; c.forEach((v, k) => assert.equal(got[k], v === want ? 1 : 0)); }
});
console.log(`unit: ${ran - failed} of ${ran} passed`); process.exit(failed ? 1 : 0);
