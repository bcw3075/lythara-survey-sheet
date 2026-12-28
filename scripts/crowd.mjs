/* Pins that lie on one another. The pins of a sheet keep one screen size. Zoomed out, the less important of a crowd wait; zoomed in, they are drawn beside it, each with a thin
   line to its true spot (fanOut). Only the picture and the label move, inside the pin itself: its saved place never changes, a click works where
   the picture is, and whatever hides the pin from someone hides its line too. Pins placed by hand, on any map, do the same at their own size. */
import { fanOut } from "./rules.mjs";
const PIN_PX = 48, LABEL_PX = 15, RANK = { village: 0, gate: 1, ruin: 2, camp: 3, site: 4 };
export const FAN_FROM = 1;   /* the zoom from which a crowd is spread out: a mile is 150 screen px there */
const PALE = 0xf1e6c9, DARK = 0x1d150e;
const placed = new WeakMap();   /* pin -> how it was last drawn: { zoom, show, dx, dy } in screen px from its true spot */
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
  g.lssLine = key; g.scale.set(1 / zoom); g.clear();
  for (const [width, color] of [[4, DARK], [1.8, PALE]]) g.lineStyle(width * thick, color, 1).moveTo(0, 0).lineTo(dx, dy);
  g.lineStyle(1.8 * thick, DARK, 1).beginFill(PALE).drawCircle(0, 0, 4.5 * thick).endFill();
}
/* Foundry puts the label back under the true spot whenever it refreshes a pin: move it again in the same frame, or it flickers */
export const keepPlace = n => { if (placed.has(n) && n.controlIcon && !n.destroyed) placed.get(n).own ? shiftBoth(n) : put(n); };

/* ---------- pins placed by hand ---------- */
/* They keep their own size, so nothing but the place of the picture and the label is touched, and only while the pin is moved aside. Foundry (and
   modules that style pins) put both back now and then: what stands where we left it is moved from where it stood before, anything else from where it is. */
const shifted = new WeakMap();   /* picture or label -> { x, y } where we put it, and the place it had */
function shift(o, dx, dy) {
  if (!o) return; const was = shifted.get(o), from = was && o.x === was.x && o.y === was.y ? was.from : { x: o.x, y: o.y };
  if (!was && !dx && !dy) return;
  o.position.set(from.x + dx, from.y + dy); if (dx || dy) shifted.set(o, { x: o.x, y: o.y, from }); else shifted.delete(o);
}
const shiftBoth = n => { const { zoom, dx, dy } = placed.get(n); shift(n.controlIcon, dx / zoom, dy / zoom); shift(n.tooltip, dx / zoom, dy / zoom); };
function placeOwn(n, zoom, dx, dy) { placed.set(n, { own: true, zoom, show: true, dx, dy, thick: Math.min(1, n.document.iconSize * zoom / PIN_PX) }); shiftBoth(n); line(n); }
/* the label counts where it always shows, not when the mouse or the highlight key brings it up for a moment */
const labelled = new WeakMap();
function labelOf(n) {
  const t = n.tooltip; if (!t) return null; if (!n.hover && !n.layer?.highlightObjects) labelled.set(n, t.visible && !!t.text);
  return labelled.get(n) && t.anchor.x === .5 && t.anchor.y !== .5 ? { w: t.width, h: t.height, top: t.anchor.y === 1 } : null;
}
/* a pin placed by hand, k map units to one of ours: a little overlap of two pictures is not a crowd */
const LEEWAY = .8, ROOM = 12;   /* Foundry's gap between a picture and its label, in map units */
/* the room it needs beside others: all of it, with the frame Foundry or More Pin Options may draw round the picture */
const ownBox = (n, k) => {
  const d = n.document, r = d.iconSize / 2 + 3, l = labelOf(n), side = l ? d.iconSize / 2 + ROOM + l.h : 0;
  return { x: d.x * k, y: d.y * k, w: Math.max(2 * r, l?.w ?? 0) * k, above: (l?.top ? side : r) * k, below: (l && !l.top ? side : r) * k };
};
/* what must stay readable of a pin at its true spot, picture and name, each a little smaller than drawn */
const partsOf = n => {
  const d = n.document, r = d.iconSize * LEEWAY / 2, l = labelOf(n), parts = [{ x: d.x, y: d.y, w: r, h: r }];
  if (l) parts.push({ x: d.x, y: d.y + (l.top ? -1 : 1) * (d.iconSize / 2 + ROOM + l.h / 2), w: l.w * LEEWAY / 2, h: l.h * LEEWAY / 2 }); return parts;
};
const clash = (a, b) => a.some(p => b.some(q => Math.abs(p.x - q.x) < p.w + q.w && Math.abs(p.y - q.y) < p.h + q.h));
let lastOwn = { key: null, at: [] };
/** Pins placed by hand: one whose picture or name lies on an earlier one's is drawn beside it with a line to its true spot. Worked out in map units, so zooming moves nothing.
    notes: the pins this person can see, the oldest first. on: false puts them all back. taken: a sheet's own pins as drawn, { x, y, w, above, below } in map units; they come first. */
