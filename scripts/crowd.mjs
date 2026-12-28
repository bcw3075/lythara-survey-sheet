/* Pins that lie on one another. The pins of a sheet keep one screen size. Zoomed out, the less important of a crowd wait; zoomed in, they are drawn beside it, each with a thin
   line to its true spot (fanOut). Only the picture and the label move, inside the pin itself: its saved place never changes, a click works where
   the picture is, and whatever hides the pin from someone hides its line too. Pins placed by hand, on any map, do the same. */
import { fanOut } from "./rules.mjs";
const PIN_PX = 26, LABEL_PX = 15, RANK = { village: 0, gate: 1, ruin: 2, camp: 3, site: 4 };
export const FAN_FROM = 1;   /* the zoom from which a crowd is spread out: a mile is 150 screen px there */
const PALE = 0xf1e6c9, DARK = 0x1d150e;
const placed = new WeakMap();   /* pin -> how it was last drawn: { zoom, show, dx, dy } in screen px from its true spot, and the room it takes there, box: { icon, w, above, below } */
let last = { key: null, at: [] };

function put(n) {
  const { zoom, show, dx, dy } = placed.get(n), d = n.document, t = n.tooltip, icon = n.controlIcon;
  icon.scale.set(PIN_PX / (d.iconSize * zoom)); icon.position.set(dx / zoom, dy / zoom); icon.visible = show;
  if (t) { t.scale.set(LABEL_PX / (d.fontSize * zoom)); t.position.set(dx / zoom, (dy + PIN_PX / 2 + 2) / zoom); t.visible = show; }
}
/* a child of the pin, under its picture, so it shows and goes with the pin */
function line(n) {
  const { zoom, show, dx, dy, thick = 1 } = placed.get(n), want = show && (dx || dy);
  let g = n.children.find(c => c.lssLine);
  if (!want) { if (g?.lssLine !== "none") { g?.clear(); if (g) g.lssLine = "none"; } return; }
  if (!g) { g = n.addChildAt(new PIXI.Graphics(), 0); g.eventMode = "none"; }
  const key = `${zoom},${dx},${dy}`; if (g.lssLine === key) return;   /* a pan changes nothing */
  g.lssLine = key; g.scale.set(1 / zoom); ink(g, { x: 0, y: 0 }, { x: dx, y: dy }, thick);
}
/* from a dot on the true spot */
function ink(g, spot, to, thick = 1) {
  g.clear(); for (const [width, color] of [[4, DARK], [1.8, PALE]]) g.lineStyle(width * thick, color, 1).moveTo(spot.x, spot.y).lineTo(to.x, to.y);
  g.lineStyle(1.8 * thick, DARK, 1).beginFill(PALE).drawCircle(spot.x, spot.y, 4.5 * thick).endFill();
}
/* Foundry puts the label back under the true spot whenever it refreshes a pin: move it again in the same frame, or it flickers */
export const keepPlace = n => { if (placed.has(n) && n.controlIcon && !n.destroyed) placed.get(n).own ? setBoth(n) : put(n); };

/* ---------- pins placed by hand ---------- */
/* They keep one size on the screen too (Rhea, 2026-12-28: "they get smaller the closer you get so they only need to slide when your zoomed out"), each as
   large beside the others as it was set. Only the picture and the label are touched. Foundry (and modules that style pins) put their place back now and
   then, but not their scale: each of the two that stands as we left it is reckoned from what it was before, anything else from what it is. */
