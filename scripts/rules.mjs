/* The rules main.mjs works by that need no Foundry: checks on pasted data, where gates go, daylight, terrain rectangles and where a
   party can stand. Pure, so `node tools/test/unit.mjs` can run them. */
const PIN_KINDS = ["village", "camp", "ruin", "gate", "site"], LINE_KINDS = ["creek", "river", "road", "track"];

/* ---------- checking what comes in ---------- */
/* Pin icons must be image files on this server, so pasted data can't make every player's browser load an outside address. */
export const safeIcon = v => typeof v === "string" && v.length <= 200 && /^[\w][\w\- .%/]*\.(svg|webp|png|jpe?g|avif|gif)$/i.test(v) && !v.includes("..") && !v.includes("//") ? v : null;
export const num = (v, lim) => { const n = Number(v); if (!Number.isFinite(n) || Math.abs(n) > lim) throw new Error("A position is damaged."); return +n.toFixed(3); };
export function cleanPins(list) {
  if (!Array.isArray(list) || list.length > 300) throw new Error("The pin list is missing or too long.");
  return list.map(p => {
    if (typeof p?.id !== "string" || !/^[\w-]{1,60}$/.test(p.id)) throw new Error("A pin is damaged.");
    return { id: p.id, name: String(p.name ?? "Unnamed pin").slice(0, 120), kind: PIN_KINDS.includes(p.kind) ? p.kind : "site", src: String(p.src ?? "").slice(0, 60), icon: safeIcon(p.icon), known: !!p.known, home: !!p.home, x: num(p.x, 20000), y: num(p.y, 20000) };
  });
}
/* pins the pasted data puts somewhere else than they stand now, farthest first; a difference that is only rounding doesn't count */
export function movedPins(now, pasted) {
  const at = new Map(now.map(p => [p.id, p]));
  return pasted.map(p => ({ id: p.id, name: at.get(p.id)?.name, miles: at.has(p.id) ? Math.hypot(p.x - at.get(p.id).x, p.y - at.get(p.id).y) : 0 })).filter(p => p.miles > .01).sort((a, b) => b.miles - a.miles);
}
export function cleanLines(list) {
  if (Array.isArray(list)) list = list.filter(l => !l?.auto);   /* the small streams come from the land, never from pasted data */
  if (!Array.isArray(list) || list.length > 200) throw new Error("The line list is missing or too long.");
  return list.map(l => {
    if (typeof l?.id !== "string" || !/^[\w-]{1,60}$/.test(l.id) || !Array.isArray(l.pts) || l.pts.length < 2 || l.pts.length > 400) throw new Error("A line is damaged.");
    return { id: l.id, kind: LINE_KINDS.includes(l.kind) ? l.kind : "track", name: String(l.name ?? "").slice(0, 120), pts: l.pts.map(p => ({ x: num(p?.x, 20000), y: num(p?.y, 20000) })) };
  });
}
export function cleanPaint(text) {
  const paint = text ?? "";
  if (typeof paint !== "string" || paint.length > 4000000 || !paint.split(";").every(row => !row || /^-?\d+:-?\d+\*\d+\*\d(?:,-?\d+\*\d+\*\d)*$/.test(row))) throw new Error("The painted terrain data is damaged.");
  return paint;
}
export function cleanHexes(list) {
  if (!Array.isArray(list) || !list.length || list.length > 60) throw new Error("Pick between 1 and 60 hexes.");
  return list.map(h => { const i = Number(h?.i), j = Number(h?.j); if (!Number.isInteger(i) || !Number.isInteger(j)) throw new Error("A hex is damaged."); return { i, j }; });
}

/* ---------- gates ---------- */
/* A strip half a mile wide along a sheet's edge, wherever another sheet runs on past that edge, and the strip on the other sheet where
   an arrival lands. One stretch of edge leads to one sheet: where several run on past the same stretch, the nearest neighbour has it (the
   one sharing the most ground), so a sheet in the middle of a row isn't jumped over; and at a corner the longer way round is cut back, so a token never stands in two gates at once. */
