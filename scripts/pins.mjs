/* Finding a page's pin: opening a journal page makes its pin on the viewed map stand out, only on the screen of the person who
   opened it, until the page is left. The glow is a picture of its own under the pins, so the pin itself, its saved settings and any
   module that styles pins are never touched. */
import { pinsOf, clearSpot } from "./rules.mjs";
const ID = "lythara-survey-sheet", SETTING = "findPins";
const BEAT = 900, BEATS = 3, REACH = 24, LEAST = 64;   /* one pulse in ms, how many, and how much of a pin must be clear of windows to count as seen; the smallest glow; in screen px */
const open = new Map();   /* journal window -> the page it shows, { entryId, pageId, opened }; the last one chosen is pointed out */
const last = () => [...open.values()].at(-1);
let marks = [];       /* what is drawn for it */
let skip = null;      /* a page about to open that needs no pointing out: opened from its own pin, or shown by someone else */
let started = 0, timer = null;

/* ---------- which pin ---------- */
/* Foundry's own rule for who sees a pin comes first: never point at one this person can't see, nor let it stand in for one they can */
const here = want => pinsOf((canvas.scene?.notes.contents ?? []).filter(doc => doc.object?.isVisible && doc.object.controlIcon?.icon), want);
/* where the pin's picture is: in a crowd it is drawn beside its true spot (crowd.mjs) */
const spotOf = doc => { const p = doc.object?.controlIcon?.position; return { x: doc.x + (p?.x ?? 0), y: doc.y + (p?.y ?? 0) }; };
const onScreen = doc => canvas.stage.worldTransform.apply(spotOf(doc));
/* nothing lies over this point of the map: no window, no sidebar */
const bare = (x, y) => document.elementFromPoint(x, y) === canvas.app.view;
const clear = r => (x, y) => bare(x, y) && [[r, 0], [-r, 0], [0, r], [0, -r]].every(([i, j]) => bare(x + i, y + j));

function pointOut(want, { move = false } = {}) {
  wipe();
  if (!canvas.ready || !game.settings.get(ID, SETTING)) return;
  const pins = here(want); if (!pins.length) return;
  started = performance.now(); for (const doc of pins) marks.push(draw(doc)); canvas.app.ticker.add(tick); tick();
  const docs = pins.filter(doc => doc.object.visible), seen = clear(REACH), at = docs.map(onScreen);   /* a pin something else hides gets no mark, so the map mustn't go to it either */
  if (!move || !docs.length || at.some(p => seen(p.x, p.y))) return;
  /* none of its pins can be seen: bring the one nearest the middle to a spot no window covers, at the zoom the map has */
  const view = { width: window.innerWidth, height: window.innerHeight }, s = canvas.stage.scale.x;
  const far = p => Math.hypot(p.x - view.width / 2, p.y - view.height / 2), doc = docs[at.indexOf(at.reduce((a, b) => far(b) < far(a) ? b : a))];
  const spot = clearSpot(view, clear(70)) ?? { x: view.width / 2, y: view.height / 2 };
  const to = spotOf(doc);
  canvas.animatePan({ x: to.x - (spot.x - view.width / 2) / s, y: to.y - (spot.y - view.height / 2) / s, duration: 500 });
}

/* ---------- how it looks ---------- */
/* A light behind the pin, in the pin's own shape with a soft round one under it. The pin keeps its size and the light lies under every pin and
   label, so nothing beside it is covered (Rhea, 2026-12-27: the big ring "hides things around it"). */
