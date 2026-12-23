/* Where water runs: small streams for the whole surveyed world, worked out from the heights of the land.
   Every mile of the survey drains to a neighbour, all the way to the sea or the survey's edge; the miles draining through each are added up,
   and a stream runs where at least START of them do. It is worked out once for the world and kept, because a stream's size depends on all
   the land above it, far outside any sheet. A frame then reads its streams from that record: each mile's piece of a stream depends only on
   that mile and its neighbours, never on the frame, so sheets that overlap and encounter maps all get the same streams.
   The GM's own creeks and rivers come first: they keep their course and height, and the streams run into them. No imports from Foundry. */
import { fbm, groundReader, hash, heightCourse, isStream, lineCourse, ss } from "./land.mjs";
import { makeSliceReader } from "./survey.mjs";

export const FLOW_FILE = "world-streams.png", FLOW_VERSION = 2;
const START = 10;                      /* square miles that make a stream worth drawing: small ones about two miles apart */
const DX = [1, -1, 0, 0, 1, 1, -1, -1], DY = [0, 0, 1, -1, 1, -1, 1, -1], LEN = DX.map((a, d) => Math.hypot(a, DY[d]));
const END = 8, OWN = 9, SEA = 15;      /* directions 0 to 7 as above; END: runs off the survey; OWN: a creek or river of the GM's lies here */
/* miles a stream has run when so many square miles drain to it (real streams: about 1.4 times the area to the power of .6), and back */
const milesRun = area => 1.4 * area ** .6, areaOf = miles => (miles / 1.4) ** (1 / .6);
/* one byte for an area, in steps of about 6% */
const packArea = a => Math.max(1, Math.min(255, Math.round(11 * Math.log2(a)))), unpackArea = b => 2 ** (b / 11);
/* a bed's height in 12 bits: steps of about a foot in the lowland, four in the mountains */
const packH = h => Math.max(0, Math.min(4095, Math.round(32 * Math.sqrt(Math.max(0, h))))), unpackH = v => (v / 32) ** 2;

/** Reads the ground of the whole survey, in world miles. */
export function worldReader(survey, origin, seed) {
  const slice = makeSliceReader({ x0: -origin.x, y1: origin.y, w: survey.w, h: survey.h, data: survey.cells, sea: survey.sea, mass: survey.mass });
  return { slice, ground: groundReader(slice, seed | 0) };
}
/* the middle of a survey mile, and the lowest of nine spots in it: where its stream runs */
const middle = (F, k) => ({ x: (k % F.w) + .5 - F.origin.x, y: F.origin.y - (k / F.w | 0) - .5 });
function lowSpot(F, k, ground) {
  const c = middle(F, k), g = ground(c.x, c.y); if (g.fw > .5) return { x: c.x, y: c.y, e: g.e, water: true };
  let best = null;
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const i = (k % F.w) * 3 + a, j = (k / F.w | 0) * 3 + b, x = c.x + .27 * a + .14 * (hash(i, j, 611) - .5), y = c.y + .27 * b + .14 * (hash(i, j, 612) - .5);
    const e = Math.round(ground(x, y).e * 100) / 100, v = e + 2 * Math.hypot(a, b); if (!best || v < best.v) best = { x, y, e, v }; }
  return best;
}
/* the GM's creeks and rivers, source first: their points with heights, and the miles run at each */
function ownStreams(lines, seed) {
  const own = lines.filter(l => isStream(l) && !l.auto).map(l => { let c = heightCourse(lineCourse(l, seed)), h = l.profile?.h ?? []; const on = h.filter(v => v != null);
    if (on.length > 1 && on[0] < on[on.length - 1]) { c = [...c].reverse(); h = [...h].reverse(); }
    let run = 0; return c.map((p, i) => ({ x: p.x, y: p.y, h: h[i] ?? null, run: run += i ? Math.hypot(p.x - c[i - 1].x, p.y - c[i - 1].y) : 0 })); });
  /* a creek drawn in two lines carries on from where the upper one ends, as encounter maps read it too (runBefore) */
  const before = (c, seen = []) => Math.max(0, ...own.filter(o => o !== c && o.length && !seen.includes(o) && Math.hypot(o[o.length - 1].x - c[0].x, o[o.length - 1].y - c[0].y) <= .05).map(o => o[o.length - 1].run + before(o, [...seen, c])));
  const add = own.map(c => c.length ? before(c) : 0); return own.map((c, n) => add[n] ? c.map(p => ({ ...p, run: p.run + add[n] })) : c);
}
function nearestOwn(own, p) {
  let best = null;
  for (const c of own) for (let i = 1; i < c.length; i++) { const a = c[i - 1], b = c[i], dx = b.x - a.x, dy = b.y - a.y; if (Math.abs(p.x - a.x) > 3 || Math.abs(p.y - a.y) > 3) continue;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1))), x = a.x + t * dx, y = a.y + t * dy, d = Math.hypot(p.x - x, p.y - y);
    if (!best || d < best.d) best = { d, x, y, h: a.h == null || b.h == null ? null : a.h + (b.h - a.h) * t, run: a.run + (b.run - a.run) * t }; }
  return best;
}
/* a stream wanders a little by where it is in the world, so pieces and meetings stay joined; not beside the GM's own water, which it must
   meet and never cross */