export function layoutOwn(notes, zoom, on = true, taken = []) {
  if (!on || notes.length + taken.length < 2) { for (const n of notes) if (placed.has(n)) placeOwn(n, zoom, 0, 0); return; }
  if (!notes.length) return;
  const sizes = notes.map(n => n.document.iconSize).sort((a, b) => a - b), k = PIN_PX / sizes[sizes.length >> 1];
  const still = taken.map(t => [{ x: t.x, y: t.y + (t.below - t.above) / 2, w: t.w * LEEWAY / 2, h: (t.above + t.below) * LEEWAY / 2 }]), boxes = notes.map(n => ({ n, ...ownBox(n, k) }));
  for (const b of boxes) { const parts = partsOf(b.n); b.fixed = !still.some(o => clash(o, parts)); if (b.fixed) still.push(parts); }
  boxes.sort((a, b) => b.fixed - a.fixed);   /* what stays has its place before the others look for theirs */
  const plain = [...taken.map(t => ({ x: t.x * k, y: t.y * k, w: t.w * k, above: t.above * k, below: t.below * k, fixed: true })), ...boxes.map(({ n, ...b }) => b)];
  const key = JSON.stringify([taken.length, plain]); if (key !== lastOwn.key) lastOwn = { key, at: fanOut(plain).slice(taken.length) };
  boxes.forEach((b, i) => { const q = lastOwn.at[i] ?? b, s = zoom / k; if (q.x !== b.x || q.y !== b.y || placed.has(b.n)) placeOwn(b.n, zoom, (q.x - b.x) * s, (q.y - b.y) * s); });   /* no room: it stays on its spot, never hidden */
}

/** A sheet's own pins, before those placed by hand; the answer is what they take up, for layoutOwn. notes: the pins of this sheet that this person can see. kindOf(note): village, gate, ruin, camp or site. */
export function layoutCrowd(notes, kindOf, zoom) {
  const rank = n => RANK[kindOf(n)] ?? 5, pins = [...notes].sort((a, b) => rank(a) - rank(b) || (a.document.id < b.document.id ? -1 : 1));   /* by id, for the layer's own order changes */
  /* measured in screen px from the map's own corner, so panning changes nothing */
  const boxes = pins.map(n => ({ x: n.document.x * zoom, y: n.document.y * zoom, w: Math.max(PIN_PX, (n.document.text || n.document.label || "").length * 8), above: PIN_PX / 2, below: PIN_PX / 2 + LABEL_PX + 4, stays: rank(n) === 0 }));
  let at;
  if (zoom >= FAN_FROM) { const key = JSON.stringify(boxes); if (key !== last.key) last = { key, at: fanOut(boxes) }; at = last.at; }
  else { const kept = []; at = boxes.map((p, i) => { const crowded = kept.some(o => Math.abs(p.x - o.x) < (p.w + o.w) / 2 && Math.abs(p.y - o.y) < p.above + p.below); if (crowded && !pins[i].hover) return null; kept.push(p); return p; }); }
  pins.forEach((n, i) => { const p = boxes[i], q = at[i]; placed.set(n, { zoom, show: !!q || !!n.hover, dx: q ? q.x - p.x : 0, dy: q ? q.y - p.y : 0 }); put(n); line(n); });
  /* a pin moved aside takes up its dot as well */
  return boxes.flatMap((p, i) => { const q = at[i], as = (c, w, above, below) => ({ x: c.x / zoom, y: c.y / zoom, w: w / zoom, above: above / zoom, below: below / zoom }); return !q ? [] : [as(q, p.w, p.above, p.below), ...(q.x !== p.x || q.y !== p.y ? [as(p, 12, 6, 6)] : [])]; });
}