const OWN_PX = 22, PIN_MIN = 15, PIN_MAX = 35, NAME_MIN = 13, NAME_MAX = 18;   /* on the screen: the usual pin of a map; the others by their own size, none too small to click or in the way; names readable */
/* on the World Map, where few places lie on much land, twice as large (Rhea, 2026-12-28: "for the overworld map, I think they need to be larger") */
export const WORLD_TIMES = 2;
const within = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const usualOf = sizes => [...sizes].sort((a, b) => a - b)[sizes.length - 1 >> 1];
/* screen px to one map unit of this pin's own picture, and of its name. usual: the usual saved size here */
const sizeOf = (n, usual, times = 1) => { const d = n.document, k = within(d.iconSize * OWN_PX / usual, PIN_MIN, PIN_MAX) * times / d.iconSize, font = d.fontSize || 32; return { k, kn: within(font * k, NAME_MIN, NAME_MAX) / font }; };
const base = new WeakMap();   /* picture or label -> what we set, { x, y, s }, and what it had, { px, py, ps } */
function set(o, dx, dy, f, g = f) {   /* f: its place, g: its size */
  if (!o) return; const was = base.get(o), px = was && o.x === was.x ? was.px : o.x, py = was && o.y === was.y ? was.py : o.y, ps = was && o.scale.x === was.s ? was.ps : o.scale.x;
  o.position.set(px * f + dx, py * f + dy); o.scale.set(ps * g); base.set(o, { x: o.x, y: o.y, s: o.scale.x, px, py, ps });
}
const setBoth = n => { const { zoom, dx, dy, f, g } = placed.get(n); set(n.controlIcon, dx / zoom, dy / zoom, f); set(n.tooltip, dx / zoom, dy / zoom, f, g); };
/* size: from sizeOf; none gives the pin back as Foundry draws it */
function placeOwn(n, zoom, dx, dy, size, box) { placed.set(n, { own: true, box, zoom, show: true, dx, dy, f: size ? size.k / zoom : 1, g: size ? size.kn / zoom : 1, thick: size ? Math.min(1, n.document.iconSize * size.k / PIN_PX) : 1 }); setBoth(n); line(n); }
/* the label counts where it always shows, not when the mouse or the highlight key brings it up for a moment */
const labelled = new WeakMap();
function labelOf(n) {
  const t = n.tooltip; if (!t) return null; if (!n.hover && !n.layer?.highlightObjects) labelled.set(n, t.visible && !!t.text);
  if (!labelled.get(n) || t.anchor.x !== .5 || t.anchor.y === .5) return null;
  const was = base.get(t), f = was && t.scale.x === was.s ? was.s / was.ps : 1; return { w: t.width / f, h: t.height / f, top: t.anchor.y === 1 };
}
const LEEWAY = .8, ROOM = 12;   /* a little overlap is not a crowd; Foundry's gap between a picture and its label, in map units */
/* The room it needs beside others, in screen px: all of it, with the frame Foundry or More Pin Options may draw round the picture */
const ownBox = (n, zoom, { k, kn }) => {
  const d = n.document, r = (d.iconSize / 2 + 3) * k, l = labelOf(n), side = l ? (d.iconSize / 2 + ROOM) * k + l.h * kn : 0;
  return { x: d.x * zoom, y: d.y * zoom, w: Math.max(2 * r, (l?.w ?? 0) * kn), above: l?.top ? side : r, below: l && !l.top ? side : r };
};
/* what must stay readable of a pin at its true spot, picture and name, each a little smaller than drawn */
const partsOf = (n, zoom, { k, kn }) => {
  const d = n.document, x = d.x * zoom, y = d.y * zoom, r = d.iconSize * LEEWAY / 2 * k, l = labelOf(n), parts = [{ x, y, w: r, h: r }];
  if (l) parts.push({ x, y: y + (l.top ? -1 : 1) * ((d.iconSize / 2 + ROOM) * k + l.h / 2 * kn), w: l.w * LEEWAY / 2 * kn, h: l.h * LEEWAY / 2 * kn }); return parts;
};
const clash = (a, b) => a.some(p => b.some(q => Math.abs(p.x - q.x) < p.w + q.w && Math.abs(p.y - q.y) < p.h + q.h));
let lastOwn = { key: null, at: [] };
/** Pins placed by hand: one size on the screen, and one whose picture or name lies on an earlier one's is drawn beside it with a line to its true spot.
    notes: the pins this person can see, the oldest first. on: false puts them all back. taken: a sheet's own pins as drawn, { x, y, w, above, below } in screen px from the map's
    corner; they come first. held: the copies under the mouse while pins are dragged, which only get the size.
    sizes: the saved size of every such pin on the map, also those this person can't see, so that no pin changes size when another comes into sight.
    times: how much larger than elsewhere this map's pins are. */
