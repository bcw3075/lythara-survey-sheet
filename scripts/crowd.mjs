/* Pins that lie on one another. The pins of a sheet keep one screen size. Zoomed out, the less important of a crowd wait; zoomed in, they are drawn beside it, each with a thin
   line to its true spot (fanOut). Only the picture and the label move, inside the pin itself: its saved place never changes, a click works where
   the picture is, and whatever hides the pin from someone hides its line too. Pins placed by hand, on any map, do the same. */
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
export const keepPlace = n => { if (placed.has(n) && n.controlIcon && !n.destroyed) placed.get(n).own ? setBoth(n) : put(n); };

/* ---------- pins placed by hand ---------- */
/* They keep one size on the screen too (Rhea, 2026-12-28: "they get smaller the closer you get so they only need to slide when your zoomed out"), each as
   large beside the others as it was set. Only the picture and the label are touched. Foundry (and modules that style pins) put their place back now and
   then, but not their scale: each of the two that stands as we left it is reckoned from what it was before, anything else from what it is. */
const OWN_PX = 40;   /* the usual pin of a map; the others by their own size */
const base = new WeakMap();   /* picture or label -> what we set, { x, y, s }, and what it had, { px, py, ps } */
function set(o, dx, dy, f) {
  if (!o) return; const was = base.get(o), kept = was && o.x === was.x && o.y === was.y, px = kept ? was.px : o.x, py = kept ? was.py : o.y, ps = was && o.scale.x === was.s ? was.ps : o.scale.x;
  o.position.set(px * f + dx, py * f + dy); o.scale.set(ps * f); base.set(o, { x: o.x, y: o.y, s: o.scale.x, px, py, ps });
}
const setBoth = n => { const { zoom, dx, dy, f } = placed.get(n); set(n.controlIcon, dx / zoom, dy / zoom, f); set(n.tooltip, dx / zoom, dy / zoom, f); };
function placeOwn(n, zoom, dx, dy, k) { placed.set(n, { own: true, zoom, show: true, dx, dy, f: k ? k / zoom : 1, thick: k ? Math.min(1, n.document.iconSize * k / PIN_PX) : 1 }); setBoth(n); line(n); }
/* the label counts where it always shows, not when the mouse or the highlight key brings it up for a moment */
const labelled = new WeakMap();
function labelOf(n) {
  const t = n.tooltip; if (!t) return null; if (!n.hover && !n.layer?.highlightObjects) labelled.set(n, t.visible && !!t.text);
  if (!labelled.get(n) || t.anchor.x !== .5 || t.anchor.y === .5) return null;
  const was = base.get(t), f = was && t.scale.x === was.s ? was.s / was.ps : 1; return { w: t.width / f, h: t.height / f, top: t.anchor.y === 1 };
}
const LEEWAY = .8, ROOM = 12;   /* a little overlap is not a crowd; Foundry's gap between a picture and its label, in map units */
/* k: screen px to one map unit of a pin's own size. The room it needs beside others: all of it, with the frame Foundry or More Pin Options may draw round the picture */
const ownBox = (n, zoom, k) => {
  const d = n.document, r = d.iconSize / 2 + 3, l = labelOf(n), side = l ? d.iconSize / 2 + ROOM + l.h : 0;
  return { x: d.x * zoom, y: d.y * zoom, w: Math.max(2 * r, l?.w ?? 0) * k, above: (l?.top ? side : r) * k, below: (l && !l.top ? side : r) * k };
};
/* what must stay readable of a pin at its true spot, picture and name, each a little smaller than drawn */
const partsOf = (n, zoom, k) => {
  const d = n.document, x = d.x * zoom, y = d.y * zoom, r = d.iconSize * LEEWAY / 2 * k, l = labelOf(n), parts = [{ x, y, w: r, h: r }];
  if (l) parts.push({ x, y: y + (l.top ? -1 : 1) * (d.iconSize / 2 + ROOM + l.h / 2) * k, w: l.w * LEEWAY / 2 * k, h: l.h * LEEWAY / 2 * k }); return parts;
};
const clash = (a, b) => a.some(p => b.some(q => Math.abs(p.x - q.x) < p.w + q.w && Math.abs(p.y - q.y) < p.h + q.h));
let lastOwn = { key: null, at: [] };
/** Pins placed by hand: one size on the screen, and one whose picture or name lies on an earlier one's is drawn beside it with a line to its true spot.
    notes: the pins this person can see, the oldest first. on: false puts them all back. taken: a sheet's own pins as drawn, { x, y, w, above, below } in screen px from the map's
    corner; they come first. held: the copies under the mouse while pins are dragged, which only get the size. */
export function layoutOwn(notes, zoom, { on = true, taken = [], held = [] } = {}) {
  if (!on) { for (const n of notes) if (placed.has(n)) placeOwn(n, zoom, 0, 0); return; }
  if (!notes.length) return;
  const sizes = notes.map(n => n.document.iconSize).sort((a, b) => a - b), k = OWN_PX / sizes[sizes.length >> 1];
  const still = taken.map(t => [{ x: t.x, y: t.y + (t.below - t.above) / 2, w: t.w * LEEWAY / 2, h: (t.above + t.below) * LEEWAY / 2 }]), boxes = notes.map(n => ({ n, ...ownBox(n, zoom, k) }));
  for (const b of boxes) { const parts = partsOf(b.n, zoom, k); b.fixed = !still.some(o => clash(o, parts)); if (b.fixed) still.push(parts); }
  boxes.sort((a, b) => b.fixed - a.fixed);   /* what stays has its place before the others look for theirs */
  const plain = [...taken.map(t => ({ ...t, fixed: true })), ...boxes.map(({ n, ...b }) => b)];
  const key = JSON.stringify([taken.length, plain]); if (key !== lastOwn.key) lastOwn = { key, at: fanOut(plain).slice(taken.length) };
  boxes.forEach((b, i) => { const q = lastOwn.at[i] ?? b; placeOwn(b.n, zoom, q.x - b.x, q.y - b.y, k); });   /* no room: it stays on its spot, never hidden */
  for (const n of held) placeOwn(n, zoom, 0, 0, k);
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
  return boxes.flatMap((p, i) => { const q = at[i], as = (c, w, above, below) => ({ x: c.x, y: c.y, w, above, below }); return !q ? [] : [as(q, p.w, p.above, p.below), ...(q.x !== p.x || q.y !== p.y ? [as(p, 12, 6, 6)] : [])]; });
}
