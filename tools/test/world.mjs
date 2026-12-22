/* A made-up world for the tests that need no private data: bands of every kind of ground, 60 by 60 miles, one creek and one road. */
import { encodeCells } from "../../scripts/survey.mjs";
const W = 60, H = 60, cells = new Uint8Array(W * H), sea = new Uint8Array(W * H), mass = new Uint8Array(W * H);
/* class in the high four bits (0 open, 1 forest, 2 water, 3 rock, 4 snow, 5 hills), openness 0 to 9 in the low four */
const BANDS = [[1, 1], [0, 8], [5, 7], [3, 0], [4, 0], [2, 0]];
for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const [c, o] = BANDS[Math.floor(i / 10)], k = j * W + i; cells[k] = c << 4 | o; sea[k] = Math.max(1, 50 - i); mass[k] = c === 3 || c === 4 ? 6 : 0; }
export const WORLD = {
  seed: 4242, paint: "", pins: [],
  lines: [{ id: "brook", kind: "creek", name: "", pts: [{ x: -28, y: 5 }, { x: -15, y: 2 }, { x: -2, y: 6 }] }, { id: "way", kind: "road", name: "", pts: [{ x: -28, y: -8 }, { x: 8, y: -8 }] }],
  slice: { x0: -30, y1: 30, w: W, h: H, data: encodeCells(cells), sea: encodeCells(sea), mass: encodeCells(mass) }
};
/* the middle of each band, in world miles */
export const SPOTS = { forest: [-25, 14], open: [-15, 14], hills: [-5, 14], rock: [5, 14], snow: [15, 14], water: [25, 14] };