export const GATE_W = .5;
const FAR = 1.5;   /* a sheet running on less than this has its own gate right where the token would land: only taken if there is no other */
const EDGES = [["east", "x1", 1, "y"], ["west", "x0", -1, "y"], ["north", "y1", 1, "x"], ["south", "y0", -1, "x"]];
/** Every gate leading off sheet A. A: a frame; others: [{ id, frame }]. Returns [{ to, side, gate, land }], rectangles in miles. */
export function gatesOf(A, others) {
  const out = [], G = 1e-6;
  for (const [side, edge, dir, along] of EDGES) {
    const lo = along + "0", hi = along + "1", ex = edge[0];
    const cand = others.map(o => ({ o, a: Math.max(A[lo], o.frame[lo]), b: Math.min(A[hi], o.frame[hi]), reach: dir * (o.frame[edge] - A[edge]), share: Math.min(A[ex + "1"], o.frame[ex + "1"]) - Math.max(A[ex + "0"], o.frame[ex + "0"]) }))
      .filter(c => c.reach > G && c.share >= .5 && c.b - c.a >= .5);
    const cuts = [...new Set(cand.flatMap(c => [c.a, c.b]))].sort((p, q) => p - q), runs = [];
    for (let i = 1; i < cuts.length; i++) {
      const p = cuts[i - 1], q = cuts[i], best = cand.filter(c => c.a <= p + G && c.b >= q - G).sort((m, n) => (n.reach >= FAR) - (m.reach >= FAR) || n.share - m.share || n.reach - m.reach || (m.o.id < n.o.id ? -1 : 1))[0]; if (!best) continue;
      const last = runs[runs.length - 1]; if (last && last.c === best && Math.abs(last.b - p) < G) last.b = q; else runs.push({ c: best, a: p, b: q });
    }
    for (const r of runs) {
      let { a, b } = r;
      if (along === "x") for (const g of out) {   /* corners belong to the east and west gates */
        if (g.gate.y1 <= (edge === "y1" ? A.y1 - GATE_W : A.y0) + G || g.gate.y0 >= (edge === "y1" ? A.y1 : A.y0 + GATE_W) - G) continue;
        if (g.side === "west") a = Math.max(a, g.gate.x1); else if (g.side === "east") b = Math.min(b, g.gate.x0);
      }
      if (b - a < .25) continue;
      const strip = (from, to) => ({ [ex + "0"]: Math.min(from, to), [ex + "1"]: Math.max(from, to), [lo]: a, [hi]: b }), B = r.c.o.frame;
      const back = B[ex + (dir > 0 ? "0" : "1")], thin = Math.abs(A[edge] - back) < 2 * GATE_W;   /* overlap thinner than a mile: land just past the far sheet's own gate */
      out.push({ to: r.c.o.id, side, gate: strip(A[edge] - dir * GATE_W, A[edge]), land: thin ? strip(back + dir * GATE_W, back + dir * 2 * GATE_W) : strip(A[edge] - dir * GATE_W, A[edge]) });
    }
  }
  return out;
}
/** The nearest point outside every one of these rectangles {x, y, width, height}, inside `box` {x, y, width, height}. */
export function outside(p, rects, box, gap = 1) {
  const hit = q => rects.find(r => q.x >= r.x && q.x <= r.x + r.width && q.y >= r.y && q.y <= r.y + r.height);
  let at = p;
  for (let n = 0; n < 6; n++) {
    const r = hit(at); if (!r) return at;
    const tries = [{ x: r.x - gap, y: at.y }, { x: r.x + r.width + gap, y: at.y }, { x: at.x, y: r.y - gap }, { x: at.x, y: r.y + r.height + gap }]
      .filter(q => q.x >= box.x && q.y >= box.y && q.x <= box.x + box.width && q.y <= box.y + box.height).sort((a, b) => Math.hypot(a.x - at.x, a.y - at.y) - Math.hypot(b.x - at.x, b.y - at.y));
    if (!tries.length) return null; at = tries.find(q => !hit(q)) ?? tries[0];
  }
  return hit(at) ? null : at;
}

