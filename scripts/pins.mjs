/* Finding a page's pin: opening a journal page makes its pin on the viewed map stand out, only on the screen of the person who
   opened it, until the page is left. Drawn as a picture of its own above the map, so the pin itself, its saved settings and any
   module that styles pins are never touched. Size, a two-tone ring and movement carry it as well as the colour. */
import { pinsOf, clearSpot } from "./rules.mjs";
const ID = "lythara-survey-sheet", SETTING = "findPins";
const YELLOW = 0xffd21f, DARK = 0x1a1208;
const BEAT = 900, BEATS = 3, REACH = 24;   /* one pulse in ms, how many, and how much of a pin must be clear of windows to count as seen, in screen px */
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
function draw(doc) {
  const box = new PIXI.Container(), wave = new PIXI.Graphics(), ring = new PIXI.Graphics(), icon = new PIXI.Sprite(doc.object.controlIcon.icon.texture);
  icon.anchor.set(.5); icon.tint = doc.texture.tint ?? 0xffffff; box.eventMode = "none"; box.addChild(wave, ring, icon); canvas.controls.addChild(box);
  return { doc, box, wave, ring, icon, size: 0 };
}
/* an error in here would stop the ticker, and with it everything Foundry draws */
function tick() { try { drawMarks(); } catch (e) { wipe(); console.error(`${ID} | pins`, e); } }
function drawMarks() {
  const s = canvas.stage.scale.x, t = performance.now() - started, still = game.settings.get("core", "photosensitiveMode") || t > BEAT * BEATS, beat = still ? 0 : (t % BEAT) / BEAT;
  for (const m of marks) {
    const { doc, box, wave, ring, icon } = m; if (box.destroyed) continue;   /* a sheet draws its pins at one screen size, whatever size they are saved with */
    box.visible = !!doc.object?.visible; if (!box.visible) continue;   /* deleted, dragged or out of this person's sight */
    const at = spotOf(doc); box.position.set(at.x, at.y); box.scale.set(1 / s);   /* everything inside is in screen px, so it is as easy to see on a map zoomed far out */
    const size = Math.round(Math.max(52, doc.iconSize * (doc.object.controlIcon?.scale?.x ?? 1) * s * 1.5)), r = size / 2 + 8;
    if (size !== m.size) {
      m.size = size; icon.width = icon.height = size;
      ring.clear().beginFill(YELLOW, .55).drawCircle(0, 0, r).endFill().lineStyle(12, DARK, 1).drawCircle(0, 0, r).lineStyle(7, YELLOW, 1).drawCircle(0, 0, r);
    }
    const grow = 1 + .18 * Math.sin(Math.PI * beat); ring.scale.set(grow); icon.width = icon.height = size * grow;
    wave.clear(); if (!still) wave.lineStyle(10, DARK, .6 * (1 - beat)).drawCircle(0, 0, r + 60 * beat).lineStyle(5, YELLOW, 1 - beat).drawCircle(0, 0, r + 60 * beat);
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
  game.settings.register(ID, SETTING, { name: "Point out a page's pin on the map", hint: "Opening a journal page makes its pin on the map you are looking at bigger and ringed in yellow until you leave the page, and slides the map over if the pin can't be seen. Only you see it.", scope: "client", config: true, type: Boolean, default: true, onChange: () => { if (open.size) pointOut(last()); } });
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