export function layoutOwn(notes, zoom, { on = true, taken = [], held = [], sizes = [], times = 1 } = {}) {
  if (!on) { for (const n of notes) if (placed.has(n)) placeOwn(n, zoom, 0, 0); return; }
  if (!notes.length && !held.length) return;
  const usual = usualOf(sizes.length ? sizes : [...notes, ...held].map(n => n.document.iconSize));
  const still = taken.map(t => [{ x: t.x, y: t.y + (t.below - t.above) / 2, w: t.w * LEEWAY / 2, h: (t.above + t.below) * LEEWAY / 2 }]), size = new Map([...notes, ...held].map(n => [n, sizeOf(n, usual, times)])), boxes = notes.map(n => ({ n, ...ownBox(n, zoom, size.get(n)) }));
  for (const b of boxes) { const parts = partsOf(b.n, zoom, size.get(b.n)); b.fixed = !still.some(o => clash(o, parts)); if (b.fixed) still.push(parts); }
  boxes.sort((a, b) => b.fixed - a.fixed);   /* what stays has its place before the others look for theirs */
  const plain = [...taken.map(t => ({ ...t, fixed: true })), ...boxes.map(({ n, ...b }) => b)];
  const key = JSON.stringify([taken.length, plain]); if (key !== lastOwn.key) lastOwn = { key, at: fanOut(plain).slice(taken.length) };
  boxes.forEach((b, i) => { const q = lastOwn.at[i] ?? b; placeOwn(b.n, zoom, q.x - b.x, q.y - b.y, size.get(b.n), { icon: b.n.document.iconSize * size.get(b.n).k, w: b.w, above: b.above, below: b.below }); });   /* no room: it stays on its spot, never hidden */
  for (const n of held) placeOwn(n, zoom, 0, 0, size.get(n));
}

/* ---------- the party's token ---------- */
/* On a sheet and on the World Map it keeps one size on the screen like the pins round it (Rhea, 2026-12-28: "the party icon needs to be about the same size as all of the
   other icons on that map", "the party icons should follow however the other icons are on the world map"). The pins keep their places: where the party lies on one, its icon is
   drawn beside it with a line to its true spot ("the party pin is the one that should kind of move out and then put a line to where it is"). Only the drawing on this screen:
   the token's saved size, place, sight and gates are untouched. */
const PARTY_PX = 30;
/** Screen px to one map unit of the party's token. On a sheet it is a little larger than the pins, to be found among them. */
export const partyOnSheet = t => PARTY_PX / t.document.getSize().width;
/** On the World Map it is as large beside the pins as it was set (Rhea's marker is a small tent with its name in the picture). sizes: the saved sizes of the pins there. */
export const partyOnWorld = (t, sizes) => sizes.length ? OWN_PX * WORLD_TIMES / usualOf(sizes) : partyOnSheet(t) * WORLD_TIMES;
const pictures = new WeakMap();   /* the token's picture -> the scale we set, { x, y }, and the one Foundry gave it, { px, py } */
const aside = new WeakMap();      /* the token -> how far from its true spot it is drawn, { x, y } in screen px */
/** On its way: drawn on its true spot until it stands, or it would hop past every pin it goes by. */
export const partyMoves = t => !!t.movementAnimationPromise;
const given = m => { const was = pictures.get(m), ours = was && m.scale.x === was.x && m.scale.y === was.y; return ours ? { x: was.px, y: was.py } : { x: m.scale.x, y: m.scale.y }; };

/* Where a picture has something drawn, as parts of its size from its middle: a marker may be a small drawing over a name, with much empty round it. One box for each band of rows */
const WHOLE = [{ l: -.5, r: .5, t: -.5, b: .5 }], bands = new WeakMap();
function bandsOf(texture) {
  const src = texture?.baseTexture?.resource?.source; if (!src) return WHOLE; if (bands.has(src)) return bands.get(src);
  let out = WHOLE; try {
    const N = 100, c = document.createElement("canvas"); c.width = c.height = N; const g = c.getContext("2d"), f = texture.frame, k = src.width / texture.baseTexture.width || 1; g.drawImage(src, f.x * k, f.y * k, f.width * k, f.height * k, 0, 0, N, N);
    const a = g.getImageData(0, 0, N, N).data, found = []; let now = null, gap = 0;
    for (let y = 0; y < N; y++) { let l = N, r = -1; for (let x = 0; x < N; x++) if (a[(y * N + x) * 4 + 3] > 90) { l = Math.min(l, x); r = x; }
      if (r < 0) { if (++gap > 3) now = null; continue; } gap = 0; if (!now) found.push(now = { l, r: r + 1, t: y, b: y + 1 }); else { now.l = Math.min(now.l, l); now.r = Math.max(now.r, r + 1); now.b = y + 1; } }
    if (found.length) out = found.map(o => ({ l: o.l / N - .5, r: o.r / N - .5, t: o.t / N - .5, b: o.b / N - .5 }));
  } catch { /* a picture that can't be read counts whole */ }
  bands.set(src, out); return out;
}
/* what it takes up on the screen, round its middle */
function partyParts(t, k) { const m = t.mesh, s = given(m), w = (m.texture?.width ? m.texture.width * Math.abs(s.x) : t.document.getSize().width) * k, h = (m.texture?.height ? m.texture.height * Math.abs(s.y) : t.document.getSize().width) * k; return bandsOf(m.texture).map(o => ({ l: o.l * w, r: o.r * w, t: o.t * h, b: o.b * h })); }

