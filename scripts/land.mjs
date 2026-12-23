/* Land generation from world position. The same code runs in the module and in the Survey Sheet, so the same
   seed, survey and paint give the same land in both. Coordinates are world miles from the world origin, x east,
   y north. Cells sit on one fixed lattice (CELL miles), so sheets that overlap agree exactly.
   Terrain codes: 0 fields, 1 open rough, 2 woods, 3 old growth, 4 low damp, 5 water, 6 hills, 7 bad ground. */
export const CELL = 0.125;
/* The height model, in feet. The ocean is 0 and everything is measured from it. Lowland climbs inland toward `inland`
   feet with a 1/e distance of `inlandMiles`, rolling by ±roll. Hills stand hillMin..hillMax over the lowland. Mountain rock
   stands mtnMin over the lowland at the edge of a range and up to mtnMax `massMiles` into it. Snow lies above the snowline. */
export const HEIGHTS = { inland: 1500, inlandMiles: 150, roll: 160, hillMin: 350, hillMax: 1250, mtnMin: 2000, mtnMax: 7000, massMiles: 10, snowline: 7000, polarMiles: 1150 };
/* Latitude: 45 degrees at the world origin and 25 more `polarMiles` north of it, so one degree is 46 miles here. Rules measured on Earth
   come in per degree, never per mile. */
export const MILES_PER_DEGREE = HEIGHTS.polarMiles / 25;
/* Where snow lasts all summer: `snowline` feet at the origin, falling 185 ft for each degree north (a line through two measured places,
   48 and 62 degrees north; 2,375 ft at 70 degrees). Southward it climbs 280 ft a degree and stops at twice the origin's. */
export const snowlineAt = y => Math.max(0, Math.min(2 * HEIGHTS.snowline, HEIGHTS.snowline - y / MILES_PER_DEGREE * (y > 0 ? 185 : 280)));
/* the snowline's own edge wanders some 200 ft up and down; from the noises n1, n2, m1 that also warp the ground, so a sheet and an encounter map agree */
export const snowEdge = (n1, n2, m1) => (n1 + n2 - 1) * 260 + (m1 - .5) * 160;
/* How far the World Map's white is cold country rather than high ground: 0 at the origin, 1 `polarMiles` north. It shapes heights only. */
export const coldAt = y => Math.max(0, Math.min(1, y / HEIGHTS.polarMiles));
/* What high ground looks like once the snow on it is known. The survey's snow and crag codes say where the World Map shows white and rock;
   whether snow lies there is a matter of season and height (Rhea, 2026-12-22). Bare, painted snow is rock where it stands high over the
   lowland and tundra where it doesn't. */
export const TUNDRA = 10, TUNDRA_RISE = 1000;
export const bareGround = (t, rise) => t !== T.snow ? t : rise < TUNDRA_RISE ? TUNDRA : T.crag;
export const T = { fields: 0, rough: 1, woods: 2, old: 3, damp: 4, water: 5, hills: 6, bad: 7, crag: 8, snow: 9 };

