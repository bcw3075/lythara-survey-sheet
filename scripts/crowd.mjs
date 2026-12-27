/* Pins on a sheet keep one screen size. Zoomed out, the less important of a crowd wait; zoomed in, they are drawn beside it, each with a thin
   line to its true spot (fanOut). Only the picture and the label move, inside the pin itself: its saved place never changes, a click works where
   the picture is, and whatever hides the pin from someone hides its line too. */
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
  const { zoom, show, dx, dy } = placed.get(n), want = show && (dx || dy);
  let g = n.children.find(c => c.lssLine);
  if (!want) { if (g?.lssLine !== "none") { g?.clear(); if (g) g.lssLine = "none"; } return; }
  if (!g) { g = n.addChildAt(new PIXI.Graphics(), 0); g.eventMode = "none"; }
  const key = `${zoom},${dx},${dy}`; if (g.lssLine === key) return;   /* a pan changes nothing */
  g.lssLine = key; g.scale.set(1 / zoom); g.clear();
  for (const [width, color] of [[4, DARK], [1.8, PALE]]) g.lineStyle(width, color, 1).moveTo(0, 0).lineTo(dx, dy);
  g.lineStyle(1.8, DARK, 1).beginFill(PALE).drawCircle(0, 0, 4.5).endFill();
}
/* Foundry puts the label back under the true spot whenever it refreshes a pin: move it again in the same frame, or it flickers */
export const keepPlace = n => { if (placed.has(n) && n.controlIcon && !n.destroyed) put(n); };

/** notes: the pins of this sheet that this person can see. kindOf(note): village, gate, ruin, camp or site. */
export function layoutCrowd(notes, kindOf, zoom) {
  const rank = n => RANK[kindOf(n)] ?? 5, pins = [...notes].sort((a, b) => rank(a) - rank(b) || (a.document.id < b.document.id ? -1 : 1));   /* by id, for the layer's own order changes */
  /* measured in screen px from the map's own corner, so panning changes nothing */
  const boxes = pins.map(n => ({ x: n.document.x * zoom, y: n.document.y * zoom, w: Math.max(PIN_PX, (n.document.text || n.document.label || "").length * 8), above: PIN_PX / 2, below: PIN_PX / 2 + LABEL_PX + 4, stays: rank(n) === 0 }));
  let at;
  if (zoom >= FAN_FROM) { const key = JSON.stringify(boxes); if (key !== last.key) last = { key, at: fanOut(boxes) }; at = last.at; }
  else { const kept = []; at = boxes.map((p, i) => { const crowded = kept.some(o => Math.abs(p.x - o.x) < (p.w + o.w) / 2 && Math.abs(p.y - o.y) < p.above + p.below); if (crowded && !pins[i].hover) return null; kept.push(p); return p; }); }
  pins.forEach((n, i) => { const p = boxes[i], q = at[i]; placed.set(n, { zoom, show: !!q || !!n.hover, dx: q ? q.x - p.x : 0, dy: q ? q.y - p.y : 0 }); put(n); line(n); });
}