function wandered(p, own, s) { const o = own.length ? nearestOwn(own, p) : null, f = o ? ss(.05, .6, o.d) : 1; if (!f) return p;
  const n = (k, z) => fbm(p.x / z, p.y / z, 2, s + k) - .5; return { ...p, x: p.x + f * (.5 * n(621, .8) + .14 * n(623, .25)), y: p.y + f * (.5 * n(622, .8) + .14 * n(624, .25)) }; }
/** What the streams depend on: work them out again when this changes. Villages count by the mile they stand in. */
export const flowKey = (meta, w) => JSON.stringify([FLOW_VERSION, meta.date, meta.origin, w.seed | 0, (w.lines ?? []).map(l => [l.id, l.kind, l.pts]), (w.pins ?? []).filter(p => p.kind === "village").map(p => [Math.floor(p.x + meta.origin.x), Math.floor(meta.origin.y - p.y)]).sort((a, b) => a[0] - b[0] || a[1] - b[1])]);

/** Work out the streams of the whole survey. lines carry their profiles (streamProfiles). rest(share) is awaited now and then, so the
    page stays alive: about 9 million miles take a while. Returns { w, h, origin, dir, area, bed } (area 0 where no stream runs). */
export async function worldFlow({ survey, origin, seed, lines = [], pins = [] }, rest = async () => {}) {
  const W = survey.w, H = survey.h, N = W * H, F = { w: W, h: H, origin }, { ground } = worldReader(survey, origin, seed);
  const cellOf = p => { const i = Math.floor(p.x + origin.x), j = Math.floor(origin.y - p.y); return i < 0 || j < 0 || i >= W || j >= H ? -1 : j * W + i; };
  const dir = new Uint8Array(N).fill(END), E = new Float32Array(N), ocean = k => survey.sea ? survey.sea[k] === 0 : survey.cells[k] >> 4 === 2;
  for (let j = 0; j < H; j++) { for (let i = 0; i < W; i++) { const k = j * W + i; if (ocean(k)) dir[k] = SEA; else E[k] = ground(i + .5 - origin.x, origin.y - j - .5).e; } if (!(j & 7)) await rest(.6 * j / H); }
  /* roads and villages were laid out before the streams: they stand a little higher here, so a stream goes round a village and crosses a
     road rather than running along it */
  const raise = new Map(), lift = (p, v) => { const k = cellOf(p); if (k >= 0 && dir[k] !== SEA) raise.set(k, Math.max(raise.get(k) ?? 0, v)); };
  for (const l of lines) if (!isStream(l)) for (const p of heightCourse(lineCourse(l, seed))) lift(p, 90);
  for (const v of pins) if (v.kind === "village") for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) if (Math.hypot(a, b) < 3) lift({ x: v.x + a, y: v.y + b }, 200);
  for (const [k, v] of raise) E[k] += v;
  /* the GM's own streams: each mile on one passes its water to the next along the course */
  const own = ownStreams(lines, seed), next = new Map(), above = new Map(), ends = new Map();
  for (const c of own) { const path = []; let low = Infinity;
    for (let i = 0; i < c.length; i++) { const a = c[i], b = c[i + 1] ?? a, n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / .04));
      for (let q = 0; q < n; q++) { const k = cellOf({ x: a.x + (b.x - a.x) * q / n, y: a.y + (b.y - a.y) * q / n }); if (k < 0 || dir[k] === SEA) continue; if (a.h != null) low = Math.min(low, a.h); if (low < Infinity) E[k] = Math.min(E[k], low - 20); if (path[path.length - 1] !== k) path.push(k); } }
    const last = new Map(path.map((k, i) => [k, i]));   /* where a course comes back to a mile, the water leaves it the last time */
    for (const [k, i] of last) { if (next.has(k) && next.get(k) >= 0) continue; next.set(k, i < path.length - 1 ? path[i + 1] : -1); }
    const e = c[c.length - 1], k = path[path.length - 1]; if (path.length && cellOf(e) === k && path[0] !== k) ends.set(k, ends.has(k) ? null : e); }   /* two creeks ending in one mile: neither is carried on */
  for (const [k, q] of next) if (q >= 0) { if (!above.has(q)) above.set(q, []); above.get(q).push(k); }
  /* from the sea and the edges inland, always the lowest open mile first: each mile then drains to the steepest of its neighbours that are
     done, over the lowest rim of any hollow, and no loop can form */
  const fill = new Float32Array(N).fill(Infinity), done = new Uint8Array(N), order = new Int32Array(N); let size = 0, heap = new Int32Array(1 << 16), count = 0, held = true;
  const less = (a, b) => fill[a] < fill[b] || (fill[a] === fill[b] && a < b), where = new Int32Array(N).fill(-1);
  const up = i => { const k = heap[i]; while (i) { const p = (i - 1) >> 1; if (!less(k, heap[p])) break; heap[i] = heap[p]; where[heap[i]] = i; i = p; } heap[i] = k; where[k] = i; };
  const down = i => { const k = heap[i]; for (;;) { let c = 2 * i + 1; if (c >= size) break; if (c + 1 < size && less(heap[c + 1], heap[c])) c++; if (!less(heap[c], k)) break; heap[i] = heap[c]; where[heap[i]] = i; i = c; } heap[i] = k; where[k] = i; };
  const put = (k, v) => { if (!(v < fill[k])) return; fill[k] = v; if (where[k] < 0) { if (size === heap.length) { const g = new Int32Array(size * 2); g.set(heap); heap = g; } heap[size] = k; where[k] = size++; } up(where[k]); };
  const take = () => { const k = heap[0]; where[k] = -1; if (--size) { heap[0] = heap[size]; where[heap[0]] = 0; down(0); } return k; };
  const step = (k, d) => { const i = k % W + DX[d], j = (k / W | 0) + DY[d]; return i < 0 || j < 0 || i >= W || j >= H ? -1 : j * W + i; };
  const target = k => dir[k] < END ? step(k, dir[k]) : -1, finish = k => { done[k] = 1; order[count++] = k;
    for (let d = 0; d < 8; d++) { const q = step(k, d); if (q >= 0 && !done[q] && dir[q] !== SEA) put(q, Math.max(E[q], Math.fround(fill[k] + .05))); }
    if (held) for (const q of above.get(k) ?? []) if (!done[q]) { for (let d = 0; d < 8; d++) if (step(q, d) === k) dir[q] = d; fill[q] = Math.max(E[q], fill[k] + .05); if (where[q] >= 0) { up(where[q]); down(where[q]); } finish(q); } };
  for (let k = 0; k < N; k++) if (dir[k] !== SEA) { const i = k % W, j = k / W | 0; if (!i || !j || i === W - 1 || j === H - 1) put(k, E[k]); else for (let d = 0; d < 8; d++) if (dir[step(k, d)] === SEA) { put(k, E[k]); break; } }
  const later = [];
  for (let n = 0; ; n++) {
    if (!size) { if (!held || !later.length) break; held = false; for (const k of later) if (!done[k]) { const v = fill[k]; fill[k] = Infinity; put(k, v); } continue; }
    const k = take(); if (done[k]) continue;
    if (held && (next.get(k) ?? -1) >= 0) { later.push(k); continue; }   /* waits for the mile below it on its own course */
    let best = END, most = -Infinity;
    for (let d = 0; d < 8; d++) { const q = step(k, d); if (q < 0) continue; const sea = dir[q] === SEA; if (!sea && !done[q]) continue;
      if (d > 3) { const u = step(k, DX[d] > 0 ? 0 : 1), v = step(k, DY[d] > 0 ? 2 : 3); if (target(u) === v || target(v) === u) continue; }   /* two streams never cross corner to corner */
      const s = (fill[k] - (sea ? 0 : fill[q])) / LEN[d] + (sea ? .001 : 0); if (s > most) { most = s; best = d; } }
    dir[k] = best; finish(k); if (!(n & 4095)) await rest(.6 + .3 * count / N);
  }
  /* the miles above each, added up from the top down; a creek of the GM's hands on the size it has reached to the stream that carries it on */
  const area = new Float32Array(N).fill(1);
  for (let n = count - 1; n >= 0; n--) { const k = order[n], q = target(k); if (ends.has(k)) area[k] = Math.max(area[k], areaOf(ends.get(k)?.run ?? 0)); if (q >= 0 && dir[q] !== SEA) area[q] += area[k]; }
  /* the size a creek of the GM's has is hers to say, so no side stream comes into it bigger than it is there: the whole branch is drawn smaller */
  const share = new Map();
  /* a creek's last mile hands its water on only where the course truly ends there, on land, and the next mile is free ground */
  const carries = k => { const e = ends.get(k), q = target(k); return next.get(k) < 0 && !!e && q >= 0 && dir[q] !== SEA && !next.has(q) && area[k] >= START && !(ground(e.x, e.y).fw > .5 && DX.some((_, d) => dir[step(k, d)] === SEA)); }, isOwn = k => !carries(k);
  for (const k of [...next.keys()].filter(k => !isOwn(k))) next.delete(k);
  await rest(.9);
  const runs = k => dir[k] !== SEA && area[k] >= START && !next.has(k), main = new Map();
  for (let n = 0; n < count; n++) { const k = order[n], q = target(k); if (runs(k) && q >= 0) { const m = main.get(q); if (m === undefined || area[k] > area[m] || (area[k] === area[m] && k < m)) main.set(q, k); } }
  for (let n = 0; n < count; n++) { const k = order[n], q = target(k); if (!runs(k) || q < 0) continue; let f = share.get(q) ?? 1;
    if (next.has(q)) f = Math.min(1, areaOf(.8 * (nearestOwn(own, middle(F, k))?.run ?? 1e9)) / area[k]); if (f < 1) share.set(k, f); }
  const drawn = k => packArea(area[k] * (share.get(k) ?? 1));
  /* a side stream only a mile or three long is left out, unless much land drains to it */
  await rest(.9);
  const out = { w: W, h: H, origin, dir, area: new Uint8Array(N), bed: new Uint16Array(N) }, keep = [];
  for (let n = 0; n < count; n++) { const k = order[n]; if (!runs(k) || main.has(k)) continue; const stem = [k];
    for (let q = target(k); q >= 0 && dir[q] !== SEA && !next.has(q) && main.get(q) === stem[stem.length - 1]; q = target(q)) stem.push(q);
    if (stem.length > 3 || (stem.length > 1 && area[stem[stem.length - 1]] >= 2 * START) || stem.some(q => ends.has(q))) { for (const q of stem) out.area[q] = drawn(q);
      for (let q = target(stem[stem.length - 1]); q >= 0 && runs(q) && !out.area[q]; q = target(q)) out.area[q] = drawn(q); } }   /* what a kept stream runs into is kept too, down to the sea */
  await rest(.9); out.area[0] = 0;   /* the corner carries the record's key */
  /* the beds: from the top down never above the ground nor the bed upstream, then from the bottom up never under the water they run into */
  const bed = new Map();
  for (let n = 0; n < count; n++) if (out.area[order[n]]) keep.push(order[n]);
  for (let n = keep.length - 1; n >= 0; n--) { const k = keep[n], q = target(k), n0 = lowSpot(F, k, ground), n1 = q >= 0 ? lowSpot(F, q, ground) : n0;
    let e = Math.min(bed.get(k) ?? Infinity, n0.e); for (const t of [0, .25, .5]) { const p = wandered({ x: n0.x + (n1.x - n0.x) * t, y: n0.y + (n1.y - n0.y) * t }, own, seed | 0); e = Math.min(e, ground(p.x, p.y).e); } bed.set(k, e); if (q >= 0 && out.area[q]) bed.set(q, Math.min(bed.get(q) ?? Infinity, e - LEN[dir[k]])); if (!(n & 1023)) await rest(1 - .1 * n / keep.length); }
  for (const k of keep) { const q = target(k); let floor = 1; if (q >= 0 && out.area[q]) floor = bed.get(q); else if (q >= 0 && next.has(q)) floor = nearestOwn(own, lowSpot(F, k, ground))?.h ?? 1; bed.set(k, Math.max(bed.get(k), floor)); }
  for (const [k, h] of bed) out.bed[k] = packH(h);
  for (const k of next.keys()) dir[k] = OWN;
  return out;
}