/** Draws it as it was last placed. k: from partyOnSheet or partyOnWorld; null gives it back as Foundry draws it. The copy under the mouse is never aside: Foundry
    holds its true spot under the mouse, so it lands where it is let go. */
export function drawParty(t, zoom, k) {
  if (!t.mesh || t.destroyed) return; const own = k === null; if (own) k = zoom; const { width: w, height: h } = t.document.getSize(), f = k / zoom, u = 1 / k, m = t.mesh, { x: px, y: py } = given(m);   /* u: one screen px, inside the token */
  const o = (!own && !t.isPreview && !partyMoves(t) && aside.get(t)) || { x: 0, y: 0 }, c = t.center;
  m.scale.set(px * f, py * f); m.position.set(c.x + o.x / zoom, c.y + o.y / zoom); pictures.set(m, { x: m.scale.x, y: m.scale.y, px, py });
  /* its frame, name and click area, shrunk round its middle and moved along; Foundry sets where it stands but not these two */
  t.scale.set(f); t.pivot.set(w / 2 * (1 - 1 / f) - o.x * u, h / 2 * (1 - 1 / f) - o.y * u);
  for (const text of [t.nameplate, t.tooltip]) if (text) text.scale.set(own ? canvas.dimensions?.uiScale ?? 1 : LABEL_PX * u / (text.style?.fontSize || 24));
  /* aside it may lie on ground the token doesn't see, where the fog covers its picture: the same picture once more on the token itself, which no fog covers. Whoever sees the token sees it. After voidMesh, with which Foundry clears the picture's shape out of this layer */
  let twin = t.children.find(c => c.lssTwin); const off = !!(o.x || o.y) && !!m.texture;
  if (off && !twin) { twin = t.addChildAt(new PIXI.Sprite(m.texture), t.children.indexOf(t.voidMesh) + 1); twin.lssTwin = true; twin.eventMode = "none"; twin.anchor.set(.5); }
  if (twin) { twin.visible = off; if (off) { twin.texture = m.texture; twin.tint = m.tint; twin.alpha = m.alpha; twin.rotation = m.rotation; twin.position.set(w / 2, h / 2); twin.scale.set(px, py); } }
  /* a child of the token, so it shows and goes with it; it stops where the icon begins */
  let g = t.children.find(c => c.lssLine); const key = `${u},${o.x},${o.y}`;
  if (!o.x && !o.y) { if (g && g.lssLine !== "none") { g.clear(); g.lssLine = "none"; } return; }
  if (!g) { g = t.addChildAt(new PIXI.Graphics(), 0); g.eventMode = "none"; } if (g.lssLine === key) return;
  /* how far along from the true spot to its middle the line meets something of the icon */
  const meets = ({ l, r, t: top, b }) => { let from = 0, to = 1; for (const [d, lo, hi] of [[o.x, l, r], [o.y, top, b]]) { if (Math.abs(d) < 1e-9) { if (lo > 0 || hi < 0) return 1; continue; } const a = 1 + lo / d, z = 1 + hi / d; from = Math.max(from, Math.min(a, z)); to = Math.min(to, Math.max(a, z)); } return from < to ? from : 1; };
  const end = 1 - Math.min(...partyParts(t, k).map(meets)); g.lssLine = key; g.position.set(w / 2, h / 2); g.scale.set(u); ink(g, { x: -o.x, y: -o.y }, { x: -o.x * end, y: -o.y * end });
}
let lastParty = { key: null, at: null };
/** Finds its place among the pins as they are drawn now, then draws it. notes: the pins this person can see; only those count, so its place gives no hidden one away. */
export function layoutParty(t, zoom, k, notes) {
  const c = t.center, own = partyParts(t, k), x0 = c.x * zoom, y0 = c.y * zoom, me = { x: x0, y: y0, w: 2 * Math.max(...own.map(o => Math.max(-o.l, o.r))), above: Math.max(1, -Math.min(...own.map(o => o.t))), below: Math.max(1, ...own.map(o => o.b)) };
  const pins = notes.flatMap(n => {
    const d = n.document, q = placed.get(n), raw = d.iconSize * zoom, box = q ? q.box ?? (q.own && { icon: raw, w: raw, above: raw / 2, below: raw / 2 }) : { icon: raw, w: raw, above: raw / 2, below: raw / 2 };
    if (!box) return [];   /* one that waits in a crowd, or shows only under the mouse */
    const x = d.x * zoom, y = d.y * zoom; return [{ ...box, x, y, at: { x: x + (q?.dx ?? 0), y: y + (q?.dy ?? 0) } }];
  });
  /* what must stay readable: the picture, and the name above or under it */
  const parts = ({ icon, w, above, below, at }) => { const up = above > below, l = Math.max(above, below) - icon / 2; return [{ ...at, w: icon / 2, h: icon / 2 }, ...(l > 1 ? [{ x: at.x, y: at.y + (up ? -1 : 1) * (icon + l) / 2, w: w * LEEWAY / 2, h: l / 2 }] : [])]; };
  const key = JSON.stringify([me, pins]);
  if (key !== lastParty.key) {
    const mine = own.map(o => ({ x: x0 + (o.l + o.r) / 2, y: y0 + (o.t + o.b) / 2, w: (o.r - o.l) * LEEWAY / 2, h: (o.b - o.t) * LEEWAY / 2 }));
    const at = pins.some(p => clash(parts(p), mine)) ? fanOut([...pins, me]).at(-1) : null; lastParty = { key, at: at && { x: at.x - me.x, y: at.y - me.y } };
  }
  if (lastParty.at) aside.set(t, lastParty.at); else aside.delete(t);   /* no room: on its true spot */
  drawParty(t, zoom, k);
}