/* ---------- encounter maps ---------- */
/* squares of one cost as rectangles: runs along each row, merged down while the run below matches */
export function costRects(costs, cols, rows, want) {
  const runs = [];
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols;) { if (costs[j * cols + i] !== want) { i++; continue; } let e = i; while (e < cols && costs[j * cols + e] === want) e++; runs.push({ i, e, j, h: 1 }); i = e; }
  const out = [];
  for (const r of runs) { const up = out.find(o => o.i === r.i && o.e === r.e && o.j + o.h === r.j); if (up) up.h++; else out.push({ ...r }); }
  return out;
}
/* Day length from latitude and date. World y (miles north of the origin) is taken as latitude 45° at the origin, rising to
   70° where snow reaches the sea 1,150 miles north. The solstices fall about ten days before the coldest and warmest days. */
export function sunTimes(yearFrac, y) {
  const lat = Math.max(-80, Math.min(80, 45 + y / 1150 * 25)) * Math.PI / 180, dec = -23.44 * Math.cos(2 * Math.PI * (yearFrac + 10 / 365)) * Math.PI / 180;
  const ch = -Math.tan(lat) * Math.tan(dec), h0 = ch <= -1 ? Math.PI : ch >= 1 ? 0 : Math.acos(ch), day = 24 * h0 / Math.PI;
  return { sunrise: 12 - day / 2, sunset: 12 + day / 2, day };
}
/* Darkness at an hour: day 0, night .95, an hour of twilight either side of sunrise and sunset. */
export function darknessAt(hour, sun) {
  if (sun.day >= 23.99) return 0; if (sun.day <= .01) return .95;
  const tw = (h, edge) => Math.max(0, Math.min(1, (h - edge) / 1 + .5));
  const light = Math.min(tw(hour, sun.sunrise), 1 - tw(hour, sun.sunset));
  return +(.95 * (1 - light)).toFixed(3);
}
/* the square a party arriving at this map starts from: on the edge they came in by, from the last heading; south if unknown */
export function entrySquare(st, hd) {
  let ex = hd ? -hd.x : 0, ey = hd ? hd.y : 1;   /* scene y runs south; they came from behind their heading */
  const n = Math.hypot(ex, ey) || 1; ex /= n; ey /= n;
  const k = Math.min(Math.abs(ex) > 1e-3 ? (st.cols / 2 - 3) / Math.abs(ex) : 1e9, Math.abs(ey) > 1e-3 ? (st.rows / 2 - 3) / Math.abs(ey) : 1e9);
  return { ci: Math.round(Math.floor(st.cols / 2) + ex * k), cj: Math.round(Math.floor(st.rows / 2) + ey * k), ex, ey };
}
/** Can something stand in this square-sided space? walls: [{ c: [x0, y0, x1, y1], ring }], all in squares; ring marks a side of a closed
    rock (its corners all run the same way round), so a space wholly inside one is caught too, not only one its sides cross. */
export function openSpace(x, y, size, walls) {
  const m = .08, x0 = x + m, y0 = y + m, x1 = x + size - m, y1 = y + size - m;
  for (const { c: [ax, ay, bx, by] } of walls) {   /* clip the wall to the space: anything left crosses it */
    let t0 = 0, t1 = 1; const dx = bx - ax, dy = by - ay;
    for (const [p, q] of [[-dx, ax - x0], [dx, x1 - ax], [-dy, ay - y0], [dy, y1 - ay]]) { if (p === 0) { if (q < 0) { t0 = 2; break; } } else { const r = q / p; if (p < 0) t0 = Math.max(t0, r); else t1 = Math.min(t1, r); } }
    if (t0 <= t1) return false;
  }
  const px = x + size / 2, py = y + size / 2; let turns = 0;
  for (const { c: [ax, ay, bx, by], ring } of walls) { if (!ring || ay <= py === by <= py) continue; const at = ax + (py - ay) / (by - ay) * (bx - ax); if (at > px) turns += by > ay ? 1 : -1; }
  return turns === 0;
}
/** Spots for a party round a start square, nearest first: open ground, no wall through them, nobody there, and a square between them while
    there is room. slow and deep: sets of "i,j" squares; slow ground is used only when open ground runs out, deep water never.
    sizes: each member's width in squares. Returns a spot { i, j } or null for each. */