export function hash(ix, iy, s) {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(s, 2147483647)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16; return (h >>> 0) / 4294967296;
}
export function vnoise(x, y, s) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy, s), b = hash(ix + 1, iy, s), c = hash(ix, iy + 1, s), d = hash(ix + 1, iy + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
export function fbm(x, y, o, s) { let t = 0, a = .5, n = 0; for (let i = 0; i < o; i++) { t += a * vnoise(x, y, s + i * 17); n += a; x *= 2.03; y *= 2.03; a *= .5; } return t / n; }
export const ss = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export function strHash(str) { let h = 7; for (let i = 0; i < str.length; i++) h = (Math.imul(h, 31) + str.charCodeAt(i)) | 0; return h; }

/** Bend a line between its anchor points. Deterministic for a seed, so every sheet draws the same course. */
export function meander(pts, rough, depth, seed) {
  let cur = pts.slice();
  for (let d = 0; d < depth; d++) {
    const nx = [cur[0]];
    for (let i = 1; i < cur.length; i++) {
      const a = cur[i - 1], b = cur[i], mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, L = Math.hypot(b.x - a.x, b.y - a.y);
      const r = (hash(Math.round(mx * 100), Math.round(my * 100), seed + d) - .5) * 2 * rough * L;
      nx.push({ x: mx - (b.y - a.y) / (L || 1) * r, y: my + (b.x - a.x) / (L || 1) * r }, b);
    }
    cur = nx;
  }
  return cur;
}
const LINE_STYLE = { creek: [.2, 6], river: [.12, 6], road: [.06, 4], track: [.1, 4] };
export function lineCourse(line, seed) { if (line.auto) return line.pts;   /* a small stream (flow.mjs) is finished as it comes */
  if (!line.pts?.length) return [];
  const [rough, depth] = LINE_STYLE[line.kind] ?? LINE_STYLE.track; return meander(line.pts, rough, depth, (seed | 0) + strHash(line.id)); }

/* Paint is kept world-wide and sparse: "j:i*len*v,i*len*v;j:..." where i, j are lattice cells and v a terrain code. */
export function decodePaint(text) {
  const rows = new Map();
  if (!text) return rows;
  for (const row of text.split(";")) {
    if (!row) continue;
    const [j, runs] = row.split(":"); const list = [];
    for (const r of runs.split(",")) { const [i, n, v] = r.split("*").map(Number); if (Number.isInteger(i) && n > 0 && n < 1e6 && v >= 0 && v <= 9) list.push([i, n, v]); }
    if (list.length) rows.set(+j, list);
  }
  return rows;
}
export function encodePaint(rows) {
  const out = [];
  for (const j of [...rows.keys()].sort((a, b) => a - b)) { const list = rows.get(j); if (list.length) out.push(j + ":" + list.map(r => r.join("*")).join(",")); }
  return out.join(";");
}
/** Cuts a small stream's course where it runs under water the GM painted, for drawing it: the pieces outside. rows: from decodePaint. */
export function outsidePaint(course, rows) {
  if (!rows.size) return [course];
  const under = p => { const i = Math.floor(p.x / CELL); return !!rows.get(Math.floor(p.y / CELL))?.some(([a, n, v]) => v === T.water && i >= a && i < a + n); };
  /* the last spot outside, between a point outside and one under */
  const shore = (a, b) => { let t = 0, z = 1; for (let k = 0; k < 6; k++) { const m = (t + z) / 2; if (under({ x: a.x + (b.x - a.x) * m, y: a.y + (b.y - a.y) * m })) z = m; else t = m; } return { ...a, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }; };
  const parts = []; let part = null, was = null;
  for (const p of course) { if (under(p)) { if (part) part.push(shore(was, p)); part = null; } else { if (!part) parts.push(part = was ? [shore(p, was)] : []); part.push(p); } was = p; }
  return parts.filter(q => q.length > 1);
}
/** Set one lattice cell in a sparse paint map (v = -1 clears it). */
export function paintSet(rows, i, j, v) {
  const list = rows.get(j) ?? [];
  const cells = new Map(); for (const [a, n, val] of list) for (let k = 0; k < n; k++) cells.set(a + k, val);
  if (v < 0) cells.delete(i); else cells.set(i, v);
  const keys = [...cells.keys()].sort((a, b) => a - b), runs = [];
  for (const k of keys) { const last = runs[runs.length - 1]; if (last && last[0] + last[1] === k && last[2] === cells.get(k)) last[1]++; else runs.push([k, 1, cells.get(k)]); }
  if (runs.length) rows.set(j, runs); else rows.delete(j);
}

/** Heights, in feet above the sea (see HEIGHTS), and the survey's shares, at any point the slice covers. */
export function groundReader(slice, s) {
  const frac = slice.fracAt ? (c, x, y) => slice.fracAt(c, x, y) : (c, x, y) => (slice.classAt(x, y) === c ? 1 : 0);
  const seaAt = slice.seaAt ? (x, y) => slice.seaAt(x, y) : () => 60, massAt = slice.massAt ? (x, y) => slice.massAt(x, y) : () => 3, H = HEIGHTS;
  return (x, y) => {
    const wx = x + (fbm(x / 1.7, y / 1.7, 2, s + 21) - .5) * 1.5, wy = y + (fbm(x / 1.7, y / 1.7, 2, s + 27) - .5) * 1.5;
    /* the survey's mile squares become soft shapes: each class is read as a share of the ground, warped by noise, and wins past a half */
    const fw = frac(2, wx, wy), fr = frac(3, wx, wy), fs = frac(4, wx, wy), fh = frac(5, wx, wy);
    /* swell is the gentle 6-mile roll ordinary country always had; it still decides hollows and damp ground, so lowland terrain is
       unchanged by the height model. */
    const cold = coldAt(y), white = H.snowline * Math.max(0, Math.min(2, 1 - y / H.polarMiles));   /* the height white ground is raised to */
    const swell = fbm(x / 6, y / 6, 3, s + 11), mtn = Math.min(1, fr + fs * (1 - cold)), hill = fh * (1 - mtn);
    const knoll = fbm(x / 1.4, y / 1.4, 3, s + 91), rg = 1 - Math.abs(2 * fbm(x / 2.6, y / 2.6, 4, s + 81) - 1);
    const dsea = seaAt(wx, wy), mass = massAt(wx, wy);
    const b = H.inland * (1 - Math.exp(-dsea / H.inlandMiles));                                    /* lowland base: 0 at the shore, climbing inland */
    const roll = (swell - .5) * 2 * H.roll * Math.min(1, dsea / 4);                                 /* local rise and fall, flat right at the coast */
    const hillH = H.hillMin + (H.hillMax - H.hillMin) * knoll;                                      /* knolls over the base */
    const mtnH = H.mtnMin + (H.mtnMax - H.mtnMin) * Math.min(1, mass / H.massMiles) * (.35 + .65 * rg * rg); /* ridged, higher deep inside a wide range */
    let e = b + roll * (1 - mtn - hill) + hill * hillH + mtn * mtnH;
    /* the World Map's white: near the origin's latitude a lone snow mile is only a high crag and a field 3 miles across reaches the
       snowline; in the cold north it is low rolling tundra */
    e += fs * Math.max(0, white * Math.min(1, (mass + 1) / 3) + (400 + 800 * rg) * (1 - cold) + 60 * cold - e);
    const lvl = dsea < 1.5 ? 0 : b;                                                                 /* shores run down to the water they touch */
    return { wx, wy, fw, fr, fs, fh, swell, b, e: fw > .5 ? lvl : Math.max(1, lvl + (e - lvl) * Math.max(0, Math.min(1, 1 - 2 * fw))) };
  };
}

/** The points of a course that its heights are worked out for: a quarter mile apart at most, and none closer than .06 mi to the last. */
export function heightCourse(course) {
  const out = []; for (const [i, p] of course.entries()) { const a = out[out.length - 1]; if (!a) { out.push(p); continue; } const d = Math.hypot(p.x - a.x, p.y - a.y); if (d < .06 && i < course.length - 1) continue;
    for (let k = 1, n = Math.ceil(d / .25); k <= n; k++) out.push(k === n ? p : { x: a.x + (p.x - a.x) * k / n, y: a.y + (p.y - a.y) * k / n }); }
  return out;
}
/** How high each creek and river runs along its heightCourse, in feet: never uphill. The courses are the GM's and stay; the ground is
    fitted to them. list: [{course, ground, inside}] (inside says which points the survey slice can answer for). Each starts at its
    higher end and follows the lowest ground within .3 mi, but always falls at least FALL feet a mile; it lies level across a lake; and
    wherever two come within .3 mi of each other they share one height, so neither climbs out of the other's bed below the meeting.
    Returns, for each, { h (null outside), cut }: cut is how far the stream lies under the ground its course crosses. */
const FALL = 1.5, MEET = .3;
export function streamProfiles(list) {
  const S = list.map(({ course, ground, inside = () => true }) => { const c = course.length ? heightCourse(course) : [];
    const at = c.map(p => inside(p) ? ground(p.x, p.y) : null), raw = at.map(g => g && g.e), lake = at.map(g => !!g && g.fw > .5);
    const h = c.map((p, i) => { if (raw[i] == null) return null; let v = raw[i];
      for (let k = 0; k < 8; k++) { const q = { x: p.x + .3 * Math.cos(k * Math.PI / 4), y: p.y + .3 * Math.sin(k * Math.PI / 4) }; if (inside(q)) v = Math.min(v, ground(q.x, q.y).e); } return v; });
    const ks = h.map((v, i) => i).filter(i => h[i] != null), n = Math.max(1, Math.round(ks.length / 10)), mean = a => a.reduce((t, i) => t + h[i], 0) / a.length;
    if (ks.length && mean(ks.slice(0, n)) < mean(ks.slice(-n))) ks.reverse();   /* ks runs downstream */
    return { c, raw, lake, h, ks }; });
  const settle = ({ c, lake, h, ks }) => { let at = null;
    for (const i of ks) { if (at != null) h[i] = Math.min(h[i], lake[i] && lake[at] ? h[at] : h[at] - FALL * Math.hypot(c[i].x - c[at].x, c[i].y - c[at].y)); h[i] = Math.max(1, h[i]); at = i; }
    for (let q = ks.length - 2; q >= 0; q--) if (lake[ks[q]] && lake[ks[q + 1]]) h[ks[q]] = h[ks[q + 1]]; };
  S.forEach(settle);
  /* the meetings: for each stretch of one stream that runs near another, the closest pair of points, and every pair within .2 mi */
  const grid = new Map(), cell = v => Math.floor(v / MEET), meets = [];
  S.forEach((b, n) => b.ks.forEach(q => { const k = cell(b.c[q].x) + "," + cell(b.c[q].y); if (!grid.has(k)) grid.set(k, []); grid.get(k).push([n, q]); }));
  S.forEach((a, n) => { const open = new Map();
    for (const i of a.ks) { const p = a.c[i], near = new Map();
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const [m, q] of grid.get((cell(p.x) + dx) + "," + (cell(p.y) + dy)) ?? []) { if (m <= n) continue; const d = Math.hypot(S[m].c[q].x - p.x, S[m].c[q].y - p.y); if (d <= MEET && !(near.get(m)?.d <= d)) near.set(m, { d, a, i, b: S[m], q }); }
      for (const m of open.keys()) if (!near.has(m)) open.delete(m);
      for (const [m, w] of near) { if (w.d < .2) meets.push({ ...w }); const o = open.get(m); if (!o) { open.set(m, w); meets.push(w); } else if (w.d < o.d) Object.assign(o, w); } } });
  /* a height only ever comes down, and only so many times: two streams drawn flowing opposite ways side by side would chase each other for ever */
  for (let n = 0, moved = meets.length > 0; moved && n < 12 + 2 * S.length; n++) { moved = false;
    for (const { a, i, b, q } of meets) if (Math.abs(a.h[i] - b.h[q]) >= .05) { a.h[i] = b.h[q] = Math.min(a.h[i], b.h[q]); moved = true; }
    if (moved) S.forEach(settle); }
  return S.map(({ h, raw }) => ({ h: h.map(v => v == null ? null : +v.toFixed(1)), cut: h.map((v, i) => v == null ? null : +Math.max(0, raw[i] - v).toFixed(1)) }));
}
export const isStream = l => l.kind === "creek" || l.kind === "river";
/** What a stored profile was worked out for; buildLand ignores one whose lines have been edited since. */
export const profileKey = (lines, seed) => strHash(JSON.stringify([seed | 0, lines.filter(l => isStream(l) && !l.auto).map(l => [l.id, l.kind, l.pts.map(p => [p.x, p.y])])]));
/* a valley's side at d miles from the stream, feet over the water: a flat floor one land cell wide, gentle at the foot, steeper where the
   stream had to cut deep or the ground stands high over it (rise), so that it meets that ground by itself before the valley's edge */