const PX = 128, PAD = 64;   /* the drawing the pin's shape is lit from: the picture's size in it, and the room round it for the light */
const paper = size => { const c = document.createElement("canvas"); c.width = c.height = size; return [c, c.getContext("2d")]; };
let round = null; const shapes = new WeakMap();   /* drawn once: the round light, and one for each pin picture */
const usable = t => t?.baseTexture && !t.baseTexture.destroyed;
function roundLight() {
  if (usable(round)) return round;
  const [c, g] = paper(256), f = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  for (const [at, colour] of [[0, "rgba(255,240,120,1)"], [.45, "rgba(255,226,50,.95)"], [.7, "rgba(255,190,0,.6)"], [1, "rgba(255,150,0,0)"]]) f.addColorStop(at, colour);
  g.fillStyle = f; g.fillRect(0, 0, 256, 256); return round = PIXI.Texture.from(c);
}
/* null for a picture that can't be read (some compressed ones): the round light is enough then */
function shapeLight(texture) {
  const src = texture?.baseTexture?.resource?.source; if (!src) return null;
  if (usable(shapes.get(src))) return shapes.get(src);
  try {
    const [c, g] = paper(PX + 2 * PAD), far = 4 * c.width, f = texture.frame, k = src.width / texture.baseTexture.width || 1;
    g.shadowOffsetX = far;   /* the picture itself is drawn off the paper: only its light lands on it */
    for (const [colour, blur, times] of [["#ffb000", 44, 2], ["#ffe135", 20, 3], ["#fffbd0", 7, 3]]) { g.shadowColor = colour; g.shadowBlur = blur; for (let n = 0; n < times; n++) g.drawImage(src, f.x * k, f.y * k, f.width * k, f.height * k, PAD - far, PAD, PX, PX); }
    g.getImageData(0, 0, 1, 1);   /* throws for a picture from a site that keeps it to itself, before the map would */
    const t = PIXI.Texture.from(c); shapes.set(src, t); return t;
  } catch { return null; }
}
function draw(doc) {
  const box = new PIXI.Container(), light = t => { const s = new PIXI.Sprite(t ?? PIXI.Texture.EMPTY); s.anchor.set(.5); return s; }, halo = light(roundLight()), shape = light(shapeLight(doc.object.controlIcon.icon.texture));
  box.eventMode = "none"; box.zIndex = -1; box.addChild(halo, shape); canvas.notes.addChildAt(box, 0);
  return { doc, box, halo, shape };
}
/* an error in here would stop the ticker, and with it everything Foundry draws */
function tick() { try { drawMarks(); } catch (e) { wipe(); console.error(`${ID} | pins`, e); } }
function drawMarks() {
  const s = canvas.stage.scale.x, t = performance.now() - started, still = game.settings.get("core", "photosensitiveMode") || t > BEAT * BEATS, swell = still ? 0 : Math.sin(Math.PI * (t % BEAT) / BEAT);
  for (const { doc, box, halo, shape } of marks) {
    if (box.destroyed) continue;
    box.visible = !!doc.object?.visible; if (!box.visible) continue;   /* deleted, dragged or out of this person's sight */
    const at = spotOf(doc); box.position.set(at.x, at.y); box.scale.set(1 / s);   /* everything inside is in screen px */
    const size = doc.iconSize * (doc.object.controlIcon.scale?.x ?? 1) * s;   /* as drawn: a sheet draws its pins at one screen size, whatever size they are saved with */
    halo.width = halo.height = Math.max(LEAST, size * 1.9) * (1 + .3 * swell);   /* never too small to find on a map zoomed far out */
    shape.width = shape.height = size * (PX + 2 * PAD) / PX;
    box.alpha = still ? 1 : .35 + .65 * swell;
  }
}
function wipe() {
  canvas.app?.ticker.remove(tick);
  for (const { box } of marks) if (!box.destroyed) box.destroy({ children: true });   /* the pictures belong to the pins and stay */
  marks = [];
}

/* ---------- when ---------- */
const chosen = (app, pageId, opened) => {
  const entry = app.document; if (!entry || entry.pack) return;
  if (skip && Date.now() - skip.at > 3000) skip = null;
  const quiet = skip?.entryId === entry.id, want = { entryId: entry.id, pageId, opened }; if (quiet) skip = null;
  open.delete(app); open.set(app, want); clearTimeout(timer);
  if (quiet) return wipe();
  timer = setTimeout(() => { if (last() === want) pointOut(want, { move: true }); }, 80);   /* the window has taken its place by then */
};
export function startPins() {
  game.settings.register(ID, SETTING, { name: "Point out a page's pin on the map", hint: "Opening a journal page makes its pin on the map you are looking at glow yellow until you leave the page, and slides the map over if the pin can't be seen. Only you see it.", scope: "client", config: true, type: Boolean, default: true, onChange: () => { if (open.size) pointOut(last()); } });
  Hooks.on("activateNote", note => { skip = { entryId: note.document.entryId, at: Date.now() }; });
  /* a page someone shows to the players opens by itself: their map must not move */
  Hooks.once("ready", () => { game.socket.on("showEntry", uuid => { const doc = foundry.utils.parseUuid(uuid); skip = { entryId: doc?.primaryId ?? doc?.id, at: Date.now() }; }); });
  Hooks.on("renderJournalEntrySheet", (app, element, context, options) => {
    if (!app.element.dataset.lssPins) {
      app.element.dataset.lssPins = "1";
      /* with all pages shown at once a press in the list only scrolls, and a press on the page already open draws nothing: both still ask "where is it?" */
      app.element.addEventListener("click", ev => { const id = ev.target.closest?.('[data-action="goToHeading"]')?.closest("[data-page-id]")?.dataset.pageId; if (id) chosen(app, id, open.get(app)?.pageId === id && open.get(app).opened); });
    }
    if (options.isFirstRender || options.force || options.pageChanged) chosen(app, app.pageId, !!(options.isFirstRender || options.force));
  });
  Hooks.on("closeJournalEntrySheet", app => { const was = last() === open.get(app); if (!open.delete(app) || !was) return; clearTimeout(timer); wipe(); if (open.size) pointOut(last()); });   /* back to the page still open under it */
  Hooks.on("canvasTearDown", () => { wipe(); });
  Hooks.on("canvasReady", () => { if (open.size) pointOut(last()); });   /* another map with the page still open: show the pin there, but leave the view alone */
}