/** The streams of a box of world miles, as finished lines: { id, kind: "creek", auto: true, joins, carries, pts: [{x, y, h, cut, run, turn}] },
    running downhill. joins: it ends in the GM's water; carries: it starts where a creek of the GM's ends. h is the water's height and cut how far it lies under the ground, in feet; run is how many miles a creek of that size has run;
    turn counts pools and shallows. lines are the GM's own, with their profiles. ground reads the whole survey (worldReader). */
export function streamsIn(F, box, { ground, seed, lines = [], streamFt = () => 12 }) {
  const { w: W, h: H, origin, dir, area } = F, s = seed | 0, own = ownStreams(lines, s);
  const i0 = Math.max(0, Math.floor(box.x0 + origin.x) - 1), i1 = Math.min(W - 1, Math.floor(box.x1 + origin.x) + 1), j0 = Math.max(0, Math.floor(origin.y - box.y1) - 1), j1 = Math.min(H - 1, Math.floor(origin.y - box.y0) + 1);
  const inside = k => { const i = k % W, j = k / W | 0; return i >= i0 && i <= i1 && j >= j0 && j <= j1; };
  const step = (k, d) => { const i = k % W + DX[d], j = (k / W | 0) + DY[d]; return i < 0 || j < 0 || i >= W || j >= H ? -1 : j * W + i; };
  const target = k => dir[k] < END ? step(k, dir[k]) : -1, spots = new Map(), spot = k => { let v = spots.get(k); if (!v) spots.set(k, v = { ...lowSpot(F, k, ground), h: unpackH(F.bed[k]), run: area[k] ? milesRun(unpackArea(area[k])) : 0 }); return v; };
  const mainOf = k => { let best = -1; for (let d = 0; d < 8; d++) { const q = step(k, d); if (q >= 0 && area[q] && target(q) === k && (best < 0 || area[q] > area[best] || (area[q] === area[best] && q < best))) best = q; } return best; };
  const endAt = new Map(own.filter(c => c.length).map(c => { const e = c[c.length - 1]; const i = Math.floor(e.x + origin.x), j = Math.floor(origin.y - e.y); return [i < 0 || j < 0 || i >= W || j >= H ? -1 : j * W + i, e]; }));
  const mid = (a, b, t = .5) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  /* a mile's piece of its stream: a bend from the way in, by the low spot, to the way out */
  const pieces = new Map(), piece = k => { let v = pieces.get(k); if (v) return v; let n = spot(k); const m = mainOf(k), q = target(k), M = m >= 0 ? spot(m) : null, e = M ? null : endAt.get(k);
    const A = e ? { ...e, h: Math.max(n.h, e.h ?? n.h) } : M ? { ...mid(M, n), h: (Math.max(M.h, n.h) + n.h) / 2, run: M.run } : { x: n.x, y: n.y, h: n.h, run: 0 }, head = !e && !M; let C;
    if (q < 0) C = { x: n.x + (n.x - A.x) * .5, y: n.y + (n.y - A.y) * .5, h: n.h };
    else if (dir[q] === OWN) { const o = nearestOwn(own, n); C = o ? { x: o.x, y: o.y, h: Math.min(n.h, o.h ?? n.h), joins: true } : { ...mid(n, middle(F, q)), h: n.h }; }
    else C = { ...mid(n, spot(q)), h: area[q] ? (n.h + Math.min(n.h, spot(q).h)) / 2 : n.h };
    if (e) n = { ...n, x: (A.x + C.x) / 2, y: (A.y + C.y) / 2 };   /* on from the creek's last point, straight, so as not to cross it */
    pieces.set(k, v = { A, n, C, at: t => ({ x: (1 - t) ** 2 * A.x + 2 * t * (1 - t) * n.x + t * t * C.x, y: (1 - t) ** 2 * A.y + 2 * t * (1 - t) * n.y + t * t * C.y, h: t < .5 ? A.h + (n.h - A.h) * 2 * t : n.h + (C.h - n.h) * (2 * t - 1), run: head ? n.run * t * t : Math.min(1, t * 2) * (n.run - A.run) + A.run }) }); return v; };
  const wander = p => wandered(p, own, s);
  /* from a stream's first mile to where it ends, or leaves the box, through any lake; then only what runs on land is kept */
  const wet = p => ground(p.x, p.y).fw > .55, found = [];
  const side = (p, q, a) => (q.x - p.x) * (a.y - p.y) - (q.y - p.y) * (a.x - p.x), crossing = (a, b) => { for (const c of own) for (let i = 1; i < c.length; i++) { const p = c[i - 1], q = c[i]; if (Math.abs(p.x - a.x) > 2 || Math.abs(p.y - a.y) > 2) continue;
    const s1 = side(p, q, a), s2 = side(p, q, b); if (s1 * s2 < 0 && side(a, b, p) * side(a, b, q) < 0) return mid(a, b, s1 / (s1 - s2)); } return null; };
  const walk = (k0, carry) => { const pts = []; let turns = 0, joins = false;
    const add = list => { list = list.map(wander); let len = 0; const at = list.map((p, i) => len += i ? Math.hypot(p.x - list[i - 1].x, p.y - list[i - 1].y) : 0), whole = Math.max(1, Math.round(len * 5280 / (6 * streamFt(list[list.length >> 1].run))));   /* whole pools to a piece, so the next starts even */
      list.forEach((p, i) => { if (i || !pts.length) pts.push({ ...p, turn: turns + whole * at[i] / (len || 1), wet: wet(p) }); }); turns += whole; };
    const into = (from, q, run) => { const J = piece(q).at(.5), c = mid(from, piece(q).n), at = t => ({ x: (1 - t) ** 2 * from.x + 2 * t * (1 - t) * c.x + t * t * J.x, y: (1 - t) ** 2 * from.y + 2 * t * (1 - t) * c.y + t * t * J.y, h: Math.max(from.h, J.h) + (J.h - Math.max(from.h, J.h)) * t, run }); add([0, .33, .66, 1].map(at)); };
    if (carry) into({ ...carry, h: carry.h ?? 0 }, k0, carry.run);
    else     for (let k = k0; ; ) { const P = piece(k), q = target(k), run = P.n.run;
      add(Array.from({ length: 9 }, (_, i) => P.at(i / 8))); if (q < 0 || !inside(k)) break;
      if (dir[q] === OWN) { joins = !!P.C.joins; break; }
      if (!area[q]) { add([0, .33, .66, 1].map(t => ({ ...mid(P.C, spot(q), t), h: P.C.h, run })));   /* the sea, and on until it is reached */
        const a = spot(k), b = spot(q); for (let n = 0; n < 12 && !pts[pts.length - 1].wet; n++) { const p = pts[pts.length - 1], g = { ...p, x: p.x + .1 * (b.x - a.x), y: p.y + .1 * (b.y - a.y) }; g.wet = wet(g); pts.push(g); } break; }
      if (mainOf(q) !== k) { into(P.C, q, run); break; }
      k = q; }
    const carries = !!carry || (endAt.has(k0) && mainOf(k0) < 0); if (carries) for (let i = Math.min(pts.length - 1, 16); i > 0; i--) { const at = crossing(pts[i - 1], pts[i]); if (at) { pts.splice(0, i, { ...pts[i - 1], ...at }); break; } }   /* the way on may lie back over the creek's last bend: start from there */
    let part = null, n = 0; const parts = [];
    pts.forEach((p, i) => { if (p.wet && (pts[i - 1]?.wet ?? true) && (pts[i + 1]?.wet ?? true)) { part = null; return; } if (!part) parts.push(part = []); part.push(p); if (p.wet && i && !pts[i - 1].wet) part = pts[i + 1] && !pts[i + 1].wet ? part : null; });
    for (const list of parts) { if (list.length < 2) continue; const ends = joins && list[list.length - 1] === pts[pts.length - 1];
      found.push({ id: `stream-${k0}${carry ? "-on" : ""}${n++ ? "-" + n : ""}`, kind: "creek", auto: true, joins: ends, carries: carries && list[0] === pts[0], pts: list.map(p => ({ x: +p.x.toFixed(5), y: +p.y.toFixed(5), h: +p.h.toFixed(1), cut: +Math.max(0, ground(p.x, p.y).e - p.h).toFixed(1), run: +p.run.toFixed(2), turn: +p.turn.toFixed(2) })) }); } };
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const k = j * W + i; if (!area[k] || dir[k] > END) continue; const m = mainOf(k); if (m < 0 || !inside(m)) walk(k); if (m >= 0 && endAt.has(k)) walk(k, endAt.get(k)); }
  return found;
}