const side = d => { d = Math.max(0, d - .09); return 120 * d + 150 * d * d; }, VALLEY = 1.25, FADE = .3;
const valleySide = (d, cut, rise) => Math.max(side(d) * Math.max(1, cut / 200), rise * Math.min(1, Math.max(0, d - .09) / (VALLEY - FADE - .09)) ** 1.2);
const STEEP = 1;
const softMin = (a, b, k) => { const t = Math.max(0, k - Math.abs(a - b)) / k; return Math.min(a, b) - t * t * k * .25; };

/** Build the land of a frame. slice: survey slice reader (openAt, classAt). lines: [{id, kind, pts, profile?}]; profile
    is from streamProfiles over the whole course (main.mjs works it out from the full survey, so sheets and encounter maps agree); without it the
    slice's own stretch is used. pins: [{kind, x, y, home}]. */
export function buildLand({ seed = 1147, frame, slice, paint = "", lines = [], pins = [] }) {
  const s = seed | 0, i0 = Math.floor(frame.x0 / CELL), i1 = Math.ceil(frame.x1 / CELL), j0 = Math.floor(frame.y0 / CELL), j1 = Math.ceil(frame.y1 / CELL);
  const gw = i1 - i0, gh = j1 - j0, x0 = i0 * CELL, x1 = i1 * CELL, y0 = j0 * CELL, y1 = j1 * CELL;
  const terrain = new Uint8Array(gw * gh), elev = new Float32Array(gw * gh), base = new Float32Array(gw * gh), relief = new Float32Array(gw * gh), wet = new Float32Array(gw * gh), near = new Uint8Array(gw * gh), r = Math.ceil(.3 / CELL);
  const ground = groundReader(slice, s);
  const courses = lines.map(l => ({ ...l, course: lineCourse(l, s) })), streams = courses.filter(isStream), mine = streams.filter(l => !l.auto), small = streams.filter(l => l.auto), pkey = profileKey(lines, s);
  if (mine.some(l => l.profile?.of !== pkey || l.profile.h?.length !== heightCourse(l.course).length)) streamProfiles(mine.map(l => ({ course: l.course, ground, inside: slice.inside }))).forEach((p, i) => { mine[i].profile = p; });
  for (const l of streams) for (const p of l.course) {
    const ci = Math.floor(p.x / CELL) - i0, cj = j1 - 1 - Math.floor(p.y / CELL);
    for (let j = cj - r; j <= cj + r; j++) for (let i = ci - r; i <= ci + r; i++) if (i >= 0 && j >= 0 && i < gw && j < gh && (i - ci) ** 2 + (j - cj) ** 2 <= r * r) near[j * gw + i] = 1;
  }
  const villages = pins.filter(p => p.kind === "village");
  for (let j = 0; j < gh; j++) {
    const y = (j1 - j - .5) * CELL;
    for (let i = 0; i < gw; i++) {
      const x = (i0 + i + .5) * CELL, k = j * gw + i;
      const { wx, wy, fw, fr, fs, fh, swell, b, e } = ground(x, y);
      wet[k] = fw; base[k] = b; relief[k] = swell; elev[k] = e;
      if (fw > .5) { terrain[k] = T.water; continue; }
      if (fs > .5) { terrain[k] = T.snow; continue; }
      if (fr > .5 || fr + fs > .62) { terrain[k] = T.crag; continue; }
      let o = slice.openAt(wx, wy), fieldsNear = false;
      const cls = fh > .5 ? 5 : slice.classAt(x, y);
      for (const v of villages) {
        const dx = wx - v.x, dy = wy - v.y;
        if (v.home) {
          /* the home village: the notes put the tree line just north of it, which overrides the painted edge */
          o -= ss(.05, .6, dy) * ss(17, 10, Math.abs(dx)) * 1.15;
          o += ss(1.1, .15, Math.hypot(x - v.x, (y - v.y) > 0 ? (y - v.y) * 2.6 : (y - v.y) * .8)) * 1.3;
        } else o += ss(1.4, .25, Math.hypot(x - v.x, y - v.y)) * 1.3;
        if (Math.hypot(x - v.x, y - v.y) < 4) fieldsNear = true;
      }
      let t;
      if (cls === 5 && o > .5) t = T.hills;
      else if (fh > .5 && o <= .5) { t = fbm(x / 2.2, y / 2.2, 2, s + 71) > .45 ? T.woods : T.hills; }
      else if (o > .5) {
        t = T.rough;
        if (fieldsNear) { const n = fbm(x / .9, y / .9, 2, s + 31); let D = 99; for (const v of villages) D = Math.min(D, Math.hypot(x - v.x, y - v.y)); if (D < 1.05 + 1.5 * n) t = T.fields; }   /* one village's farmed land: about 5 square miles, nearly all within two miles of it */
      } else {
        const age = fbm(x / 2.6, y / 2.6, 3, s + 41) + .016 * Math.min(60, villages.reduce((m, v) => Math.min(m, Math.hypot(x - v.x, y - v.y)), 60)), damp = fbm(x / 1.1, y / 1.1, 2, s + 51);
        if (swell < .32 || (near[k] && damp > .5)) t = T.damp; else if (age > .67) t = T.old; else t = T.woods;
      }
      terrain[k] = t;
    }
  }
  const rows = typeof paint === "string" ? decodePaint(paint) : paint, byHand = new Uint8Array(gw * gh);   /* where the GM painted the sheet itself: paint wins, whatever the season or the height */
  for (const [j, list] of rows) { const jj = j1 - 1 - j; if (jj < 0 || jj >= gh) continue; for (const [a, n, v] of list) for (let i = Math.max(a, i0); i < Math.min(a + n, i1); i++) { terrain[jj * gw + i - i0] = v; byHand[jj * gw + i - i0] = 1; } }
  /* streams run downhill: the ground beside a course is lowered to the stream, as a valley (heights only, never the terrain). Water on the
     course (a lake, or a river painted as water) lies at the height of the stream beside it. No valley takes away the bed of another
     stream that runs higher: each keeps its own, with a steep bank down to the lower one. */
  const V = [...mine.map(l => [{ c: heightCourse(l.course), P: l.profile }]), small.map(l => ({ c: l.course, P: { h: l.course.map(p => p.h), cut: l.course.map(p => p.cut) } }))].filter(set => set.length).map(set => {
    const D = new Float32Array(gw * gh).fill(9), at = new Float32Array(gw * gh), cut = new Float32Array(gw * gh);   /* the small streams share one valley: they join each other at one height */
    for (const { c, P } of set) for (let q = 1; q < c.length; q++) { const a = c[q - 1], z = c[q]; if (P.h[q - 1] == null || P.h[q] == null) continue;
      const ia = Math.max(0, Math.floor((Math.min(a.x, z.x) - VALLEY) / CELL) - i0), ib = Math.min(gw - 1, Math.floor((Math.max(a.x, z.x) + VALLEY) / CELL) - i0), ja = Math.max(0, j1 - 1 - Math.floor((Math.max(a.y, z.y) + VALLEY) / CELL)), jb = Math.min(gh - 1, j1 - 1 - Math.floor((Math.min(a.y, z.y) - VALLEY) / CELL));
      const dx = z.x - a.x, dy = z.y - a.y, l2 = dx * dx + dy * dy || 1;
      for (let j = ja; j <= jb; j++) for (let i = ia; i <= ib; i++) { const x = (i0 + i + .5) * CELL, y = (j1 - j - .5) * CELL, t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / l2)), d = Math.hypot(x - a.x - t * dx, y - a.y - t * dy), k = j * gw + i;
        if (d < D[k]) { D[k] = d; at[k] = P.h[q - 1] + (P.h[q] - P.h[q - 1]) * t; cut[k] = P.cut[q - 1] + (P.cut[q] - P.cut[q - 1]) * t; } } }
    return { D, at, cut }; });
  if (V.length) for (let k = 0; k < elev.length; k++) { const e = elev[k]; let low = e, near = 9;
    for (const { D, at, cut } of V) if (D[k] < VALLEY) { near = Math.min(near, D[k]);
      const to = terrain[k] === T.water ? Math.min(e, at[k]) : softMin(e, at[k] + valleySide(D[k], cut[k], e - at[k]), 10); low = Math.min(low, e + (to - e) * (1 - ss(VALLEY - FADE, VALLEY, D[k]))); }
    if (near < VALLEY && V.length > 1) for (const { D, at } of V) if (D[k] < VALLEY) low = Math.max(low, Math.min(e, at[k] - 4000 * Math.max(0, D[k] - .1) - 8000 * (D[k] - near)));
    if (near < VALLEY) elev[k] = Math.max(terrain[k] === T.water ? 0 : 1, low); }
  /* soil slides off a slope over about 45 degrees: bare rock there, whatever the World Map shows (paint and water stay) */
  for (let j = 1; j < gh - 1; j++) for (let i = 1; i < gw - 1; i++) { const k = j * gw + i, t = terrain[k];
    if (!byHand[k] && (t === T.woods || t === T.old || t === T.rough || t === T.hills) && Math.hypot(elev[k + 1] - elev[k - 1], elev[k + gw] - elev[k - gw]) > 2 * CELL * 5280 * STEEP) terrain[k] = T.crag; }
  /* distance from shore across water, in miles (two-pass chamfer); land is 0. Water art reads depth bands and ripples from it. */
  const shore = new Float32Array(gw * gh), BIG = 1e6, d1 = CELL, d2 = CELL * Math.SQRT2;
  for (let k = 0; k < shore.length; k++) shore[k] = terrain[k] === T.water ? BIG : 0;
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) { const k = j * gw + i; if (!shore[k]) continue; let v = shore[k];
    if (i > 0) v = Math.min(v, shore[k - 1] + d1); if (j > 0) { v = Math.min(v, shore[k - gw] + d1); if (i > 0) v = Math.min(v, shore[k - gw - 1] + d2); if (i < gw - 1) v = Math.min(v, shore[k - gw + 1] + d2); } shore[k] = v; }
  for (let j = gh - 1; j >= 0; j--) for (let i = gw - 1; i >= 0; i--) { const k = j * gw + i; if (!shore[k]) continue; let v = shore[k];
    if (i < gw - 1) v = Math.min(v, shore[k + 1] + d1); if (j < gh - 1) { v = Math.min(v, shore[k + gw] + d1); if (i < gw - 1) v = Math.min(v, shore[k + gw + 1] + d2); if (i > 0) v = Math.min(v, shore[k + gw - 1] + d2); } shore[k] = v; }
  for (let k = 0; k < shore.length; k++) if (shore[k] >= BIG) shore[k] = 9;
  const idx = (x, y) => { const i = Math.floor(x / CELL) - i0, j = j1 - 1 - Math.floor(y / CELL); return (i < 0 || j < 0 || i >= gw || j >= gh) ? -1 : j * gw + i; };
  const land = {
    s, i0, j1, gw, gh, x0, x1, y0, y1, byHand, terrain, elev, base, relief, wet, shore, lines: courses, hasHeights: slice.hasHeights !== false,
    tAt: (x, y) => { const k = idx(x, y); return k < 0 ? T.rough : terrain[k]; },
    /** feet above the sea */
    elevAt: (x, y) => { const k = idx(x, y); return k < 0 ? 0 : elev[k]; },
    /** feet above the local lowland */
    riseAt: (x, y) => { const k = idx(x, y); return k < 0 ? 0 : elev[k] - base[k]; },
    /** the gentle lowland swell, 0..1, that decides hollows and ridges for the trees */
    reliefAt: (x, y) => { const k = idx(x, y); return k < 0 ? .5 : relief[k]; },
    wetAt: (x, y) => { const k = idx(x, y); return k < 0 ? 0 : wet[k]; },
    shoreAt: (x, y) => { const k = idx(x, y); return k < 0 ? 0 : shore[k]; },
    waterPoints: streams.flatMap(l => l.course)
  };
  land.fingerprint = landFingerprint(land);
  return land;
}

/** Fingerprint of a frame's land, to confirm the module and the sheet agree. */
export function landFingerprint(land, frame = land) {
  let hv = 0;
  for (let y = frame.y0 + .25; y < frame.y1; y += .5) for (let x = frame.x0 + .25; x < frame.x1; x += .5) hv = (hv * 31 + land.tAt(x, y)) | 0;
  return hv;
}