export function partySpots({ cols, rows, ci, cj, sizes, walls = [], slow = new Set(), deep = new Set(), taken = new Set() }) {
  const used = [], out = sizes.map(() => null), max = Math.max(cols, rows);
  const near = []; for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) { const d = Math.max(Math.abs(i - ci), Math.abs(j - cj)); if (d <= max) near.push([d, i, j]); }
  near.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  const order = sizes.map((s, k) => [Math.max(1, Math.ceil(s || 1)), k]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [slowOk, gap, reach] of [[false, 1, 12], [false, 0, 12], [true, 0, max]]) for (const [size, k] of order) {
    if (out[k]) continue;
    for (const [d, i, j] of near) {
      if (d > reach) break; if (i + size > cols || j + size > rows) continue;
      let ok = true; for (let a = 0; ok && a < size; a++) for (let b = 0; ok && b < size; b++) { const q = `${i + a},${j + b}`; if (deep.has(q) || taken.has(q) || !slowOk && slow.has(q)) ok = false; }
      if (!ok || used.some(u => i < u.i + u.size + gap && u.i < i + size + gap && j < u.j + u.size + gap && u.j < j + size + gap) || !openSpace(i, j, size, walls)) continue;
      out[k] = { i, j }; used.push({ i, j, size }); break;
    }
  }
  return out;
}

/** Where a window opens: the spot asked for, brought back onto the screen, then a title bar down and right for as long as another window has its corner
    there. A side it runs off starts again from the edge. spot and taken: { left, top }; size and view: { width, height }. */
export function openSpot(spot, taken = [], size = {}, view = {}, step = 36, near = 12) {
  const maxL = Math.max(0, (view.width ?? Infinity) - (size.width ?? 0)), maxT = Math.max(0, (view.height ?? Infinity) - (size.height ?? 0));
  const inside = (left, top) => ({ left: Math.min(Math.max(0, left), maxL), top: Math.min(Math.max(0, top), maxT) });
  const hit = p => taken.some(o => Math.abs(o.left - p.left) <= near && Math.abs(o.top - p.top) <= near);
  let at = inside(spot.left, spot.top);
  for (let i = 0; i < 40 && hit(at); i++) at = inside(at.left + step > maxL ? 0 : at.left + step, at.top + step > maxT ? 0 : at.top + step);
  return at;
}

/* ---------- finding a page's pin ---------- */
/* the pins to point out for a page: its own; else, when the journal itself was just opened, the pins that stand for the whole journal.
   Leafing on to a page with no pin points at nothing. */
export function pinsOf(notes, { entryId, pageId, opened }) {
  const mine = notes.filter(n => n.entryId === entryId), page = mine.filter(n => n.pageId && n.pageId === pageId);
  return page.length || !opened ? page : mine.filter(n => !n.pageId);
}
/* the spot nearest the middle of the screen with nothing lying over it, or null when windows cover it all */
export function clearSpot({ width, height }, free) {
  const spots = []; for (let i = 1; i < 16; i++) for (let j = 1; j < 10; j++) spots.push({ x: Math.round(width * i / 16), y: Math.round(height * j / 10) });
  const far = p => Math.hypot(p.x - width / 2, p.y - height / 2);
  return spots.sort((a, b) => far(a) - far(b)).find(p => free(p.x, p.y)) ?? null;
}

