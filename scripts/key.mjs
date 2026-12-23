/* The map key: what the colours and lines on a sheet mean. Each square of ground is cut from the sheet's own drawing code
   (renderMap on a made-up scrap of land), so the key can't drift from the sheets. Nothing here comes from the world. */
import { CELL, T, encodePaint } from "./land.mjs";
import { renderMap, PPM } from "./render.mjs";

const W = 1, H = .5, N = 9;   /* a square's size in miles, and the scrap of survey round it */
/* cls and open: the survey's class and openness. mass: miles into a mountain range. t: painted ground, where the survey alone wouldn't settle it. seed: another scrap, where the first is not typical */
export const KEY_GROUND = [
  { id: "fields", label: "Farmland", t: T.fields, cls: 0, open: 9 },
  { id: "rough", label: "Open grass, scrub or tundra", t: T.rough, cls: 0, open: 9 },
  { id: "woods", label: "Woods", t: T.woods, cls: 1, open: 0, seed: 1 },
  { id: "old", label: "Old forest", t: T.old, cls: 1, open: 0 },
  { id: "damp", label: "Wet woods and swamp", t: T.damp, cls: 1, open: 0 },
  { id: "water", label: "Water, darker where deep", cls: 2, open: 0, shore: true },
  { id: "hills", label: "Hills", t: T.hills, cls: 5, open: 9 },
  { id: "bad", label: "Broken, barren ground", t: T.bad, cls: 0, open: 9 },
  { id: "crag", label: "Bare rock", t: T.crag, cls: 3, open: 9, mass: 4 },
  { id: "snow", label: "Snow all year", t: T.snow, cls: 3, open: 9, mass: 9 }
];
/* the lines drawn over a sheet, widest first: [screen pixels, colour, how solid]. main.mjs draws with these too */
export const INK = {
  road: [[4.6, 0x3a2c1c, 1], [2.4, 0xe8d6a4, 1]], track: [[3, 0x3a2c1c, 1], [1.4, 0xd8c493, 1]],
  waterEdge: 0x12344a, water: 0x5fb4d8,
  hex: [[2.4, 0xf1e6c9, .4], [1, 0x1f2a24, .65]]
};
export const KEY_LINES = [
  { id: "road", label: "Road", lines: INK.road },
  { id: "track", label: "Track", lines: INK.track },
  { id: "river", label: "River or creek", lines: [[5, INK.waterEdge, 1], [3.4, INK.water, 1]] },
  { id: "stream", label: "Small stream", lines: [[2.4, INK.waterEdge, 1], [1.3, INK.water, 1]] },
  { id: "contour", label: "Height line, with feet above the sea", text: "1500", lines: [[1.6, 0x4a3f2a, 1]] },
  { id: "hex", label: "Hex edge", lines: INK.hex }
];

/** The scrap of world a square is drawn from, as renderMap takes it. */
export function groundData(g) {
  const half = (N - 1) / 2, n = N * N, frame = { x0: 0, x1: W, y0: 0, y1: H }, rows = new Map();
  const data = new Uint8Array(n).fill(g.cls << 4 | g.open), sea = new Uint8Array(n).fill(60), mass = new Uint8Array(n).fill(g.mass ?? 0);
  if (g.t !== undefined) for (let j = Math.floor(-1 / CELL) - 1; j <= Math.ceil((H + 1) / CELL); j++) rows.set(j, [[Math.floor(-1 / CELL) - 1, Math.ceil((W + 2) / CELL) + 2, g.t]]);
  if (g.shore) for (let j = Math.floor(-1 / CELL) - 1; j <= Math.ceil((H + 1) / CELL); j++) rows.set(j, [[-10, 12, T.rough], [2, 20, T.water]]);
  return { seed: g.seed ?? 7, frame, slice: { x0: -half, y1: half, w: N, h: N, data, sea, mass }, paint: encodePaint(rows), lines: [], pins: [] };
}
/** One square of ground, as a canvas. */
export const drawGround = g => renderMap(groundData(g)).canvas;
/** One line, as a canvas on woods-green, twice as fine as it shows. */
export function drawLine(l) {
  const c = document.createElement("canvas"); c.width = W * PPM; c.height = H * PPM; const x = c.getContext("2d");
  x.fillStyle = l.id === "contour" ? "#b0ac62" : "#747c44"; x.fillRect(0, 0, c.width, c.height); x.lineCap = "round"; x.lineJoin = "round";
  for (const [w, colour, alpha] of l.lines) { x.lineWidth = w * 2; x.strokeStyle = "#" + colour.toString(16).padStart(6, "0"); x.globalAlpha = alpha; x.beginPath();
    if (l.id === "hex") { x.moveTo(20, 85); x.lineTo(75, 25); x.lineTo(130, 85); } else for (let i = -6; i <= c.width + 6; i += 3) x.lineTo(i, 38 + 11 * Math.sin(i / 27)); x.stroke(); }
  x.globalAlpha = 1;
  if (l.text) { x.font = "600 22px Signika, sans-serif"; const w = x.measureText(l.text).width; x.fillStyle = "#b0ac62"; x.fillRect(75 - w / 2 - 5, 26, w + 10, 24); x.fillStyle = "#33291a"; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText(l.text, 75, 38); }
  return c;
}