/** The record as a picture, and back: red the direction and the bed's high bits, green its low bits, blue the area. */
export function flowToPixels(F, d) { for (let k = 0; k < F.dir.length; k++) { d[k * 4] = F.dir[k] | (F.bed[k] >> 8 << 4); d[k * 4 + 1] = F.bed[k] & 255; d[k * 4 + 2] = F.area[k]; d[k * 4 + 3] = 255; } }
export function flowFromPixels(d, w, h, origin) { const N = w * h, F = { w, h, origin, dir: new Uint8Array(N), area: new Uint8Array(N), bed: new Uint16Array(N) }; for (let k = 0; k < N; k++) { F.dir[k] = d[k * 4] & 15; F.bed[k] = (d[k * 4] >> 4 << 8) | d[k * 4 + 1]; F.area[k] = d[k * 4 + 2]; } return F; }
/* the corner mile holds the key of what the record was worked out from, so a picture is never taken for another one's */
const keyBytes = key => [16, 8, 0].map(b => key >> b & 255);
export function flowToPng(F, key) { const cv = document.createElement("canvas"); cv.width = F.w; cv.height = F.h; const c = cv.getContext("2d"), img = c.createImageData(F.w, F.h); flowToPixels(F, img.data); keyBytes(key).forEach((v, i) => { img.data[i] = v; }); c.putImageData(img, 0, 0); return new Promise(res => cv.toBlob(res, "image/png")); }
/** Null when the picture is not the one of this key. */
export async function flowFromPng(url, origin, key) { const img = new Image(); img.src = url; await img.decode(); const cv = document.createElement("canvas"); cv.width = img.naturalWidth; cv.height = img.naturalHeight; const c = cv.getContext("2d", { willReadFrequently: true }); c.drawImage(img, 0, 0);
  const d = c.getImageData(0, 0, cv.width, cv.height).data; if (keyBytes(key).some((v, i) => d[i] !== v)) return null; const F = flowFromPixels(d, cv.width, cv.height, origin); F.dir[0] = SEA; F.area[0] = F.bed[0] = 0; return F; }