/* ---------- crowded pins ---------- */
/* Where each pin is drawn when several sit too close together to be read. pins: [{ x, y, w, above, below, stays, fixed }], the most important first: the true spot
   on the screen, and how far the picture with its label reaches from it. One that is `fixed` never moves, whatever it lies on; one with `at` is drawn there already. One that `stays` (a village) keeps its place unless another such pin has it; one that would lie over another, or over another's
   true spot, moves to the nearest free place round its own spot, away from the middle of the crowd first. Returns the places in the same order, null
   for one with no room within twice `reach`. Moving the map moves every place alike, so nothing jumps while panning. */
export function fanOut(pins, reach = 170, gap = 5) {
  const box = (p, at) => ({ l: at.x - p.w / 2 - gap, r: at.x + p.w / 2 + gap, t: at.y - p.above - gap, b: at.y + p.below + gap });
  const over = (a, b) => a.l < b.r - gap && b.l < a.r - gap && a.t < b.b - gap && b.t < a.b - gap;
  const holds = (b, p) => p.x > b.l && p.x < b.r && p.y > b.t && p.y < b.b;
  const side = (a, b, c) => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
  const cross = (a, b, c, d) => side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
  /* a line to a true spot may not run under another pin's picture or label */
  const under = (b, p, q) => { for (let i = 0; i <= 12; i++) if (holds(b, { x: p.x + (q.x - p.x) * i / 12, y: p.y + (q.y - p.y) * i / 12 })) return true; return false; };
  const put = [];
  return pins.map((p, i) => {
    const near = pins.filter(o => Math.hypot(o.x - p.x, o.y - p.y) < reach), mx = near.reduce((s, o) => s + o.x, 0) / near.length, my = near.reduce((s, o) => s + o.y, 0) / near.length;
    const out = Math.hypot(p.x - mx, p.y - my) > 1 ? Math.atan2(p.y - my, p.x - mx) : i * 2.4;
    const fits = (at, strict = true) => { const b = box(p, at), moved = at.x !== p.x || at.y !== p.y;
      if (moved && holds({ l: b.l - 14, r: b.r + 14, t: b.t - 14, b: b.b + 14 }, p)) return false;   /* some of its line must show */
      return !put.some(o => over(b, o.box) || (strict && moved && (cross(p, at, o.pin, o.at) || under(o.box, p, at) && !holds(o.box, p))) || (strict && o.moved && under(b, o.pin, o.at))) && ((p.stays && !moved) || !pins.some((o, j) => j !== i && holds(b, o))); };
    const round = (r, k) => { const a = out + Math.ceil(k / 2) * (k % 2 ? 1 : -1) * Math.PI / 12; return { x: p.x + r * Math.cos(a), y: p.y + r * Math.sin(a) }; };
    let at = p.at ?? (p.fixed || fits(p) ? { x: p.x, y: p.y } : null);
    for (let r = 30; !at && r <= reach; r += 10) for (let k = 0; k < 24 && !at; k++) { const q = round(r, k); if (fits(q)) at = q; }
    /* pins on one spot ring each other in, and no zoom parts them: rather a line under a neighbour than a pin nobody can reach */
    for (let r = 30; !at && r <= reach * 2; r += 10) for (let k = 0; k < 24 && !at; k++) { const q = round(r, k); if (fits(q, false)) at = q; }
    if (at) put.push({ pin: p, at, box: box(p, at), moved: at.x !== p.x || at.y !== p.y });
    return at;
  });
}
/* the free spot nearest c, at least `near` from everything taken: c itself, else round it in widening rings */
export function asideSpot(c, taken, near) {
  const free = p => !taken.some(o => Math.hypot(o.x - p.x, o.y - p.y) < near);
  for (let r = 0; r <= near * 4; r += near / 2) for (let k = 0; k < (r ? 12 : 1); k++) { const p = { x: c.x + r * Math.cos(k * Math.PI / 6), y: c.y + r * Math.sin(k * Math.PI / 6) }; if (free(p)) return p; }
  return { x: c.x, y: c.y };
}