/** A sheet's own pins, before those placed by hand; the answer is what they take up, for layoutOwn. notes: the pins of this sheet that this person can see. kindOf(note): village, gate, ruin, camp or site. */
export function layoutCrowd(notes, kindOf, zoom) {
  const rank = n => RANK[kindOf(n)] ?? 5, pins = [...notes].sort((a, b) => rank(a) - rank(b) || (a.document.id < b.document.id ? -1 : 1));   /* by id, for the layer's own order changes */
  /* measured in screen px from the map's own corner, so panning changes nothing */
  const boxes = pins.map(n => ({ x: n.document.x * zoom, y: n.document.y * zoom, w: Math.max(PIN_PX, (n.document.text || n.document.label || "").length * 8), above: PIN_PX / 2, below: PIN_PX / 2 + LABEL_PX + 4, stays: rank(n) === 0 }));
  let at;
  if (zoom >= FAN_FROM) { const key = JSON.stringify(boxes); if (key !== last.key) last = { key, at: fanOut(boxes) }; at = last.at; }
  else { const kept = []; at = boxes.map((p, i) => { const crowded = kept.some(o => Math.abs(p.x - o.x) < (p.w + o.w) / 2 && Math.abs(p.y - o.y) < p.above + p.below); if (crowded && !pins[i].hover) return null; kept.push(p); return crowded ? { ...p, waits: true } : p; }); }
  pins.forEach((n, i) => { const p = boxes[i], q = at[i]; placed.set(n, { zoom, box: q && !q.waits && { icon: PIN_PX, w: p.w, above: p.above, below: p.below }, show: !!q || !!n.hover, dx: q ? q.x - p.x : 0, dy: q ? q.y - p.y : 0 }); put(n); line(n); });
  /* a pin moved aside takes up its dot as well */
  return boxes.flatMap((p, i) => { const q = at[i], as = (c, w, above, below) => ({ x: c.x, y: c.y, w, above, below }); return !q ? [] : [as(q, p.w, p.above, p.below), ...(q.x !== p.x || q.y !== p.y ? [as(p, 12, 6, 6)] : [])]; });
}
