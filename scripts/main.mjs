import { PPM, renderMap } from "./render.mjs";
import { INK, KEY_GROUND, KEY_LINES, drawGround, drawLine } from "./key.mjs";
import { CELL, decodePaint, outsidePaint, lineCourse, T as TERRAIN, TUNDRA, groundReader, isStream, profileKey, strHash, streamProfiles } from "./land.mjs";
import { classifyImage, surveyToPng, surveyFromPng, surveySlice, makeSliceReader, SURVEY_FILE, SURVEY_VERSION } from "./survey.mjs";
import { FLOW_FILE, flowFromPng, flowKey, flowToPng, streamsIn, worldFlow, worldReader } from "./flow.mjs";
import { harvestScene, restoreScene, growExplored, syncExploration, exploredArea } from "./explore.mjs";
import { planEncounter, drawEncounter, parseNotes, streamFt, squareCosts, readPlan, readLand as landOfPlan, LAND_SCHEMA, TRUNK_THIN, TRUNK_THICK, trunkCover, FT_PER_MI, SQ_FT } from "./encounter.mjs";
import { num, cleanPins, movedPins, cleanLines, cleanPaint, cleanHexes, gatesOf, outside, costRects, sunTimes, darknessAt, entrySquare, partySpots, openSpot, asideSpot } from "./rules.mjs";
import { layoutCrowd, layoutOwn, keepPlace, WORLD_TIMES, partyOnSheet, partyOnWorld, drawParty, layoutParty, partyMoves } from "./crowd.mjs";
import { startPins } from "./pins.mjs";

const ID = "lythara-survey-sheet";
const IMAGE_DIR = "assets/map-tools";
const PIN_FOLDER = "Survey Sheet Pins";
const KIND_ICON = { village: "icons/svg/village.svg", camp: `modules/${ID}/icons/camp.svg`, ruin: `modules/${ID}/icons/ruin.svg`, gate: `modules/${ID}/icons/gate.svg`, site: `modules/${ID}/icons/site.svg` };
const RENDER_VERSION = 12, MAX_PX = 16000, OLD_PX = 8192, MARGIN = 3;
const PIN_STYLE = { hasBackground: false, alwaysShowTooltip: true, dropShadowEnabled: true, dropShadowColor: "#000000", dropShadowAlpha: 0.8, dropShadowDistance: 0, dropShadowBlur: 2, dropShadowAngle: 0, strokeColor: "#000000", strokeAlpha: 1, strokeThickness: 4 };

const FP = () => foundry.applications.apps.FilePicker.implementation;
const route = p => foundry.utils.getRoute(p);
/* one job at a time: a second click while a map is being drawn is refused, not started beside the first */
let busy = false;
const BUSY = "One thing at a time: a map is still being made, or its window is still open.";
async function exclusive(fn) {
  if (busy) throw new Error(BUSY);
  busy = true; try { return await fn(); } finally { busy = false; }
}
/* jobs that must follow one another, each seeing what the one before it saved */
/* a question on the screen: a second one isn't opened behind it, but it holds nothing else up */
let asking = false;
async function askOnce(fn) { if (asking || busy) throw new Error(BUSY); asking = true; try { return await fn(); } finally { asking = false; } }
const inTurn = () => { let tail = Promise.resolve(); return fn => { const run = tail.then(fn); tail = run.catch(() => {}); return run; }; };

/* ---------- world data: one seed, one pin list, one set of lines and one paint store for the whole world ---------- */
const WORLD_DEFAULT = { version: 1, seed: 1147, origin: null, pins: [], lines: [], paint: "" };
const world = () => foundry.utils.mergeObject(foundry.utils.deepClone(WORLD_DEFAULT), game.settings.get(ID, "world") ?? {});
const saveWorld = w => game.settings.set(ID, "world", w);
const survey = () => game.settings.get(ID, "survey") ?? null;

/* ---------- the world map and its grid ---------- */
function mapGeometry() {
  const meta = survey();
  if (!meta) throw new Error("Survey the World Map first.");
  const grid = new foundry.grid.HexagonalGrid(meta.grid), ppm = meta.pxPerMile, o = meta.originScene;
  return {
    meta, grid, ppm,
    toWorld: p => ({ x: (p.x - o.x) / ppm, y: (o.y - p.y) / ppm }),
    toMap: p => ({ x: o.x + p.x * ppm, y: o.y - p.y * ppm }),
    hex(off) { const c = grid.getCenterPoint(off), v = grid.getVertices(off); return { i: off.i, j: off.j, center: this.toWorld(c), vertices: v.map(this.toWorld) }; }
  };
}

/** Mark a point on a map scene as the world origin. All sheet coordinates are miles from here. */
export async function setWorldOrigin(scene, x, y) {
  if (!game.user.isGM) throw new Error("Only a GM can do this.");
  const w = world(); w.origin = { sceneId: scene.id, x: num(x, 1e6), y: num(y, 1e6) }; await saveWorld(w);
  return w.origin;
}

/** Read the painted World Map and save one byte per mile for the whole world. */
export async function surveyWorldMap(scene, onProgress) {
  if (!game.user.isGM) throw new Error("Only a GM can do this.");
  const w = world();
  if (!w.origin || w.origin.sceneId !== scene.id) throw new Error("Set the world origin on this scene first.");
  if (scene.grid.type < 2) throw new Error("The World Map needs a hex grid.");
  const src = scene.levels?.contents?.[0]?.background?.src;
  if (!src) throw new Error("This scene has no map image.");
  const img = new Image(); img.src = route(src); await img.decode();
  const d = scene.dimensions, pxPerMile = scene.grid.size / scene.grid.distance;
  const sv = classifyImage(img, pxPerMile, onProgress);
  const blob = await surveyToPng(sv), file = new File([blob], SURVEY_FILE, { type: "image/png" });
  try { await FP().createDirectory("data", IMAGE_DIR); } catch (e) { /* already there */ }
  const up = await FP().upload("data", IMAGE_DIR, file, {}, { notify: false });
  if (!up?.path) throw new Error("Foundry refused the survey upload.");
  const P = Math.round(pxPerMile);
  const meta = { version: SURVEY_VERSION, path: up.path, pxPerMile, w: sv.w, h: sv.h, sceneId: scene.id, date: Date.now(),
    grid: { type: scene.grid.type, size: scene.grid.size, distance: scene.grid.distance, units: scene.grid.units },
    sceneRect: { x: d.sceneX, y: d.sceneY, width: d.sceneWidth, height: d.sceneHeight },
    originScene: { x: w.origin.x, y: w.origin.y },
    origin: { x: (w.origin.x - d.sceneX) / P, y: (w.origin.y - d.sceneY) / P } };
  await game.settings.set(ID, "survey", meta);
  surveyCache = null;
  return meta;
}
let surveyCache = null;
async function loadSurvey() {
  const meta = survey();
  if (!meta) throw new Error("Survey the World Map first.");
  if ((meta.version ?? 1) < SURVEY_VERSION) { const w = "The survey is from an older version and has no heights. Survey the World Map again from the Survey Sheet window."; if (!loadSurvey.warned) { loadSurvey.warned = true; ui.notifications?.warn(w); } }
  if (!surveyCache || surveyCache.path !== meta.path || surveyCache.date !== meta.date) surveyCache = { path: meta.path, date: meta.date, data: await surveyFromPng(route(meta.path) + "?v=" + meta.date) };
  return { meta, data: surveyCache.data };
}

/* ---------- sheets ---------- */
const snap = v => Math.round(v / CELL) * CELL;
function frameOfHexes(hexes, margin) {
  const g = mapGeometry(); let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const h of hexes) for (const v of g.hex(h).vertices) { x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y); }
  const frame = { x0: snap(x0 - margin), x1: snap(x1 + margin), y0: snap(y0 - margin), y1: snap(y1 + margin) };
  if ((frame.x1 - frame.x0) * PPM > MAX_PX || (frame.y1 - frame.y0) * PPM > MAX_PX) throw new Error(`That is too big for one sheet. Keep it under about ${Math.floor(MAX_PX / PPM)} miles across.`);
  return frame;
}
const rectOf = scene => scene.dimensions.sceneRect;
const toScene = (scene, x, y) => { const f = scene.getFlag(ID, "state").frame, r = rectOf(scene); return { x: Math.round(r.x + (x - f.x0) * PPM), y: Math.round(r.y + (f.y1 - y) * PPM) }; };
const toMiles = (scene, sx, sy) => { const f = scene.getFlag(ID, "state").frame, r = rectOf(scene); return { x: +(f.x0 + (sx - r.x) / PPM).toFixed(3), y: +(f.y1 - (sy - r.y) / PPM).toFixed(3) }; };
const inFrame = (f, p, m = 0) => p.x >= f.x0 - m && p.x <= f.x1 + m && p.y >= f.y0 - m && p.y <= f.y1 + m;
const sheetScenes = () => game.scenes.filter(s => s.getFlag(ID, "state")?.frame);

/** Make a new sheet scene from hexes picked on the World Map. */
export async function createSheet({ hexes, name, margin = MARGIN, link = true } = {}) {
  if (!game.user.isGM) throw new Error("Only a GM can make a sheet.");
  hexes = cleanHexes(hexes);
  const frame = frameOfHexes(hexes, Math.max(0, Math.min(20, Number(margin) || 0)));
  const g = mapGeometry();
  name = String(name ?? "").trim().slice(0, 120);
  if (!name) throw new Error("Give the sheet its region name first (the name field above the button).");
  if (sheetScenes().some(s => s.name.toLowerCase() === name.toLowerCase())) throw new Error(`There is already a sheet called ${name}.`);
  const scene = await Scene.create({
    name, folder: (await sheetFolder()).id, navigation: game.settings.get(ID, "sheetNav"),
    width: Math.round((frame.x1 - frame.x0) * PPM), height: Math.round((frame.y1 - frame.y0) * PPM), padding: 0.05,
    grid: { type: 2, size: PPM, distance: 1, units: "mi", alpha: 0.12 }, tokenVision: true, fog: { mode: 2 },
    environment: { globalLight: { enabled: false } }, flags: { pf2e: { rulesBasedVision: false }, [ID]: { state: { version: 1, frame, hexes: hexes.map(h => ({ ...h, center: g.hex(h).center })), rev: null } } }
  });
  let r;
  try { r = await renderSheet(scene, { force: true }); }
  catch (e) { await scene.delete().catch(() => {}); throw e; }   /* an empty sheet left behind would hold the name and block another try */
  if (link && g.meta.sceneId) await linkOnMap(scene, frame, g);
  await linkSheets();
  /* the party arrives with the land it has already walked revealed */
  let explored = 0, party = false;
  try { await syncExploration({ restore: false }); explored = await restoreScene(scene); } catch (e) { console.warn(`${ID} | exploration not carried over`, e); }
  try { party = await placePartyOnNewSheet(scene); } catch (e) { console.warn(`${ID} | party token not placed`, e); }
  return { ok: true, scene: scene.id, name: scene.name, frame, explored, party, ...r };
}
const SHEET_FOLDER = "Overland Sheets";
async function sheetFolder() {
  return game.folders.find(f => f.type === "Scene" && f.name === SHEET_FOLDER) ?? Folder.create({ name: SHEET_FOLDER, type: "Scene" });
}
/** Put every sheet in the Overland Sheets folder and set whether sheets show in the navigation bar. */
export async function organizeSheets() {
  const folder = await sheetFolder(), nav = game.settings.get(ID, "sheetNav"), updates = [];
  for (const s of sheetScenes()) if (s.folder?.id !== folder.id || s.navigation !== nav) updates.push({ _id: s.id, folder: folder.id, navigation: nav });
  if (updates.length) await Scene.updateDocuments(updates);
  return { moved: updates.length, folder: folder.name };
}

/* ---------- gates between sheets ----------
   Where one sheet runs past the edge of another, a strip half a mile wide along that edge teleports tokens onto the other
   sheet at the same place in the world (a landing region, plain, on the far sheet). Walking off the east edge of one sheet
   puts the party on the next sheet east, where it was heading. Teleport arrivals land just outside the landing strip, so a
   gate back the other way does not fire on arrival (checked on 14.369). */
const rectShape = (scene, r) => { const p = toScene(scene, r.x0, r.y1), q = toScene(scene, r.x1, r.y0); return { type: "rectangle", x: p.x, y: p.y, width: q.x - p.x, height: q.y - p.y, rotation: 0, hole: false }; };
/** Rebuild the gates between every pair of sheets. Safe to run any time; it removes the old gates first. */
const linkTurn = inTurn();
export const linkSheets = () => linkTurn(async () => {
  if (!game.user.isGM) throw new Error("Only a GM can link sheets.");
  const sheets = sheetScenes(), frames = sheets.map(s => ({ id: s.id, frame: s.getFlag(ID, "state").frame }));
  for (const s of sheets) { const ids = s.regions.filter(r => r.getFlag(ID, "gate")).map(r => r.id); if (ids.length) await s.deleteEmbeddedDocuments("Region", ids); }
  let gates = 0;
  for (const A of sheets) for (const g of gatesOf(A.getFlag(ID, "state").frame, frames.filter(f => f.id !== A.id))) {
    const B = game.scenes.get(g.to);
    const [land] = await B.createEmbeddedDocuments("Region", [{ name: `Landing from ${A.name}`, color: "#c9a227", visibility: CONST.REGION_VISIBILITY.LAYER, shapes: [rectShape(B, g.land)], flags: { [ID]: { gate: { kind: "landing", from: A.id, side: g.side } } } }]);
    const [gate] = await A.createEmbeddedDocuments("Region", [{ name: `${g.side[0].toUpperCase() + g.side.slice(1)} to ${B.name}`, color: "#c9a227", visibility: CONST.REGION_VISIBILITY.LAYER, shapes: [rectShape(A, g.gate)], flags: { [ID]: { gate: { kind: "gate", to: B.id, side: g.side } } } }]);
    await gate.createEmbeddedDocuments("RegionBehavior", [{ name: `To ${B.name}`, type: "teleportToken", system: { destinations: [land.uuid], placement: "relative", snap: false, choice: false, revealed: true, transition: { type: "fade", duration: 800 } } }]);
    gates++;
  }
  return { sheets: sheets.length, gates };
});
/* the World Map pin that opens a sheet, and its journal */
const sheetEntries = id => game.journal.filter(j => j.getFlag(ID, "sheet") === id);
const sheetLinks = id => game.scenes.map(s => [s, s.notes.filter(n => n.getFlag(ID, "sheet") === id)]).filter(([, l]) => l.length);
const linkText = scene => `<p>@UUID[Scene.${scene.id}]{${scene.name}}</p>`;
/* a deleted sheet takes its gates and its World Map pin with it. Its journal goes too, unless the GM has written in it. */
Hooks.on("deleteScene", (scene, opts, userId) => {
  if (userId !== game.user.id || !game.user.isGM || !scene.getFlag(ID, "state")?.frame) return;
  (async () => {
    await linkSheets();
    for (const [s, notes] of sheetLinks(scene.id)) await s.deleteEmbeddedDocuments("Note", notes.map(n => n.id));
    for (const j of sheetEntries(scene.id)) { const pages = j.pages.contents; if (pages.length === 1 && /^<p>@UUID\[Scene\.\w+\]\{[^}]*\}<\/p>$/.test(pages[0].text?.content?.trim() ?? "")) await j.delete(); }
  })().catch(e => console.warn(`${ID} | sheet deleted`, e));
});
/* a renamed sheet: its pin, its journal and the gates that lead to it say the new name */
Hooks.on("updateScene", (scene, change, opts, userId) => {
  if (!("name" in change) || userId !== game.user.id || !game.user.isGM || !scene.getFlag(ID, "state")?.frame) return;
  (async () => {
    for (const [s, notes] of sheetLinks(scene.id)) await s.updateEmbeddedDocuments("Note", notes.map(n => ({ _id: n.id, text: scene.name })));
    for (const j of sheetEntries(scene.id)) { await j.update({ name: scene.name }); const p = j.pages.contents[0]; if (/^<p>@UUID\[Scene\.\w+\]\{[^}]*\}<\/p>$/.test(p?.text?.content?.trim() ?? "")) await p.update({ name: scene.name, "text.content": linkText(scene) }); }
    await linkSheets();
  })().catch(e => console.warn(`${ID} | sheet renamed`, e));
});

/* ---------- the party marker on the World Map ----------
   The PF2e party actor's token on the World Map is the party's marker. Its members' tokens on the sheets are the party itself.
   When a member moves on a sheet (or arrives through a gate), the marker is put at the centre of the members on that sheet.
   When the marker is dragged on the World Map onto ground some sheet covers, the members are moved there in formation,
   changing sheet if they have to. Only the active GM does the moving; echoes carry a sync flag and are ignored. */
const SYNC = "sync", isActiveGM = () => game.users.activeGM?.id === game.user.id;
const partyActor = () => (game.actors.party?.members?.length ? game.actors.party : null) ?? game.actors.find(a => a.type === "party" && a.members?.length) ?? game.actors.find(a => a.type === "party");
const memberIds = party => new Set((party?.members ?? []).map(m => m.id));
/* pos may carry the new x/y from an update's change, which on the client that started a drag can be ahead of the document */
const tokenCentre = (t, pos = t._source ?? t) => ({ x: (pos.x ?? t.x) + (t.width ?? 1) * (t.parent.grid.sizeX ?? t.parent.grid.size) / 2, y: (pos.y ?? t.y) + (t.height ?? 1) * (t.parent.grid.sizeY ?? t.parent.grid.size) / 2 });
const placeAt = (t, c, scene = t.parent) => ({ x: Math.round(c.x - (t.width ?? 1) * (scene.grid.sizeX ?? scene.grid.size) / 2), y: Math.round(c.y - (t.height ?? 1) * (scene.grid.sizeY ?? scene.grid.size) / 2) });
/* the party on a sheet: its party token if it has one, else its members' tokens */
const partyOn = (scene, party) => { const own = scene.tokens.filter(t => t.actorId === party.id); return own.length ? own : scene.tokens.filter(t => memberIds(party).has(t.actorId)); };
const centroid = (toks, moved) => { const c = toks.map(t => moved?.id === t.id ? tokenCentre(t, moved) : tokenCentre(t)); return { x: c.reduce((a, p) => a + p.x, 0) / c.length, y: c.reduce((a, p) => a + p.y, 0) / c.length }; };
/* one move at a time: dragging the whole party at once, or dragging again before the last move has settled, used to run several of these
   side by side and could leave two markers or two party tokens */
const partyTurn = inTurn();
/* A gate puts the token on the new sheet first and takes it off the old one a moment later. Until it has, that old token must be left alone
   (moved or counted, it would then vanish and leave its sheet without one): wait while a party token stands in a gate that leads here. */
async function gateDone(scene, party) {
  const inGate = s => s.regions.some(r => { const g = r.getFlag(ID, "gate"); return g?.kind === "gate" && g.to === scene.id && r.shapes.some(sh => s.tokens.some(t => { if (t.actorId !== party.id) return false; const c = tokenCentre(t); return c.x >= sh.x && c.x <= sh.x + sh.width && c.y >= sh.y && c.y <= sh.y + sh.height; })); });
  for (let n = 0; n < 20 && sheetScenes().some(s => s !== scene && inGate(s)); n++) await new Promise(r => setTimeout(r, 150));
}
async function markerFollow(scene, moved) {
  const party = partyActor(), meta = survey(); if (!party || !meta?.sceneId) return;
  const map = game.scenes.get(meta.sceneId); if (!map) return;
  let toks = partyOn(scene, party); if (!toks.length) return;
  /* a party token that moved is where the party is. A gate can bring it onto a sheet that already shows one, and older versions left doubles: the others go */
  if (toks.some(t => t.id === moved?.id && t.actorId === party.id)) {
    if (moved.arrived) await gateDone(scene, party);
    const extra = toks.filter(t => t.id !== moved.id).map(t => t.id); toks = toks.filter(t => t.id === moved.id);
    if (extra.length) await scene.deleteEmbeddedDocuments("Token", extra, { [ID]: { [SYNC]: true } });
  }
  const g = mapGeometry(), c = centroid(toks, moved), w = toMiles(scene, c.x, c.y), at = g.toMap(w);
  const [marker, ...doubles] = map.tokens.filter(t => t.actorId === party.id);
  if (doubles.length) await map.deleteEmbeddedDocuments("Token", doubles.map(t => t.id), { [ID]: { [SYNC]: true } });
  if (!marker) { const data = (await party.getTokenDocument({ x: 0, y: 0 })).toObject(); Object.assign(data, placeAt(data, at, map)); await map.createEmbeddedDocuments("Token", [data], { [ID]: { [SYNC]: true } }); }
  else { const pos = placeAt(marker, at); if (Math.abs(pos.x - marker.x) >= 1 || Math.abs(pos.y - marker.y) >= 1) await marker.update(pos, { animate: false, [ID]: { [SYNC]: true } }); }
  if (scene.tokens.some(t => t.actorId === party.id)) await syncPartyTokens(w, party, scene);   /* the party token moved: every other sheet covering the spot gets it too */
}
/** Put a fresh party token on a sheet at a scene point. */
async function placeParty(scene, party, at) {
  const data = (await party.getTokenDocument({ x: 0, y: 0 })).toObject(); Object.assign(data, placeAt(data, at, scene));
  await scene.createEmbeddedDocuments("Token", [data], { [ID]: { [SYNC]: true } });
}
/* a scene point clear of this sheet's gate strips: a party token put in one would be bounced to the next sheet, so it stands just beside it */
const clearOfGates = (scene, p) => outside(p, scene.regions.filter(r => r.getFlag(ID, "gate")?.kind === "gate").flatMap(r => r.shapes.filter(sh => sh.type === "rectangle").map(sh => ({ x: sh.x, y: sh.y, width: sh.width, height: sh.height }))), rectOf(scene), 30);
/** The party token is on every sheet whose ground holds the party's world point, and on no other. origin is a sheet already right. */
async function syncPartyTokens(w, party, origin) {
  for (const s of sheetScenes()) {
    if (s === origin) continue;
    const own = s.tokens.filter(t => t.actorId === party.id), covers = inFrame(s.getFlag(ID, "state").frame, w);
    if (!covers) { if (own.length) await s.deleteEmbeddedDocuments("Token", own.map(t => t.id), { [ID]: { [SYNC]: true } }); continue; }
    const at = clearOfGates(s, toScene(s, w.x, w.y));
    if (!at) continue;
    if (!own.length) { await placeParty(s, party, at); continue; }
    const pos = placeAt(own[0], at);
    if (Math.abs(pos.x - own[0].x) >= 1 || Math.abs(pos.y - own[0].y) >= 1) await own[0].update(pos, { animate: false, [ID]: { [SYNC]: true } });
    if (own.length > 1) await s.deleteEmbeddedDocuments("Token", own.slice(1).map(t => t.id), { [ID]: { [SYNC]: true } });
  }
}
/** When a sheet is made, the party token appears on it if the party's marker is inside the frame. */
async function placePartyOnNewSheet(scene) {
  const party = partyActor(), meta = survey(); if (!party || !meta?.sceneId) return false;
  const marker = game.scenes.get(meta.sceneId)?.tokens.find(t => t.actorId === party.id); if (!marker) return false;
  const w = mapGeometry().toWorld(tokenCentre(marker)); if (!inFrame(scene.getFlag(ID, "state").frame, w)) return false;
  if (scene.tokens.some(t => t.actorId === party.id)) return false;
  await placeParty(scene, party, clearOfGates(scene, toScene(scene, w.x, w.y)) ?? toScene(scene, w.x, w.y)); return true;
}
async function partyFollowMarker(marker, pos, prefer = null) {
  const party = partyActor(), meta = survey(); if (!party || !meta?.sceneId || marker.parent.id !== meta.sceneId || marker.actorId !== party.id) return;
  const doubles = marker.parent.tokens.filter(t => t.actorId === party.id && t.id !== marker.id).map(t => t.id);
  if (doubles.length) await marker.parent.deleteEmbeddedDocuments("Token", doubles, { [ID]: { [SYNC]: true } });
  const g = mapGeometry(), w = g.toWorld(tokenCentre(marker, pos)), ids = memberIds(party);
  const sheets = sheetScenes(), here = sheets.filter(s => inFrame(s.getFlag(ID, "state").frame, w));
  if (!here.length) return syncPartyTokens(w, party);   /* ground no sheet covers: the party token leaves the sheets, the members' own tokens stay where they are */
  /* the members go to one sheet: the covering sheet they are already on, else the active scene, else the nearest-centred */
  const near = s => { const f = s.getFlag(ID, "state").frame; return Math.hypot((f.x0 + f.x1) / 2 - w.x, (f.y0 + f.y1) / 2 - w.y); };
  const members = sheets.flatMap(s => s.tokens.filter(t => ids.has(t.actorId)).map(t => ({ t, s })));
  const target = here.find(s => s.id === prefer) ?? here.find(s => members.some(m => m.s === s)) ?? here.find(s => s.active) ?? here.slice().sort((a, b) => near(a) - near(b))[0];
  const dest = toScene(target, w.x, w.y), clear = p => clearOfGates(target, p) ?? p;   /* nobody is set down in a gate strip: it would send them on to the next sheet */
  /* members keep their offsets from the party token on their own sheet (or from their centre), measured before anything moves */
  /* a marker drag gathers the party: a member more than half a mile from the party token is pulled in to half a mile, same bearing */
  const gather = (tc, c, s) => { const dx = tc.x - c.x, dy = tc.y - c.y, d = Math.hypot(dx, dy), lim = .5 * (s.grid.size ?? PPM); return d > lim ? { x: c.x + dx / d * lim, y: c.y + dy / d * lim } : tc; };
  const groups = [...new Set(members.map(m => m.s))].map(s => { const toks = members.filter(m => m.s === s).map(m => m.t), anchor = s.tokens.find(t => t.actorId === party.id), c = anchor ? tokenCentre(anchor) : centroid(toks); return { s, toks, c, from: toks.map(t => gather(tokenCentre(t), c, s)) }; });
  /* party tokens: one on every covering sheet, none elsewhere */
  await syncPartyTokens(w, party);
  for (const { s, toks, c, from } of groups) {
    if (s === target) {
      const updates = toks.map((t, i) => { const tc = from[i]; return { _id: t.id, ...placeAt(t, clear({ x: dest.x + tc.x - c.x, y: dest.y + tc.y - c.y })) }; });
      await s.updateEmbeddedDocuments("Token", updates, { animate: false, [ID]: { [SYNC]: true } });
    } else {
      const k = (target.grid.size ?? PPM) / (s.grid.size ?? PPM);
      const creates = toks.map((t, i) => { const d = t.toObject(); delete d._id; const tc = from[i]; Object.assign(d, placeAt(d, clear({ x: dest.x + (tc.x - c.x) * k, y: dest.y + (tc.y - c.y) * k }), target)); return d; });
      await target.createEmbeddedDocuments("Token", creates, { [ID]: { [SYNC]: true } });
      await s.deleteEmbeddedDocuments("Token", toks.map(t => t.id), { [ID]: { [SYNC]: true } });
      const owners = game.users.filter(u => u.active && !u.isGM && toks.some(t => t.actor?.testUserPermission(u, "OWNER")));
      if (owners.length) await target.pullUsers?.(owners);
    }
  }
  /* with only the party token on the sheets there are no members to move, but their players still follow it off a sheet it has left */
  const left = members.length ? [] : game.users.filter(u => u.active && !u.isGM && sheets.some(s => s.id === u.viewedScene && !here.includes(s)) && party.members.some(a => a.testUserPermission(u, "OWNER")));
  if (left.length) await target.pullUsers?.(left);
}
/* which way the party last travelled (world miles, unit vector), so Fight Here can bring them in on the edge they came from.
   Foundry's moveToken hook carries where a move started and ended; the active GM keeps the heading. */
const partyTokWorld = (tok, pos = tok) => { const sc = tok.parent; if (sc?.getFlag(ID, "state")?.frame) { const c = tokenCentre(tok, pos); return toMiles(sc, c.x, c.y); } if (isWorldMap(sc)) return mapGeometry().toWorld(tokenCentre(tok, pos)); return null; };
const isPartyTok = tok => { const party = partyActor(); return !!party && (tok.actorId === party.id || memberIds(party).has(tok.actorId)); };
Hooks.on("moveToken", (tok, mv, opts) => {
  if (!isActiveGM() || opts?.[ID]?.[SYNC] || !mv?.origin || !mv?.destination || !isPartyTok(tok)) return;
  const a = partyTokWorld(tok, mv.origin), b = partyTokWorld(tok, mv.destination); if (!a || !b) return;
  const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy); if (d < .02) return;
  game.settings.set(ID, "heading", { x: +(dx / d).toFixed(3), y: +(dy / d).toFixed(3) }).catch(() => {});
});
Hooks.on("updateToken", (tok, change, opts) => {
  if (!isActiveGM() || opts?.[ID]?.[SYNC] || !("x" in change || "y" in change)) return;
  const pos = { id: tok.id, x: change.x ?? tok.x, y: change.y ?? tok.y };
  if (!isPartyTok(tok)) return;
  partyTurn(() => tok.parent.getFlag(ID, "state")?.frame ? markerFollow(tok.parent, pos) : partyFollowMarker(tok, pos)).catch(e => console.warn(`${ID} | party marker`, e));
});
Hooks.on("createToken", (tok, opts) => {   /* a member arriving on a sheet through a gate */
  if (!isActiveGM() || opts?.[ID]?.[SYNC] || !tok.parent.getFlag(ID, "state")?.frame || !isPartyTok(tok)) return;
  partyTurn(() => markerFollow(tok.parent, { id: tok.id, x: tok.x, y: tok.y, arrived: true })).catch(e => console.warn(`${ID} | party marker`, e));
});

/** A pin on the World Map that opens the sheet. */
async function linkOnMap(scene, frame, g) {
  const map = game.scenes.get(g.meta.sceneId); if (!map) return;
  const c = g.toMap({ x: (frame.x0 + frame.x1) / 2, y: (frame.y0 + frame.y1) / 2 });
  const at = asideSpot(c, map.notes.contents, 44);   /* not on top of a pin that is there already */
  const entry = await JournalEntry.create({ name: scene.name, folder: (await pinFolder()).id, ownership: { default: 0 }, flags: { [ID]: { managed: true, sheet: scene.id } },
    pages: [{ name: scene.name, type: "text", text: { content: linkText(scene), format: 1 } }] });
  await map.createEmbeddedDocuments("Note", [{ x: Math.round(at.x), y: Math.round(at.y), entryId: entry.id, text: scene.name, global: true, iconSize: 32, fontSize: 12, textColor: "#ffffff", texture: { src: `modules/${ID}/icons/site.svg` }, flags: { [ID]: { sheet: scene.id }, "more-pin-options": PIN_STYLE } }]);
}

/** The world's lines with every creek's and river's height along its whole course (streamProfiles), so each sheet and encounter map it
    crosses gives it the same bed. Worked out from the full survey, kept until the lines, the seed or the survey change. */
let profKey = null, profLines = null;
function withProfiles(w, meta, data) {
  const key = JSON.stringify([meta.date, meta.origin, w.seed, w.lines]); if (key === profKey) return profLines;
  const lines = w.lines ?? [], on = lines.filter(isStream), of = profileKey(lines, w.seed);
  const P = streamProfiles(on.map(l => { const course = lineCourse(l, w.seed), xs = course.map(p => p.x), ys = course.map(p => p.y);
    const r = makeSliceReader(surveySlice(data, meta, { x0: Math.min(...xs) - 3, x1: Math.max(...xs) + 3, y0: Math.min(...ys) - 3, y1: Math.max(...ys) + 3 }));
    return { course, ground: groundReader(r, w.seed | 0), inside: r.inside }; }));
  profLines = lines.map(l => isStream(l) ? { ...l, profile: { ...P[on.indexOf(l)], of } } : l);
  profKey = key; return profLines;
}

/* The small streams of the whole world (flow.mjs), kept as a picture beside the survey and worked out again when the survey, the seed, the
   lines or a village changes. That takes about a minute, once, with a notice that shows how far it is. Null where there can be none: a
   survey from before heights, or a player's page with no record yet. */
const flowCache = new Map(); let flowJob = null;   /* the last two, so a change taken back costs nothing */
const keepFlow = (key, flow) => { flowCache.delete(key); flowCache.set(key, flow); if (flowCache.size > 2) flowCache.delete(flowCache.keys().next().value); return flow; };
async function worldStreams(w, meta, data) {
  if ((meta.version ?? 1) < 2) return null;
  const key = strHash(flowKey(meta, w)); if (flowCache.has(key)) return flowCache.get(key);
  if (flowJob?.key === key) return flowJob.run;
  const before = flowJob?.run, run = (async () => {
    await before?.catch(() => {});   /* one at a time: a job for what the world was a moment ago ends first */
    if (flowCache.has(key)) return flowCache.get(key);
    const kept = game.settings.get(ID, "streams"); let flow = null;
    if (kept?.key === key) { try { flow = await flowFromPng(`${route(kept.path)}?v=${key}`, meta.origin, key); if (flow && (flow.w !== data.w || flow.h !== data.h)) flow = null; } catch (e) { console.warn(`${ID} | streams`, e); } }
    if (!flow) {
      if (!game.user.isGM) return null;
      const text = "Working out where the streams run across the whole world. This takes about a minute, once.", note = ui.notifications?.info(text, { progress: true });
      const ch = new MessageChannel();
      try {
        /* a page out of sight is only let run timers once a second, so rest on a message instead */
        let last = performance.now(), shown = 0;
        const rest = share => { if (performance.now() - last < 40) return; return new Promise(res => { ch.port1.onmessage = () => { last = performance.now(); const pct = Math.min(.99, Math.floor(share * 100) / 100); if (pct > shown) note?.update?.({ pct: shown = pct }); res(); }; ch.port2.postMessage(0); }); };
        flow = await worldFlow({ survey: data, origin: meta.origin, seed: w.seed | 0, lines: withProfiles(w, meta, data), pins: w.pins }, rest);
        keepFlow(key, flow);
        try { const blob = await flowToPng(flow, key); try { await FP().createDirectory("data", IMAGE_DIR); } catch (e) { /* already there */ }
        const up = blob && await FP().upload("data", IMAGE_DIR, new File([blob], FLOW_FILE, { type: "image/png" }), {}, { notify: false });
        if (up?.path) await game.settings.set(ID, "streams", { key, path: up.path }); else throw new Error("the upload was refused"); } catch (e) { console.warn(`${ID} | the streams could not be kept, so the next page works them out again`, e); ui.notifications?.warn(`The small streams are worked out, but couldn't be saved (${e.message}). They will be worked out again after the page reloads. Check this user can upload files.`); }
      } finally { ch.port1.close(); note?.update?.({ pct: 1 }); }
    }
    return keepFlow(key, flow);
  })();
  flowJob = { key, run }; try { return await run; } finally { if (flowJob?.run === run) flowJob = null; }
}
let readerCache = null, round = null;   /* round: several sheets drawn in one go; streams that failed for one aren't tried again for the rest */
/** The lines of a box of world miles as the land is built from them: the GM's own with their heights, and the small streams. A map is still
    made when the streams can't be: the list is then marked `without`, so a sheet knows to try again the next time it is drawn. */
async function linesIn(w, meta, data, box) {
  const own = withProfiles(w, meta, data), without = () => Object.assign([...own], { without: true }); let flow = null; if (round?.noStreams) return without();
  try { flow = await worldStreams(w, meta, data); } catch (e) { if (round) round.noStreams = true; console.error(`${ID} | streams`, e); ui.notifications?.warn(`The small streams couldn't be worked out, so this map is drawn without them: ${e.message}`); return without(); }
  if (!flow) return own;
  if (readerCache?.data !== data || readerCache.seed !== w.seed) readerCache = { data, seed: w.seed, ...worldReader(data, meta.origin, w.seed) };
  return [...own, ...streamsIn(flow, { x0: box.x0 - 3, x1: box.x1 + 3, y0: box.y0 - 3, y1: box.y1 + 3 }, { ground: readerCache.ground, seed: w.seed, lines: own, streamFt })];
}
/* a sheet keeps its small streams with it, as rows of numbers, so every page can draw them */
const STREAM_ROW = ["x", "y", "h", "cut", "run", "turn"];
const packStreams = (lines, f) => lines.filter(l => l.auto).flatMap(l => { const near = l.pts.map(p => inFrame(f, p, 2.5)), parts = []; let part = null;
  l.pts.forEach((p, i) => { if (!near[i] && !near[i - 1] && !near[i + 1]) { part = null; return; } if (!part) parts.push(part = { id: l.id + (parts.length ? `-p${parts.length}` : ""), joins: false, pts: [] }); part.pts.push(STREAM_ROW.map(k => p[k])); part.joins = !!l.joins && i === l.pts.length - 1; });
  return parts.filter(q => q.pts.length > 1); });
/* line heights by line, kept as pairs: Foundry merges objects into a flag, so a deleted line's would never leave it. Sheets drawn before 0.24.0 have an object */
const profilesOf = st => Array.isArray(st.profiles) ? Object.fromEntries(st.profiles) : st.profiles ?? {};
const unpackStreams = list => (list ?? []).map(l => ({ id: l.id, kind: "creek", auto: true, joins: l.joins, pts: l.pts.map(p => Object.fromEntries(STREAM_ROW.map((k, i) => [k, p[i]]))) }));

/** Draw a sheet's land from the world data. Skips the image when nothing that shapes land has changed. */
export async function renderSheet(scene, { force = false } = {}) {
  if (!game.user.isGM) throw new Error("Only a GM can update the map.");
  const st = scene.getFlag(ID, "state"); if (!st?.frame) throw new Error("That scene is not a sheet.");
  const w = world(), { meta, data } = await loadSurvey();
  const slice = surveySlice(data, meta, st.frame), villages = w.pins.filter(p => p.kind === "village" && inFrame(st.frame, p, 12));
  const key = JSON.stringify([RENDER_VERSION, meta.date, w.seed, st.frame, w.paint, w.lines, villages, strHash(flowKey(meta, w))]);
  let map, streams = st.streams ?? [], drawnFor = key;
  if (!force && st.renderKey === key) map = { fingerprint: st.fingerprint, skipped: true };
  else {
    const lines = await linesIn(w, meta, data, st.frame); streams = packStreams(lines, st.frame); if (lines.without) drawnFor = null;
    const R = renderMap({ seed: w.seed, frame: st.frame, slice, paint: w.paint, lines, pins: w.pins });
    const blob = await new Promise(res => fitOld(R.canvas).toBlob(res, "image/webp", 0.82));
    if (!blob) throw new Error("This browser couldn't make the map image.");
    try { await FP().createDirectory("data", IMAGE_DIR); } catch (e) { /* already there */ }
    const slot = st.slot === "a" ? "b" : "a", rev = foundry.utils.randomID(8);
    const up = await FP().upload("data", IMAGE_DIR, new File([blob], `${scene.id}-${slot}.webp`, { type: "image/webp" }), {}, { notify: false });
    if (!up?.path) throw new Error("Foundry refused the map upload. Check this user can upload files.");
    await scene.levels.contents[0].update({ background: { src: `${up.path}?v=${rev}` } });
    map = { fingerprint: R.fingerprint, bytes: blob.size, rev, slot };
  }
  /* the pins as they stand now, not as they stood when the drawing began: one may have been dragged since */
  const pins = await pinTurn(() => syncPins(scene, world().pins.filter(p => inFrame(st.frame, p))));
  await scene.setFlag(ID, "state", { ...st, renderKey: drawnFor, rev: map.rev ?? st.rev, slot: map.slot ?? st.slot, fingerprint: map.fingerprint, streams, profiles: withProfiles(w, meta, data).filter(l => l.profile).map(l => [l.id, l.profile]), slice: slice.data, sliceSea: slice.sea ?? null, sliceMass: slice.mass ?? null, sliceBox: { x0: slice.x0, y1: slice.y1, w: slice.w, h: slice.h } });
  if (canvas.scene?.id === scene.id) redrawLines();
  return { map, pins };
}
/** Draw several sheets, one after another. One that can't be drawn, or is deleted meanwhile, doesn't stop the rest. */
async function renderSheets(scenes) {
  const sheets = [], failed = []; round = {}; try {
  for (const s of scenes) { if (!game.scenes.has(s.id)) continue;
    try { sheets.push({ scene: s.id, name: s.name, ...(await renderSheet(s)) }); } catch (e) { if (!game.scenes.has(s.id)) continue; console.error(`${ID} | ${s.name}`, e); failed.push({ scene: s.id, name: s.name, error: e.message }); } }
  } finally { round = null; }
  return { sheets, failed };
}
/* "Updated 5 sheets." or "Updated 4 of 5 sheets. Not drawn: North (the reason)" */
const sheetsSaid = (word, { sheets, failed }) => { const all = sheets.length + failed.length; return failed.length ? `${word} ${sheets.length} of ${all} sheets. Not drawn: ${failed.map(f => `${f.name} (${f.error})`).join("; ")}` : `${word} ${all} sheet${all === 1 ? "" : "s"}.`; };

/* ---------- pins ---------- */
async function pinFolder() {
  return game.folders.find(f => f.type === "JournalEntry" && f.name === PIN_FOLDER) ?? Folder.create({ name: PIN_FOLDER, type: "JournalEntry" });
}
/* A pin's journal carries its name and whether players know it. It is written when it is made, and by applySheet for a pin whose name or
   "players know it" changed in the data, or that comes back in it; never here, so a pin the GM has revealed (or renamed) in Foundry isn't hidden again by a redraw. */
async function syncPins(scene, pins) {
  const notes = scene.notes.contents, seen = new Set(), creates = [], updates = [], folder = await pinFolder();
  const entryFor = async p => game.journal.find(j => j.getFlag(ID, "pinId") === p.id) ?? await JournalEntry.create({ name: p.name, folder: folder.id, ownership: { default: p.known ? 1 : 0 }, flags: { [ID]: { managed: true, pinId: p.id } }, pages: [{ name: p.name, type: "text", text: { content: "", format: 1 } }] });
  for (const p of pins) {
    seen.add(p.id);
    const note = notes.find(n => n.getFlag(ID, "pinId") === p.id), at = toScene(scene, p.x, p.y);
    if (note) {
      const lost = !note.entry;   /* its journal was deleted: make it again, or the pin would lose its "only the GM sees this" */
      updates.push({ _id: note.id, ...at, text: p.name, "texture.src": p.icon || KIND_ICON[p.kind], ...(lost ? { entryId: (await entryFor(p)).id } : {}) });
    } else {
      const entry = await entryFor(p);
      creates.push({ ...at, entryId: entry.id, text: p.name, global: true, iconSize: 180, fontSize: 48, textColor: "#ffffff", textAnchor: CONST.TEXT_ANCHOR_POINTS.BOTTOM, texture: { src: p.icon || KIND_ICON[p.kind] }, flags: { [ID]: { pinId: p.id }, "more-pin-options": PIN_STYLE } });
    }
  }
  const removed = notes.filter(n => n.getFlag(ID, "pinId") && !seen.has(n.getFlag(ID, "pinId"))).map(n => n.id);
  if (creates.length) await scene.createEmbeddedDocuments("Note", creates, { lssSync: true });
  if (updates.length) await scene.updateEmbeddedDocuments("Note", updates, { lssSync: true });
  if (removed.length) await scene.deleteEmbeddedDocuments("Note", removed, { lssSync: true });
  if (canvas.scene?.id === scene.id) for (const n of canvas.notes.placeables) await n.draw();
  return { created: creates.length, updated: updates.length, removed: removed.length };
}
/* A pin dragged on any sheet moves in the world, and so on every other sheet that shows it. Several dragged at once are taken one after
   another, each on top of what the last one saved. */
const pinTurn = inTurn();
Hooks.on("updateNote", (doc, change, opts, userId) => {
  if (opts.lssSync || !game.users.activeGM?.isSelf || !game.users.get(userId)?.isGM || !("x" in change || "y" in change)) return;
  const pinId = doc.getFlag(ID, "pinId"), scene = doc.parent; if (!pinId || !scene?.getFlag(ID, "state")?.frame) return;
  const to = { x: doc.x, y: doc.y }, at = toMiles(scene, to.x, to.y);
  pinTurn(async () => {
    const w = world(), pin = w.pins.find(p => p.id === pinId); if (!pin) return;
    if (Math.abs(at.x - pin.x) < .001 && Math.abs(at.y - pin.y) < .001) return;
    pin.x = at.x; pin.y = at.y; await saveWorld(w);
    if (scene.notes.has(doc.id) && (doc.x !== to.x || doc.y !== to.y)) await doc.update(to, { lssSync: true });   /* a redraw that was just placing pins had put it back */
    for (const other of sheetScenes()) if (other.id !== scene.id) await syncPins(other, w.pins.filter(p => inFrame(other.getFlag(ID, "state").frame, p)));
    if (pin.kind === "village") ui.notifications.info(`${pin.name} moved. The land around a village depends on where it stands: "Redraw all sheets" in the Survey Sheet window brings it up to date.`);
  }).catch(e => { console.error(e); ui.notifications.error(`The pin's new place couldn't be saved: ${e.message}`); });
});

/* ---------- the two jobs the Survey Sheet artifact uses ---------- */
/** Take sheet data (pins, lines, paint, seed) into the world and redraw the sheets it changes. */
/* keep: ids of pins that stay where they stand now, whatever the data says */
export async function applySheet(raw, sceneArg, { keep = [] } = {}) {
  if (!game.user.isGM) throw new Error("Only a GM can update the map.");
  if (!raw || typeof raw !== "object") throw new Error("That isn't Survey Sheet data.");
  const next = {};
  if (raw.seed !== undefined) { if (!/^-?\d{1,10}$/.test(String(raw.seed))) throw new Error("The seed must be a whole number."); next.seed = Number(raw.seed); }
  if (raw.pins !== undefined) next.pins = cleanPins(raw.pins);
  if (raw.lines !== undefined) next.lines = cleanLines(raw.lines);
  if (raw.paint !== undefined) next.paint = cleanPaint(raw.paint);
  if (!Object.keys(next).length) throw new Error("That isn't Survey Sheet data: it has no pins, lines, paint or seed.");
  return exclusive(async () => {
    await pinTurn(async () => { const w = world(), old = new Map(w.pins.map(p => [p.id, p]));
      for (const p of next.pins ?? []) if (keep.includes(p.id) && old.has(p.id)) { p.x = old.get(p.id).x; p.y = old.get(p.id).y; }
      /* the journals first, before the data is saved and before any drawing: if something fails on the way, the same data can be applied again */
      /* a pin that wasn't in the last data may have been in an earlier one, and its journal from then is still there, perhaps open to players: it is closed
         when this data says they don't know it. It is never opened for coming back, nor by a new name: the GM may have closed it by hand */
      for (const p of next.pins ?? []) { const o = old.get(p.id); if (o && o.known === p.known && o.name === p.name) continue;
        for (const j of game.journal.filter(j => j.getFlag(ID, "pinId") === p.id && j.getFlag(ID, "managed"))) await j.update({ name: p.name, ...((o ? o.known !== p.known : !p.known) ? { "ownership.default": p.known ? Math.max(1, j.ownership.default ?? 0) : 0 } : {}) }); }
      await saveWorld({ ...w, ...next }); });
    if (sceneArg) return { ok: true, sheets: [{ scene: sceneArg.id, name: sceneArg.name, ...(await renderSheet(sceneArg)) }], failed: [] };
    const r = await renderSheets(sheetScenes()); return { ok: !r.failed.length, ...r };
  });
}
/** The window's Apply to map: as applySheet, but it asks first when the data would move pins that already stand on the map (they may have
    been dragged since it was copied). Null when the GM calls it off. */
export async function applyPasted(raw) {
  const moved = Array.isArray(raw?.pins) ? movedPins(world().pins, cleanPins(raw.pins)) : [];
  if (!moved.length) return applySheet(raw);
  const n = moved.length, one = n === 1, list = moved.slice(0, 8).map(p => `<li>${esc(p.name)}, moved ${p.miles < .1 ? "less than a tenth of a mile" : `${p.miles.toFixed(1)} miles`}</li>`).join("") + (n > 8 ? `<li>and ${n - 8} more</li>` : "");
  const pick = await askOnce(() => foundry.applications.api.DialogV2.wait({ ...asks(), window: { title: "Move pins?" }, rejectClose: false,
    content: `<p>This data has ${one ? "a pin" : `${n} pins`} in a different place from the map now. If you dragged ${one ? "it" : "them"} after copying the data, keep ${one ? "it" : "them"} where ${one ? "it is" : "they are"}.</p><ul>${list}</ul><p>Everything else in the data is applied either way.</p>`,
    buttons: [{ action: "cancel", label: "Cancel", icon: "fa-solid fa-xmark" }, { action: "keep", label: one ? "Keep the pin where it is" : "Keep the pins where they are", icon: "fa-solid fa-thumbtack", default: true, class: MAIN }, { action: "move", label: one ? "Move the pin" : "Move the pins", icon: "fa-solid fa-arrows-up-down-left-right" }] }));
  if (pick !== "keep" && pick !== "move") return null;
  return applySheet(raw, undefined, { keep: pick === "keep" ? moved.map(p => p.id) : [] });
}
/** Everything the Survey Sheet artifact needs to show and edit a sheet. */
export function exportSheet(sceneArg) {
  if (!game.user.isGM) throw new Error("Only a GM can read the sheet data.");
  const scene = sceneArg ?? (canvas.scene?.getFlag(ID, "state")?.frame ? canvas.scene : sheetScenes()[0]);
  if (!scene) throw new Error("No sheet exists yet.");
  const st = scene.getFlag(ID, "state"), w = world(), profiles = profilesOf(st);
  const meta = survey(), hexR = meta ? +(new foundry.grid.HexagonalGrid(meta.grid).sizeY / 2 / meta.pxPerMile).toFixed(4) : undefined;
  return { ok: true, scene: scene.id, name: scene.name, frame: st.frame, hexes: st.hexes, hexR, slice: { ...st.sliceBox, data: st.slice, ...(st.sliceSea && st.sliceMass ? { sea: st.sliceSea, mass: st.sliceMass } : {}) }, seed: w.seed, paint: w.paint, lines: (w.lines ?? []).map(l => profiles[l.id] ? { ...l, profile: profiles[l.id] } : l), streams: unpackStreams(st.streams), pins: w.pins, rev: st.rev, fingerprint: st.fingerprint };
}

/* ---------- picking hexes on the World Map ---------- */
const picked = new Map(); let pickGfx = null, pickHandler = null;
function pickKey(o) { return o.i + "," + o.j; }
function drawPicked() {
  if (!canvas.ready) return;
  if (!pickGfx || pickGfx.destroyed) { pickGfx = new PIXI.Graphics(); canvas.interface.addChild(pickGfx); }
  pickGfx.clear();
  if (!isWorldMap(canvas.scene)) return;
  for (const o of picked.values()) {
    const v = canvas.grid.getVertices(o);
    pickGfx.lineStyle(3 / canvas.stage.scale.x, 0xffd166, 1); pickGfx.beginFill(0xffd166, .18); pickGfx.drawPolygon(v.flatMap(p => [p.x, p.y])); pickGfx.endFill();
  }
}
const isWorldMap = scene => !!scene && scene.id === survey()?.sceneId;
function setPicking(on) {
  if (pickHandler) { canvas.stage.off("pointerdown", pickHandler); pickHandler = null; }
  if (!on) return;
  pickHandler = ev => {
    if (ev.button !== 0 || !isWorldMap(canvas.scene) || ui.controls.tool?.name !== "pickHexes") return;
    const o = canvas.grid.getOffset(ev.getLocalPosition(canvas.stage)), k = pickKey(o);
    if (picked.has(k)) picked.delete(k); else picked.set(k, { i: o.i, j: o.j });
    drawPicked(); refreshPanel();
    ui.notifications.info(`${picked.size} hex${picked.size === 1 ? "" : "es"} picked. Use the Survey Sheet window to make the sheet.`);
  };
  canvas.stage.on("pointerdown", pickHandler);
}

/* ---------- placing an encounter map by clicking a spot on a sheet or the World Map ---------- */
let encHandler = null;
const TUNE_LABELS = [["trees", "Tree cover", "clearing", "dense"], ["brush", "Rough going", "easy", "hard"], ["rocks", "Rocks", "none", "boulder field"],
  ["water", "Water", "narrower", "wider"], ["relief", "Elevation", "flat", "hilly"], ["decay", "Growth", "blighted", "lush"]];
/** The world point (miles) under a click on a sheet or the World Map, or null on any other scene. */
function worldPointAt(scene, p) {
  if (scene?.getFlag(ID, "state")?.frame) return toMiles(scene, p.x, p.y);
  if (isWorldMap(scene)) { const w = mapGeometry().toWorld(p); return { x: +w.x.toFixed(3), y: +w.y.toFixed(3) }; }
  return null;
}
/* What you see is what you get. Sheet trees are drawn side-on, standing on their ground, so a crown shows up to ~.35 mi north
   of where the tree grows. A click on a crown (not forest underneath, forest just south) is moved to the trees' ground, onto
   the wood's edge, so the map shows the edge. Also names the ground at the spot for the dialog. */
const GROUND_NAMES = { 0: "fields", 1: "open rough ground", 2: "woods", 3: "old growth", 4: "damp low ground", 5: "water", 6: "hills", 7: "bad ground", 8: "bare crag", 9: "snowfield" };
/* Fuzzy match: what does the sheet show around the cursor, and where nearby does an encounter map have that same mix?
   Ground is grouped as woods / snow / crag / water / open. On a sheet a spot counts as woods if a tree's crown is drawn over it
   (crowns stand up to ~.3 mi north of their ground). Candidate centres within ~half a mile are scored on how closely the map's
   ground mix matches, plus a little for distance; if the mix can't fit in the chosen size, bigger maps are tried. */
const GROUP = t => t === TUNDRA ? "open" : t === TERRAIN.woods || t === TERRAIN.old ? "woods" : t === TERRAIN.snow ? "snow" : t === TERRAIN.crag || t === TERRAIN.bad ? "crag" : t === TERRAIN.water ? "water" : "open";
/* Older graphics cards show nothing at all past 8,192 px (Foundry's "Troubleshooting Scene Loading Issues" says about 8,000). A picture a little
   over is saved at that size, and Foundry stretches it over the scene, which keeps its own size. One far over keeps its detail instead. */
function fitOld(cv) {
  const k = OLD_PX / Math.max(cv.width, cv.height); if (k >= 1 || k < .85) return cv;
  const c = document.createElement("canvas"); c.width = Math.round(cv.width * k); c.height = Math.round(cv.height * k);
  const g = c.getContext("2d"); g.imageSmoothingQuality = "high"; g.drawImage(cv, 0, 0, c.width, c.height); return c;
}
/* the sheet picture's mix around a world point: tree green, snow white, crag grey, water blue, open tan (ink and shadow skipped) */
const sheetImgs = new Map();
async function sheetImage(scene) {
  if (!scene?.getFlag(ID, "state")?.frame) return null;
  const src = scene.levels.contents[0]?.background?.src; if (!src) return null;
  let img = sheetImgs.get(src); if (!img) { img = new Image(); img.src = route(src.split("?")[0]) + "?" + (src.split("?")[1] ?? ""); await img.decode(); sheetImgs.clear(); sheetImgs.set(src, img); }
  return img;
}
/* one pixel of the sheet picture: what ground it shows (null for ink and shadow) */
export const pixClass = (r, gg, b) => { const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b), L = (r + gg + b) / 3, sat = mx ? (mx - mn) / mx : 0;
  /* the dark trees: old growth, hemlock, pine and spruce are green under the ink's brightness, and the ink is brown */
  if (b > r + 12 && b >= gg - 4 && L > 55) return "water"; if (gg >= r + 6 && gg >= b && L > 34) return "woods";
  if (L < 70) return null; return b > r + 12 && b >= gg - 4 ? "water" : gg >= r - 2 && gg - b > 22 ? "woods" : sat < .14 ? (L > 175 ? "snow" : "crag") : "open"; };
/* the sheet picture around a world point, half-size R miles: pixels and where they sit */
export async function sheetPatch(scene, w, R) {
  const img = await sheetImage(scene); if (!img) return null;
  const f = scene.getFlag(ID, "state").frame, px = Math.round((w.x - f.x0) * PPM), py = Math.round((f.y1 - w.y) * PPM), n = Math.ceil(R * PPM), N = 2 * n + 1;
  const c = document.createElement("canvas"); c.width = c.height = N; const g = c.getContext("2d", { willReadFrequently: true }); const kx = img.naturalWidth / ((f.x1 - f.x0) * PPM), ky = img.naturalHeight / ((f.y1 - f.y0) * PPM);   /* the picture may be saved a little smaller than the scene (fitOld) */
  g.drawImage(img, (px - n) * kx, (py - n) * ky, N * kx, N * ky, 0, 0, N, N);
  return { d: g.getImageData(0, 0, N, N).data, N, x0: f.x0 + (px - n) / PPM, y1: f.y1 - (py - n) / PPM };
}
async function sheetMix(scene, w, R) {
  try {
    const P = await sheetPatch(scene, w, R); if (!P) return null; const m = {}; let tot = 0;
    for (let k = 0; k < P.d.length; k += 4) { const t = pixClass(P.d[k], P.d[k + 1], P.d[k + 2]); if (!t) continue; m[t] = (m[t] ?? 0) + 1; tot++; }
    if (!tot) return null; for (const k in m) m[k] /= tot; return m;
  } catch (e) { console.warn(`${ID} | sheet mix`, e); return null; }
}
/* What you see is what you get: where the sheet picture shows tree crowns around an encounter (crowns are drawn standing up to
   ~.3 mi north of their ground, over rough ground or snow). A 0/1 grid, one cell per picture pixel (~35 ft), kept on the scene. */
async function sheetCover(scene, cx, cy, cols, rows) {
  try {
    const R = Math.max(cols, rows) * SQ_FT / FT_PER_MI / 2 + .04, P = await sheetPatch(scene, { x: cx, y: cy }, R); if (!P) return null;
    let b = "", any = 0; for (let k = 0; k < P.d.length; k += 4) { const w = pixClass(P.d[k], P.d[k + 1], P.d[k + 2]) === "woods" ? 1 : 0; any += w; b += w; }
    return any ? { x0: +P.x0.toFixed(5), y1: +P.y1.toFixed(5), ppm: PPM, n: P.N, b } : null;
  } catch (e) { console.warn(`${ID} | sheet cover`, e); return null; }
}
/* the nearest creek or river course to a world point, within R miles: {p, d, kind} or null */
function nearestWater(scene, w, R) {
  const wd = world(); let best = null;
  for (const l of [...(wd.lines ?? []), ...unpackStreams(scene?.getFlag(ID, "state")?.streams)]) { if (!["creek", "river", "road", "track"].includes(l.kind)) continue; const c = lineCourse(l, wd.seed);
    for (let i = 1; i < c.length; i++) { const a = c[i - 1], b = c[i], dx = b.x - a.x, dy = b.y - a.y, t = Math.max(0, Math.min(1, ((w.x - a.x) * dx + (w.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
      const p = { x: a.x + t * dx, y: a.y + t * dy }, d = Math.hypot(w.x - p.x, w.y - p.y); if (d <= R && (!best || d < best.d)) best = { p, d, kind: l.kind }; } }
  return best;
}
async function groundAt(scene, w, cols = 40, rows = 40) {
  try {
    const plan = planEncounter(await encounterInput(w.x, w.y, 10, 10), { cx: w.x, cy: w.y, cols: 10, rows: 10 });
    /* on a sheet the map grows trees wherever the picture shows crowns, so candidates count those as woods too */
    const P = await sheetPatch(scene, w, .6).catch(() => null), picWoods = (x, y) => { if (!P) return false; const i = Math.floor((x - P.x0) * PPM), j = Math.floor((P.y1 - y) * PPM);
      if (i < 0 || j < 0 || i >= P.N || j >= P.N) return false; const k = (j * P.N + i) * 4; return pixClass(P.d[k], P.d[k + 1], P.d[k + 2]) === "woods"; };
    const tAt = (x, y) => plan.shownAt(x, y, true), grp = (x, y) => picWoods(x, y) ? "woods" : GROUP(tAt(x, y));
    const mixOf = (fn, cx, cy, half, n) => { const m = {}; for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) { const g = fn(cx + (a / (n - 1) - .5) * 2 * half, cy + (b / (n - 1) - .5) * 2 * half); m[g] = (m[g] ?? 0) + 1 / (n * n); } return m; };
    /* what you see: on a sheet, the picture itself around the cursor (~700 ft across); elsewhere, the land */
    const target = (scene.getFlag(ID, "state")?.frame && await sheetMix(scene, w, .065)) || mixOf(grp, w.x, w.y, .04, 7);
    const score = (m) => { let d = 0; for (const k of new Set([...Object.keys(m), ...Object.keys(target)])) d += Math.abs((m[k] ?? 0) - (target[k] ?? 0)); return d; };
    const search = (c, r) => { const half = c * SQ_FT / FT_PER_MI / 2; let best = null;
      for (let dx = -.45; dx <= .45; dx += .025) for (let dy = -.45; dy <= .45; dy += .025) { const dist = Math.hypot(dx, dy); if (dist > .45) continue;
        const m = mixOf(grp, w.x + dx, w.y + dy, half, 6), sc = score(m) + dist * .25;
        if (!best || sc < best.sc) best = { sc, at: { x: +(w.x + dx).toFixed(4), y: +(w.y + dy).toFixed(4) }, m, cols: c, rows: r, dist }; }
      return best; };
    let best = search(cols, rows);
    const mixed = Object.values(target).filter(v => v >= .2).length >= 2;
    if (mixed && best.sc - best.dist * .25 > .5) for (const n of [60, 80]) { if (n <= cols) continue; const b = search(n, n); if (b.sc < best.sc - .2) { best = b; } if (best.sc - best.dist * .25 <= .5) break; }
    const pct = m => Object.entries(m).filter(([, v]) => v >= .05).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${Math.round(v * 100)}%`).join(", ");
    /* creeks, rivers and roads are drawn over the sheet, not in its picture: a click within ~300 ft of one is taken to mean it, and the map is
       centred just off the water on the click's side, so the creek runs through the map with room on the bank you clicked */
    const water = nearestWater(scene, w, 300 / FT_PER_MI);
    if (water) { const off = Math.min(water.d, 20 / FT_PER_MI), k = water.d > 1e-6 ? off / water.d : 0, at = { x: +(water.p.x + (w.x - water.p.x) * k).toFixed(4), y: +(water.p.y + (w.y - water.p.y) * k).toFixed(4) };
      return { at, moved: Math.hypot(at.x - w.x, at.y - w.y), cols: best.cols, rows: best.rows, ground: pct(best.m), wanted: pct(target), water: water.kind }; }
    return { at: best.at, moved: best.dist, cols: best.cols, rows: best.rows, ground: pct(best.m), wanted: pct(target) };
  } catch (e) { console.warn(`${ID} | ground`, e); return { at: w, moved: 0, ground: "" }; }
}
const esc = t => String(t).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
/* the dialog's layout, added to the page once (Foundry strips <style> from dialog content, and a cached sheet.css can lag a release).
   The form scrolls and its button row stays pinned inside the window: with the whole window scrolling, the button sat on the bottom edge, below the fold (live test 2026-11-15). */
function encStyle() { if (document.getElementById("lss-enc-style")) return; const st = document.createElement("style"); st.id = "lss-enc-style";
  st.textContent = `.lss-enc .window-content{overflow:hidden!important}.lss-enc form.dialog-form{flex:1 1 auto;min-height:0;display:flex;flex-direction:column}.lss-enc .dialog-content{flex:1 1 auto;min-height:0;overflow-y:auto;padding-right:6px}.lss-enc .form-footer{flex:0 0 auto;padding-top:8px}.lss-enc .lss-tune{display:grid!important;grid-template-columns:1fr 1fr;gap:4px 14px}.lss-enc .lss-tune legend{grid-column:1/-1}.lss-enc .lss-slider{display:grid;grid-template-columns:6.5em 1fr;align-items:center;gap:6px}.lss-enc .lss-slider input[type=range]{width:100%;margin:0}.lss-enc .lss-slider .hint{margin:0}.lss-enc textarea{width:100%}`; document.head.appendChild(st); }
const NOTES_EXAMPLE = "e.g. a pond in the north-east, a stand of dead trees, a cave entrance on the west side facing east";
export async function askEncounter(scene, w, g = {}) {
  encStyle();
  const D = foundry.applications.api.DialogV2, def = `Encounter: ${scene.name} (${w.x.toFixed(2)}, ${w.y.toFixed(2)})`, place = g.place ?? "none";
  const near = g.nearby ?? [], opt = (v, l, sel) => `<option value="${v}"${sel ? " selected" : ""}>${esc(l)}</option>`;
  const shared = asks("lss-enc"), render = (ev, dialog) => { shared.render(ev, dialog); const notes = dialog.element.querySelector("[name=notes]"); if (notes) notes.placeholder = NOTES_EXAMPLE;
    /* with a map that is already there, only where the party goes still counts */
    const reuse = dialog.element.querySelector("[name=reuse]"), idle = () => { for (const f of dialog.element.querySelectorAll("[name=name], [name=cols], [name=rows], [name=notes], [name^=tune_]")) f.disabled = !!reuse?.value; };
    if (reuse) { reuse.addEventListener("change", idle); idle(); } };   /* Foundry takes the grey example out of a question's text box */
  return D.input({ ...shared, render, window: { title: g.fight ? "Fight here" : "Encounter map on a spot", resizable: true }, position: { width: 640, height: Math.min(window.innerHeight - 40, 920), top: 20 }, ok: { label: g.fight ? "Fight here" : "Make the map", class: MAIN },
    content: `${near.length ? `<div class="form-group"><label>Map</label><select name="reuse">${opt("", "Build a new map", false)}${near.map((n, i) => opt(n.id, `Use “${n.name}” (${n.ft} ft away)`, i === 0)).join("")}</select></div>
      <p class="hint">An encounter map already covers this spot. Using it keeps its tokens, notes and drawings; the greyed settings are for a new map.</p>` : ""}
      <p>An encounter map centred on ${g.fight ? "the party" : "the spot you clicked"}, ${Math.abs(w.x).toFixed(2)} mi ${w.x < 0 ? "west" : "east"} and ${Math.abs(w.y).toFixed(2)} mi ${w.y < 0 ? "south" : "north"} of the world origin.</p>${g.fight && g.wanted ? `<p>Where the party stands the sheet shows <b>${esc(g.wanted)}</b>.</p>` : ""}${!g.fight && g.ground ? `<p>Around your click the sheet shows <b>${esc(g.wanted)}</b>. Best match nearby: <b>${esc(g.ground)}</b>${g.water ? `. The ${g.water} you clicked runs through it` : ""}${g.moved > .005 ? `, ${Math.round(g.moved * FT_PER_MI)} ft from your click` : ""}${g.cols && g.cols !== 40 ? `, on a ${g.cols}×${g.rows} map so it all fits` : ""}.</p>` : ""}
      <div class="form-group"><label>Name</label><input type="text" name="name" value="${esc(def)}"></div>
      <div class="form-group"><label>Squares across</label><input type="number" name="cols" value="${g.cols ?? 40}" min="10" max="${ENC_MAX}" step="1"></div>
      <div class="form-group"><label>Squares down</label><input type="number" name="rows" value="${g.rows ?? 40}" min="10" max="${ENC_MAX}" step="1"></div>
      <div class="form-group"><label>The party</label><select name="place">${opt("none", "Don't place them", place === "none")}${opt("edge", "At the edge they came in by", place === "edge")}${opt("middle", "In the middle (ambush)", place === "middle")}</select></div>
      <div class="form-group stacked"><label>Add to the map</label><textarea name="notes" rows="2"></textarea>
        <p class="hint">Known: lake, pond, stream, river, dead trees, clearing, boulders, rock outcrop, cave entrance, standing stones, ruins, campsite, fallen giant tree. A campsite is lit by default: say “a campsite with a cold fire” (dead, burnt-out) or “a campsite, no fire” for the others. Places: north, south-east, middle, edge… Anything else is kept on the scene for Claude.</p></div>
      <fieldset class="lss-tune"><legend>Tune the spot (middle = the land as it is)</legend>${TUNE_LABELS.map(([k, label, lo, hi]) =>
        `<div class="lss-slider"><label>${label}</label><div><input type="range" name="tune_${k}" min="-100" max="100" step="10" value="0"><span class="hint">${lo}</span><span class="hint" style="float:right">${hi}</span></div></div>`).join("")}</fieldset>
      <p class="hint">Leave the party out to plan ahead. The map opens for you only; players don't see it until you activate it.</p>` }).catch(() => null);
}
function setEncPlacing(on) {
  if (encHandler) { canvas.stage.off("pointerdown", encHandler); encHandler = null; }
  if (!on) return;
  encHandler = async ev => {
    if (ev.button !== 0 || ui.controls.tool?.name !== "encounterHere" || busy || asking) return;
    const scene = canvas.scene; let w = worldPointAt(scene, ev.getLocalPosition(canvas.stage));
    if (!w) return ui.notifications.warn("Click on an overland sheet or the World Map.");
    try {
      const opts = await askOnce(async () => { const g = await groundAt(scene, w); w = g.at; return askEncounter(scene, w, { ...g, nearby: nearbyEncounters(w) }); });
      if (opts) await exclusive(() => runEncounter(scene, w, opts));
    } catch (e) { ui.notifications.error(e.message); }
  };
  canvas.stage.on("pointerdown", encHandler);
}
/* encounter maps already covering a spot (centre within 300 ft), nearest first */
function nearbyEncounters(w, ft = 300) {
  return game.scenes.filter(s => s.getFlag(ID, "encounter")?.rev).map(s => { const st = s.getFlag(ID, "encounter"); return { id: s.id, name: s.name, ft: Math.round(Math.hypot(st.cx - w.x, st.cy - w.y) * FT_PER_MI) }; })
    .filter(n => n.ft <= ft).sort((a, b) => a.ft - b.ft).slice(0, 4);
}
/* the dialog's answer: build a new map or open one that's there already */
async function runEncounter(scene, w, opts) {
  const place = opts.place && opts.place !== "none" ? opts.place : null;
  let note = null;
  try {
    if (opts.reuse) {
      const s = game.scenes.get(opts.reuse); if (!s) throw new Error("That encounter map is gone.");
      const n = place ? await placeMembers(s, place) : null; await s.view();
      ui.notifications.info(`Opened ${s.name}${n?.placed ? `, ${n.placed} party member${n.placed > 1 ? "s" : ""} placed` : ""}.`); warnShort(n);
    } else {
      note = ui.notifications.info("Drawing the encounter map… about 15 seconds.", { permanent: true });
      const tune = Object.fromEntries(TUNE_LABELS.map(([k]) => [k, (k === "decay" ? -1 : 1) * (Number(opts[`tune_${k}`]) || 0) / 100]));   /* Growth runs lush to the right: stored as decay, flipped */
      const r = await createEncounter({ x: w.x, y: w.y, from: scene.id, name: opts.name, cols: opts.cols, rows: opts.rows, party: false, placement: place, view: true, tune, notes: opts.notes });
      ui.notifications.info(`Made ${r.name}: ${r.cols}×${r.rows} squares${r.members ? `, ${r.members} party member${r.members > 1 ? "s" : ""} placed` : ""}${r.features.length ? `, with ${r.features.join(", ")}` : ""}. It's in the Encounter Maps folder.`);
      warnShort(r.party);
      if (r.inWater.length) ui.notifications.warn(`No dry ground on this map for: ${r.inWater.join(", ")}. ${r.inWater.length > 1 ? "They stand" : "It stands"} in the water.`, { permanent: true });
      if (r.unknown.length) ui.notifications.warn(`Not built yet (kept on the scene for Claude): ${r.unknown.join("; ")}`, { permanent: true });
    }
    ui.controls.activate({ control: CONTROL, tool: "select" });
  } catch (e) { ui.notifications.error(e.message); console.error(e); }
  finally { if (note) ui.notifications.remove?.(note); }
}
/* Fight Here: a map where the party is now, the party on the edge they came in by (changeable in the dialog) */
const warnShort = n => { if (n && n.placed < n.wanted) ui.notifications.warn(`Only ${n.placed} of ${n.wanted} party members fit on open ground. Drag the rest on from the Actors tab.`, { permanent: true }); };
async function fightHere() {
  const at = partyWorldPoint(); if (!at) return ui.notifications.warn("Couldn't find the party: put the party token on a sheet or the World Map.");
  const scene = game.scenes.get(at.from) ?? canvas.scene, w = { x: +at.x.toFixed(4), y: +at.y.toFixed(4) };
  const opts = await askOnce(async () => askEncounter(scene, w, { ...await groundAt(scene, w).catch(() => ({})), at: w, moved: 0, water: null, fight: true, place: "edge", nearby: nearbyEncounters(w) }));
  if (opts) await exclusive(() => runEncounter(scene, w, opts));
}

/* ---------- GM window ---------- */
let panel = null;
const refreshPanel = () => { if (panel?.rendered) panel.render(); };
let pinTimer = 0;
Hooks.on("controlNote", () => { clearTimeout(pinTimer); pinTimer = setTimeout(refreshPanel, 50); });   /* the origin button waits for a selected pin */
/* a window opens where this user left it, else at its own first place, and never with its corner on another window's (`openSpot`) */
const PANEL_POS = "panelPos", KEY_POS = "keyPos";
/* where every other open window has its corner, Foundry's older kind (PF2e's sheets) too */
const corners = app => [...foundry.applications.instances.values(), ...Object.values(ui.windows ?? {})].filter(a => a !== app && a.rendered && (a.hasFrame || a.popOut)).map(a => ({ left: a.position?.left, top: a.position?.top }));
/* puts a window that has just opened at a free spot near where it was meant to stand, and says where that is */
function settle(app, want = app.position) {
  const el = app.element, spot = openSpot(want, corners(app), { width: el?.offsetWidth, height: el?.offsetHeight }, { width: window.innerWidth, height: window.innerHeight });
  if (spot.left !== app.position.left || spot.top !== app.position.top) app.setPosition(spot);
  return { left: app.position.left, top: app.position.top };
}
/* what the module's questions share: the look (its main button is `MAIN`), and the free spot. Foundry says a question is drawn before it has put it in
   the middle of the screen, so its place is looked at a moment later */
const MAIN = "lss-main", asks = (...classes) => ({ classes: ["lss-ask", ...classes], render: (ev, dialog) => { if (!dialog.lssSettled) { dialog.lssSettled = true; setTimeout(() => { if (dialog.rendered && Number.isFinite(dialog.position.left) && Number.isFinite(dialog.position.top)) settle(dialog); }, 0); } } });
class PlacedWindow extends foundry.applications.api.ApplicationV2 {
  /* PLACE: the setting that keeps its place. FIRST: where it opens until it has been moved; what it leaves out is the middle of the screen */
  static PLACE = ""; static FIRST = {};
  #saveTimer = 0; #from = null; #moved = {};
  async open() {
    const own = this.constructor.DEFAULT_OPTIONS.position, kept = game.settings.get(ID, this.constructor.PLACE) ?? {}, first = this.constructor.FIRST, set = Number.isFinite;
    this.#from = null; this.#moved = {};
    await this.render({ force: true, position: { width: set(kept.width) ? kept.width : own.width, height: set(kept.height) ? kept.height : own.height } });
    const el = this.element, middle = { left: Math.round((window.innerWidth - el.offsetWidth) / 2), top: Math.round((window.innerHeight - el.offsetHeight) / 2) };
    settle(this, [kept, first].find(p => set(p.left) && set(p.top)) ?? middle);
    /* only a hand on the title bar or the corner moves a window for good: Foundry also moves one that grew past the edge of the screen */
    el.addEventListener("pointerdown", ev => {
      if (!ev.target.closest?.(".window-header, .window-resize-handle")) return;
      this.#from = { ...this.position }; const win = el.ownerDocument.defaultView ?? window, up = () => { for (const t of ["pointerup", "pointercancel"]) win.removeEventListener(t, up, true); setTimeout(() => { this.#from = null; }, 100); };
      for (const t of ["pointerup", "pointercancel"]) win.addEventListener(t, up, true);
    }, true);
    return this;
  }
  _onPosition(position) {
    super._onPosition(position); const from = this.#from; if (!from || this.minimized || this.element?.ownerDocument !== document) return;
    if (position.left !== from.left || position.top !== from.top) Object.assign(this.#moved, { left: position.left, top: position.top });
    for (const k of ["width", "height"]) if (position[k] !== from[k]) this.#moved[k] = position[k];
    clearTimeout(this.#saveTimer); this.#saveTimer = setTimeout(() => this.#keepPlace(), 400);
  }
  /* kept a moment after the last move, and at once when it closes */
  #keepPlace() {
    clearTimeout(this.#saveTimer); const moved = this.#moved; this.#moved = {};
    if (Object.keys(moved).length) game.settings.set(ID, this.constructor.PLACE, { ...game.settings.get(ID, this.constructor.PLACE), ...moved });
  }
  async _preClose(options) { this.#keepPlace(); return super._preClose(options); }
}
function openPanel() {
  panel ??= new SheetPanel();
  if (panel.rendered) return panel.render({ force: true });
  panel.tabGroups.main = "sheet"; if (!busy) panel.statusText = "";
  return panel.open();
}
class SheetPanel extends PlacedWindow {
  static DEFAULT_OPTIONS = { id: "lss-panel", classes: ["lss-panel"], window: { title: "Survey Sheet", icon: "fa-solid fa-sliders", resizable: true, contentClasses: ["standard-form"] }, position: { width: 480, height: "auto" } };
  static PLACE = PANEL_POS;
  tabGroups = { main: "sheet" };
  /* a height the GM dragged the window to outlasts a change of tab */
  changeTab(tab, group, options = {}) { if (typeof this.position.height === "number") options.updatePosition ??= false; return super.changeTab(tab, group, options); }
  async _renderHTML() {
    const el = document.createElement("div"), seen = exploredArea(), miles = Math.round(seen), sv = survey(), here = canvas.scene, isMap = isWorldMap(here), isSheet = !!here?.getFlag(ID, "state")?.frame, w = world();
    const hexMap = here?.grid?.type >= 2 && !isSheet, pin = canvas.notes?.controlled?.length > 0, n = picked.size;
    /* a greyed button says why: the reason stands under it, and a button with nothing wrong has none */
    const btn = (id, label, why = "", tip = "", cls = "") => `<button type="button" data-do="${id}" class="${cls}"${why ? " disabled" : ""}${tip && !why ? ` data-tooltip="${esc(tip)}"` : ""}>${label}</button>`;
    const hint = (...t) => [...new Set(t.filter(Boolean))].map(x => `<p class="hint">${x}</p>`).join("");
    const noMap = hexMap ? "" : "Open the World Map to set the origin or survey it.", noPin = noMap || (pin ? "" : "Select a pin on the map to set the origin there."), noOrigin = noMap || (w.origin ? "" : "Set the origin before surveying.");
    const noMake = !isMap ? (sv ? "Open the World Map to pick hexes for a sheet." : "Survey the World Map before making a sheet.") : n ? "" : "Use “Pick hexes for a sheet” on the left bar, then click hexes on the map.";
    const noSheet = isSheet ? "" : "Open a sheet to redraw it.", tab = (id, label) => `<a data-action="tab" data-group="main" data-tab="${id}" class="${this.tabGroups.main === id ? "active" : ""}">${label}</a>`;
    const page = (id, html) => `<section class="tab ${this.tabGroups.main === id ? "active" : ""}" data-group="main" data-tab="${id}">${html}</section>`;
    /* a tab's one main action stands at the right end of the window's foot, with the reason beside it when it is greyed */
    const foot = (id, button, why = "") => `<footer class="tab lss-foot ${this.tabGroups.main === id ? "active" : ""}" data-group="main" data-tab="${id}">${hint(why)}${button}</footer>`;
    el.className = "lss-page"; el.innerHTML = `
      <nav class="sheet-tabs tabs">${tab("sheet", "This sheet")}${tab("world", "World map")}${tab("encounter", "Encounter maps")}</nav>
      <div class="lss-body">
      ${page("sheet", `
        <p>The party has seen ${seen && !miles ? "less than a square mile" : `about ${miles.toLocaleString()} square mile${miles === 1 ? "" : "s"}`}.</p>
        <div class="lss-row">${btn("refresh", "Redraw this sheet", noSheet)}</div>${hint(noSheet)}
        <details class="lss-data"><summary>Bring in data from the Survey Sheet page</summary>
          <textarea id="lss-paste" aria-label="Survey Sheet data" placeholder="Paste the copied data here"></textarea>
          <div class="lss-row">${btn("apply", "Apply to map")}${btn("copy", "Copy current sheet", noSheet && "x", "Copies this sheet, to paste into the Survey Sheet page")}</div>${hint(isSheet ? "" : "Open a sheet to copy it.")}
        </details>
        <h4>Maintenance</h4>
        <div class="lss-row">${btn("refreshAll", "Redraw all sheets", "", "Draws again every sheet whose land, pins or lines have changed")}</div>
        <div class="lss-row">${btn("link", "Link sheets at their edges", "", "Rebuilds the strips that carry tokens from one sheet to the next")}${btn("organize", "Tidy sheets into the folder", "", `Moves every sheet into the ${SHEET_FOLDER} folder`)}</div>`)}
      ${page("world", `
        <p>${sv ? `Surveyed ${new Date(sv.date).toLocaleDateString(undefined, { dateStyle: "long" })}: ${sv.w} by ${sv.h} miles.` : "The World Map hasn't been surveyed yet."}${w.origin ? "" : " No world origin is set."}</p>
        <div class="form-group"><label for="lss-name">Region name</label><div class="form-fields"><input type="text" id="lss-name" placeholder="e.g. North Hills" ${isMap ? "" : "disabled"}></div></div>
        <h4>Survey</h4>
        <div class="lss-row">${btn("origin", "Set origin at the selected pin", noPin, "Every sheet, pin and line is measured from the origin")}${btn("survey", "Survey this map", noOrigin, "Reads the painted map mile by mile, so sheets can be made from it")}</div>${hint(noPin, noOrigin)}`)}
      ${page("encounter", `
        <p>Makes a map of the ground where the party stands, with the party on it.</p>
        <p class="hint">To plan one ahead, use “Encounter map on a spot” on the left bar, then click a spot on a sheet or the World Map.</p>`)}
      </div>
      <p class="lss-status" id="lss-status" role="status"></p>
      ${foot("sheet", btn("explore", "Carry exploration everywhere", "", "Shows what the players have revealed on every sheet and on the World Map", MAIN))}
      ${foot("world", btn("make", `Make a sheet from ${n} picked hex${n === 1 ? "" : "es"}`, noMake, "", MAIN), noMake)}
      ${foot("encounter", btn("encParty", "Encounter map where the party is", "", "", MAIN))}`;
    return el;
  }
  /* the window is drawn again as hexes are picked, scenes change and jobs finish; what was typed, pasted or reported stays */
  _replaceHTML(result, content) {
    for (const id of ["#lss-name", "#lss-paste"]) { const was = content.querySelector(id); if (was) result.querySelector(id).value = was.value; }
    if (content.querySelector(".lss-data")?.open) result.querySelector(".lss-data").open = true;
    const down = content.querySelector(".lss-body")?.scrollTop ?? 0; content.replaceChildren(result); result.querySelector(".lss-body").scrollTop = down;
    result.querySelector(".lss-data").addEventListener("toggle", () => { if (!this.minimized && this.position.height === "auto") this.setPosition(); });   /* the window grows and shrinks with it */
    result.querySelector("#lss-status").textContent = this.statusText ?? "";
    const status = t => { this.statusText = t; const el = this.element?.querySelector("#lss-status"); if (el) el.textContent = t; };
    const run = async (fn, done) => { if (busy) return status(BUSY); status("Working…"); try { status(await fn()); if (done) this.render(); } catch (e) { status(e instanceof SyntaxError ? "That isn't Survey Sheet data. Copy it from the sheet again." : e.message); } };
    const on = (sel, fn) => result.querySelector(sel).addEventListener("click", fn);
    on('[data-do="origin"]', () => run(async () => {
      const n = canvas.notes.controlled[0]?.document; if (!n) throw new Error("Select a pin on this map first.");
      const have = sheetScenes().length;   /* every sheet, pin, line and explored mile is counted from the origin */
      if (world().origin && have && !await askOnce(() => foundry.applications.api.DialogV2.confirm({ ...asks(), window: { title: "Move the world origin?" }, yes: { label: "Move the origin" }, no: { label: "Keep the old origin", class: MAIN }, content: `<p>${have} sheet${have === 1 ? " is" : "s are"} already measured from the old origin. After the next survey, every sheet, pin, creek and road, and everything the party has explored, will sit on different ground.</p>` }).catch(() => false))) return "The origin stays where it was.";
      const o = await exclusive(() => setWorldOrigin(n.parent, n.x, n.y)); return `Origin set at ${n.text} (${o.x}, ${o.y}).`;   /* the pin's own map: another may be open by now */
    }, true));
    on('[data-do="survey"]', () => run(() => exclusive(async () => { const m = await surveyWorldMap(canvas.scene, f => status(`Surveying… ${Math.round(f * 100)}%`)); return `Surveyed ${m.w} by ${m.h} miles.`; }), true));
    on('[data-do="make"]', () => run(() => exclusive(async () => {
      const r = await createSheet({ hexes: [...picked.values()], name: this.element.querySelector("#lss-name").value });
      picked.clear(); drawPicked(); const name = this.element?.querySelector("#lss-name"); if (name) name.value = "";
      if (ui.controls.tool?.name === "pickHexes") ui.controls.activate({ control: CONTROL, tool: "select" });   /* leave the pick tool so pins can be dragged again */
      return `Made ${r.name}.`;
    }), true));
    on('[data-do="encParty"]', () => run(() => exclusive(async () => { status("Drawing the encounter map… about 15 seconds."); const r = await createEncounter({ view: true }); return `Made ${r.name} with ${r.members}${r.party && r.party.placed < r.party.wanted ? ` of ${r.party.wanted}` : ""} party member${r.members === 1 ? "" : "s"}. It opened for you only; activate it to bring the players.`; })));
    on('[data-do="link"]', () => run(() => exclusive(async () => { const r = await linkSheets(); return `${r.gates} gate${r.gates === 1 ? "" : "s"} between ${r.sheets} sheet${r.sheets === 1 ? "" : "s"}.`; })));
    on('[data-do="organize"]', () => run(() => exclusive(async () => { const r = await organizeSheets(); return !r.moved ? "Every sheet is already in the folder." : `${r.moved} sheet${r.moved === 1 ? "" : "s"} moved into ${r.folder}.`; }), true));
    on('[data-do="refresh"]', () => run(() => exclusive(async () => { const r = await renderSheet(canvas.scene, { force: true }); return `Redrawn (${Math.round((r.map.bytes || 0) / 1024)} KB).`; })));
    on('[data-do="refreshAll"]', () => run(() => exclusive(async () => { return sheetsSaid("Checked", await renderSheets(sheetScenes())); })));
    on('[data-do="explore"]', () => run(() => exclusive(async () => { const r = await syncExploration(); return `Read ${r.harvested} changed area${r.harvested === 1 ? "" : "s"}; revealed on ${r.restored.filter(x => x[1]).length} scene${r.restored.filter(x => x[1]).length === 1 ? "" : "s"}.`; }), true));
    on('[data-do="apply"]', () => run(async () => { const r = await applyPasted(JSON.parse(this.element.querySelector("#lss-paste").value)); return !r ? "Nothing was changed." : sheetsSaid("Updated", r); }));
    on('[data-do="copy"]', () => run(async () => { const t = JSON.stringify(exportSheet(canvas.scene)); const area = this.element.querySelector("#lss-paste"); area.value = t; area.select(); try { await navigator.clipboard.writeText(t); return "Copied. If pasting doesn't work, copy the text in the box."; } catch { area.closest("details").open = true; area.focus(); area.select(); return "The browser didn't allow copying. The text is selected in the box: press Ctrl+C."; } }));
  }
}

/* ---------- a sheet's lines and pins, drawn for the zoom ---------- */
let hexLines = null, lineCache = null, linesDrawn = null;
/* the lines are drawn again when the zoom changes or something they show does, not on every step of a pan */
const redrawLines = () => { linesDrawn = null; queueLayout(); };
/* a stream's course, from its source down, cut into runs of one screen width: thin where it starts, widening with the miles it has run */
function streamRuns(kind, course, small) {
  /* the small streams stay finer than the GM's own water: by the land that drains to them, which is what their miles run stand for */
  const fine = mi => { const land = (mi / 1.4) ** (1 / .6); return .7 + 2.1 * Math.min(1, (land / 600) ** .5) + .5 * Math.max(0, Math.min(4, Math.log2(land / 600))); };
  const runs = []; let run = 0, last = null;
  course.forEach((p, i) => {
    if (p.run != null) run = p.run; else if (i) run += Math.hypot(p.x - course[i - 1].x, p.y - course[i - 1].y);
    const px = Math.round(4 * (small ? fine(run) : (kind === "river" ? 2.4 : 1) + 2.6 * Math.min(1, (run / 40) ** .6))) / 4;
    last?.pts.push(p); if (last?.px !== px) runs.push(last = { px, pts: [p] });
  });
  return runs.filter(r => r.pts.length > 1);
}
function drawHexLines(zoom, state) {
  /* Drawn below the fog of war, so unexplored land still hides the road and creek. */
  const parent = canvas.environment ?? canvas.interface;
  const now = [zoom, canvas.scene.id, parent, canvas.dimensions.sceneRect.width, canvas.dimensions.sceneRect.height];
  if (hexLines && !hexLines.destroyed && hexLines.parent === parent && hexLines.mask && !hexLines.mask.destroyed && linesDrawn?.every((v, i) => v === now[i])) return;
  linesDrawn = now;
  if (!hexLines || hexLines.destroyed || hexLines.parent !== parent) { hexLines = new PIXI.Graphics(); parent.addChild(hexLines); }
  /* lines run on across the world, so stop them at the map's edge */
  const r = canvas.dimensions.sceneRect; if (hexLines.mask && !hexLines.mask.destroyed) hexLines.mask.destroy();
  hexLines.mask = parent.addChild(new PIXI.Graphics().beginFill(0xffffff).drawRect(r.x, r.y, r.width, r.height).endFill());
  const w = world(), profiles = profilesOf(state), climbs = id => { const h = (profiles[id]?.h ?? []).filter(v => v != null); return h.length > 1 && h[0] < h[h.length - 1]; };   /* drawn from its mouth */
  const lk = JSON.stringify([w.seed, w.lines, w.lines.map(l => climbs(l.id)), canvas.scene.id, state.renderKey, state.rev, w.paint]);
  const painted = lineCache?.key !== lk ? decodePaint(w.paint) : null;
  if (painted) lineCache = { key: lk, courses: [...unpackStreams(state.streams).flatMap(l => outsidePaint(l.pts, painted).map(pts => ({ ...l, pts }))), ...w.lines].map(l => { const course = lineCourse(l, w.seed); return { kind: l.kind, small: !!l.auto, course, runs: isStream(l) ? streamRuns(l.kind, climbs(l.id) ? [...course].reverse() : course, l.auto) : null }; }) };
  const trace = pts => pts.forEach((pt, i) => { const p = toScene(canvas.scene, pt.x, pt.y); i ? hexLines.lineTo(p.x, p.y) : hexLines.moveTo(p.x, p.y); });
  hexLines.clear();
  const shown = lineCache.courses.filter(l => l.course.some(p => inFrame(state.frame, p, 2)));
  /* travellers steer by these, so they stand out from the woods: a dark edge under a pale line. A stream starts thin and widens as it runs.
     All the water's dark edges come first, so streams run into each other, and then the roads, which cross it */
  for (const dark of [true, false]) for (const l of shown) if (l.runs) for (const r of l.runs) { const wide = dark ? l.small ? 1.1 : 1.6 : 0, color = dark ? INK.waterEdge : INK.water; hexLines.lineStyle({ width: (r.px + wide) / zoom, color, alpha: 1, cap: PIXI.LINE_CAP.ROUND, join: PIXI.LINE_JOIN.ROUND }); trace(r.pts); }
  for (const l of shown) if (!l.runs) for (const [px, color] of l.kind === "track" ? INK.track : INK.road) { hexLines.lineStyle(px / zoom, color, 1); trace(l.course); }
  /* A pale line under a dark one keeps the hex edges readable on both dark forest and pale pasture. */
  const g = survey() ? mapGeometry() : null;
  if (g) for (const [width, color, alpha] of INK.hex   /* the grid ranks last */) {
    hexLines.lineStyle(width / zoom, color, alpha);
    for (const h of state.hexes ?? []) { const v = g.hex(h).vertices; trace([...v, v[0]]); }
  }
}
const spread = () => game.settings.get(ID, "spreadPins");
/* the pins this person sees here, the oldest first */
const seenPins = () => canvas.scene.notes.contents.map(d => d.object).filter(n => n && !n.destroyed && n.isVisible && n.visible && n.controlIcon);
/* the copies under the mouse while pins are dragged or placed */
const heldPins = () => (canvas.notes.preview?.children ?? []).filter(n => !n.destroyed && n.controlIcon && n.document);
/* the party's token on the sheet or World Map in view (the members' own tokens and every other map are left as they are), and its copy while it is dragged */
const isParty = t => t?.actor?.type === "party" && (!!t.document?.parent?.getFlag(ID, "state")?.frame || isWorldMap(t.document?.parent));
const partyHere = () => [...(canvas.tokens?.placeables ?? []), ...(canvas.tokens?.preview?.children ?? [])].filter(t => isParty(t) && !t.destroyed && t.mesh);
const savedSizes = which => canvas.scene.notes.contents.filter(which).map(d => d.iconSize);
/* on the World Map it follows the pins there: with the setting off both are as Foundry draws them */
const partyScale = t => !isWorldMap(canvas.scene) ? partyOnSheet(t) : spread() ? partyOnWorld(t, savedSizes(() => true)) : null;
/* once the pins have their places: the party's icon, beside them where it would lie on one. While it moves it is looked at again each frame, to find its place once it stands */
function layParty(pins) {
  const zoom = canvas.stage.scale.x;
  for (const t of partyHere()) { const k = partyScale(t); if (t.isPreview || partyMoves(t) || k === null) drawParty(t, zoom, k); else layoutParty(t, zoom, k, pins); if (partyMoves(t)) queueLayout(); }
}
function layoutPins() {
  if (!canvas?.ready) return;
  const state = canvas.scene?.getFlag(ID, "state");
  if (!state?.frame) { if (hexLines && !hexLines.destroyed) { hexLines.clear(); linesDrawn = null; } const pins = seenPins(), onWorld = isWorldMap(canvas.scene); layoutOwn(pins, canvas.stage.scale.x, { on: spread(), held: heldPins(), sizes: savedSizes(() => true), times: onWorld ? WORLD_TIMES : 1 }); return onWorld ? layParty(pins) : undefined; }
  drawHexLines(canvas.stage.scale.x, state);
  const kinds = Object.fromEntries(world().pins.map(p => [p.id, p.kind]));
  const mine = n => n.document.getFlag(ID, "pinId"), pins = seenPins();
  layoutOwn(pins.filter(n => !mine(n)), canvas.stage.scale.x, { on: spread(), held: heldPins().filter(n => !mine(n)), sizes: savedSizes(d => !d.getFlag(ID, "pinId")), taken: layoutCrowd(pins.filter(mine), n => kinds[mine(n)], canvas.stage.scale.x) });
  layParty(pins);
}
let layoutQueued = false;
function queueLayout() {
  if (layoutQueued) return;
  layoutQueued = true;
  requestAnimationFrame(() => { layoutQueued = false; layoutPins(); drawPicked(); });
}
Hooks.on("refreshNote", keepPlace);
/* Foundry gives a token its saved size and place back when it refreshes it: ours again in the same frame, or it flickers */
Hooks.on("refreshToken", t => { if (isParty(t)) { drawParty(t, canvas.stage.scale.x, partyScale(t)); queueLayout(); } });
Hooks.on("canvasReady", () => { linesDrawn = null; refreshPanel(); });
/* a sheet drawn again, or a line or paint changed, by any GM: every page that shows the sheet draws its lines again */
Hooks.on("updateScene", (scene, change) => { if (canvas.scene?.id === scene.id && change.flags?.[ID]) redrawLines(); });
Hooks.on("updateSetting", s => { if (s.key === `${ID}.world` || s.key === `${ID}.survey`) redrawLines(); });
for (const hook of ["canvasReady", "canvasPan", "drawNote", "refreshNote", "createNote", "updateNote", "deleteNote"]) Hooks.on(hook, queueLayout);

/* ---------- encounter maps ----------
   A battle map at 5-ft squares for any point in the world, drawn from the same land as the sheets. The ground (with
   undergrowth) is the level's background; tree crowns are one overhead tile that fades when a token walks beneath;
   thick trunks are short walls; undergrowth and water are PF2e difficult terrain. The map remembers where in the world
   it sits, so it can grow at an edge and the party can go back to the same spot on the sheet afterwards. */
const ENC_FOLDER = "Encounter Maps", ENC_PX = 100, ENC_MAX = 120, CANOPY_ELEV = 20, READ_SCHEMA = 1;
/* Raised when the generator lays the same spot out differently. A map keeps the number it was drawn by: one with a lower number still shows
   the old picture, walls and terrain, so readEncounterMap marks it `stale` and Extend says that the whole map is drawn afresh. */
const GENERATOR = 7;
const encFolder = async () => game.folders.find(f => f.type === "Scene" && f.name === ENC_FOLDER) ?? Folder.create({ name: ENC_FOLDER, type: "Scene" });
async function uploadCanvas(cv, name) {
  const blob = await new Promise(res => cv.toBlob(res, "image/webp", 0.86));
  if (!blob) throw new Error("This browser couldn't make the map image.");
  try { await FP().createDirectory("data", IMAGE_DIR); } catch (e) { /* already there */ }
  const up = await FP().upload("data", IMAGE_DIR, new File([blob], name, { type: "image/webp" }), {}, { notify: false });
  if (!up?.path) throw new Error("Foundry refused the map upload. Check this user can upload files.");
  return { path: up.path, bytes: blob.size };
}
/** The world data an encounter map is planned from: the survey around the point, the seed, paint and lines. */
async function encounterInput(cx, cy, cols, rows) {
  const w = world(), { meta, data } = await loadSurvey(), m = Math.max(cols, rows) * SQ_FT / FT_PER_MI / 2 + 1.5;
  return { seed: w.seed, slice: surveySlice(data, meta, { x0: cx - m, x1: cx + m, y0: cy - m, y1: cy + m }), paint: w.paint, lines: await linesIn(w, meta, data, { x0: cx - m, x1: cx + m, y0: cy - m, y1: cy + m }), pins: w.pins };
}
/* ---------- the calendar: where in the year and the day we are ----------
   Simple Calendar (Reborn) when it is running, so the world's own months and seasons count; the coldest day is the middle of
   its Winter season. Without it, PF2e's World Clock: the Gregorian year with the coldest day on 20 January. */
function calendarNow() {
  const SC = globalThis.SimpleCalendar?.api, wt = game.time.worldTime;
  try {
    const d = SC?.timestampToDate?.(wt), months = SC?.getAllMonths?.(), seasons = SC?.getAllSeasons?.();
    if (d && months?.length) {
      const len = months.map(m => m.numberOfDays), total = len.reduce((a, b) => a + b, 0), doy = (m, day) => len.slice(0, m).reduce((a, b) => a + b, 0) + day;
      const iw = seasons?.findIndex(x => /winter/i.test(x.name)) ?? -1;
      let cold = 20;
      if (iw >= 0) { const w = seasons[iw], nx = seasons[(iw + 1) % seasons.length], a = doy(w.startingMonth, w.startingDay); let b = doy(nx.startingMonth, nx.startingDay); if (b <= a) b += total; cold = (a + (b - a) / 2) % total; }
      const now = doy(d.month, d.day) + (d.hour + d.minute / 60) / 24;
      return { yearFrac: (((now - cold) / total) % 1 + 1) % 1, hour: d.hour + d.minute / 60, label: d.display?.date ?? "", source: "Simple Calendar" };
    }
  } catch (e) { console.warn(`${ID} | calendar`, e); }
  /* PF2e's World Clock counts from the moment the world was made (an ISO date, read as UTC) */
  const made = Date.parse(game.pf2e?.settings?.worldClock?.worldCreatedOn ?? "") || 0;
  const t = new Date(made + wt * 1000), start = Date.UTC(t.getUTCFullYear(), 0, 1), doy = (t - start) / 864e5;
  return { yearFrac: (((doy - 20) / 365) % 1 + 1) % 1, hour: t.getUTCHours() + t.getUTCMinutes() / 60, label: t.toISOString().slice(0, 10), source: "world clock" };
}
/* Darkness follows the clock until the GM sets it by hand (a storm, a cave): then the scene is marked `held` and left alone, until they set
   it back near what the clock says. */
const clockDarkness = (scene, now = calendarNow()) => darknessAt(now.hour, sunTimes(now.yearFrac, scene.getFlag(ID, "encounter").cy));
const darkTurn = inTurn();
/* every map in one update, and one run at a time reading the clock as it starts: scene by scene, a world with many maps lagged seconds behind,
   and two quick clock changes could leave the older one's darkness standing */
const syncEncounterDarkness = scenes => darkTurn(async () => {
  const now = calendarNow(), ups = [];
  for (const s of scenes ?? game.scenes.filter(s => s.getFlag(ID, "encounter"))) { if (s.getFlag(ID, "held")) continue;
    const dk = clockDarkness(s, now); if (Math.abs((s.environment?.darknessLevel ?? 0) - dk) >= .02) ups.push({ _id: s.id, "environment.darknessLevel": dk }); }
  if (ups.length) await Scene.updateDocuments(ups, { [ID]: { [SYNC]: true } });
});
Hooks.on("updateScene", (scene, change, opts) => {
  const set = change.environment?.darknessLevel; if (!Number.isFinite(set) || !isActiveGM() || opts?.[ID]?.[SYNC] || !scene.getFlag(ID, "encounter")) return;
  const held = Math.abs(set - clockDarkness(scene)) > .05; if (held !== !!scene.getFlag(ID, "held")) scene.setFlag(ID, "held", held).catch(e => console.warn(`${ID} | darkness`, e));
});
Hooks.on("updateWorldTime", () => { if (isActiveGM()) syncEncounterDarkness().catch(e => console.warn(`${ID} | darkness`, e)); });

/** Build (or rebuild) the encounter scene's images, walls and terrain from its saved world position.
    Order matters on a scene someone is viewing: changing the map image or the scene's size makes every client on it redraw its
    canvas, and a region created while a client's region layer is torn down gets drawn twice, once by the create and once by the
    redraw. The first copy belongs to nothing and core never removes it (see "Foundry v14 behaviour" in docs/DEVELOPING.md). So
    every document change comes first, and the one update that causes the redraw comes last.
    grow (from extendEncounter): { state: new position and size, dims: the scene rectangle after the resize, shift: moves what the GM placed, settle: moves the tokens shift couldn't }.
    reason ("build", "redraw" or "extend") goes out with the encounterDrawn hook. */
async function drawEncounterScene(scene, { grow = null, patch = null, reason = "redraw" } = {}) {
  const st = { ...scene.getFlag(ID, "encounter"), ...grow?.state, ...patch }, { cx, cy, cols, rows, tune } = st;
  const cal = calendarNow(), plan = planEncounter(await encounterInput(cx, cy, cols, rows), { cx, cy, cols, rows, tune, yearFrac: cal.yearFrac, features: st.features ?? [], cover: st.cover ?? null });
  /* where features that had to step off water ended up, so the next draw and every reader puts them on the same spot */
  st.features = (st.features ?? []).map((f, i) => { const at = plan.placed[i]?.at; return at ? { ...f, at: { ...at, x: +at.x.toFixed(6), y: +at.y.toFixed(6) } } : f; });
  const ground = drawEncounter(plan, ENC_PX, "ground"), canopy = drawEncounter(plan, ENC_PX, "canopy");
  const rev = foundry.utils.randomID(6), slot = st.slot === "a" ? "b" : "a";
  const g = await uploadCanvas(ground, `${scene.id}-enc-${slot}.webp`), c = await uploadCanvas(canopy, `${scene.id}-enc-${slot}-canopy.webp`);
  const d = grow?.dims ?? scene.dimensions, ox = d.sceneX, oy = d.sceneY, ppf = ENC_PX / SQ_FT;
  /* clear what this module drew before */
  for (const type of ["Tile", "Wall", "Region", "AmbientLight"]) { const ids = scene.getEmbeddedCollection(type).filter(x => x.getFlag(ID, "enc")).map(x => x.id); if (ids.length) await scene.deleteEmbeddedDocuments(type, ids); }
  await grow?.shift();
  /* one canopy tile over the whole map (in v14 a tile's x/y is its centre). Radial occlusion cuts a see-through hole around
     each token beneath it; a fade would turn the whole canopy see-through as soon as any token stood under any tree. */
  await scene.createEmbeddedDocuments("Tile", [{ name: "Encounter canopy", x: ox + d.sceneWidth / 2, y: oy + d.sceneHeight / 2, width: d.sceneWidth, height: d.sceneHeight, elevation: CANOPY_ELEV, texture: { src: `${c.path}?v=${rev}` },
    occlusion: { modes: [CONST.OCCLUSION_MODES.RADIAL], alpha: 0.2 }, flags: { [ID]: { enc: "canopy" } } }]);
  /* trunks, graded by thickness. Thin (under TRUNK_THIN ft radius): nothing. Medium: blocks movement, and sight "limited":
     you can see past one such tree but not past two in a row. Thick (TRUNK_THICK ft and over): blocks movement and sight.
     Each trunk is a one-way ring (dir LEFT, vertices clockwise on screen): it stops tokens walking in, and a sight line through
     it counts as one wall, not two (checked on 14.369: behind one medium trunk visible, behind two hidden).
     Cover is set on the wall (trunkCover), because Visioner's own reckoning gives greater cover behind most trunks. Its override takes the line from
     the attacker's centre to the target's; a line that misses the ring falls back to Visioner's sampling. */
  const walls = [], WS = CONST.EDGE_SENSE_TYPES, LEFT = CONST.EDGE_DIRECTIONS.LEFT, VISIONER = game.modules.get("pf2e-visioner")?.active;
  for (const t of plan.feats.trees) { if (t.trunk < TRUNK_THIN || t.u < 0 || t.v < 0 || t.u > plan.Wft || t.v > plan.Hft) continue;
    const sense = t.trunk >= TRUNK_THICK && !t.dead ? WS.NORMAL : WS.LIMITED;
    const x = ox + t.u * ppf, y = oy + t.v * ppf, r = t.trunk * ppf, pts = [...Array(6)].map((_, k) => [Math.round(x + Math.cos(k * Math.PI / 3) * r), Math.round(y + Math.sin(k * Math.PI / 3) * r)]);
    for (let k = 0; k < 6; k++) walls.push({ c: [...pts[k], ...pts[(k + 1) % 6]], move: CONST.WALL_MOVEMENT_TYPES.NORMAL, sight: sense, light: sense, sound: WS.NONE, dir: LEFT, flags: { [ID]: { enc: "trunk" }, ...(VISIONER ? { "pf2e-visioner": { coverOverride: trunkCover(t.trunk) } } : {}) } }); }
  /* placed features: stones, ruined walls, outcrops and the cave's rock block movement and sight */
  const P = (u, v) => [Math.round(ox + u * ppf), Math.round(oy + v * ppf)], fw = (a, b, sense = WS.NORMAL) => walls.push({ c: [...a, ...b], move: CONST.WALL_MOVEMENT_TYPES.NORMAL, sight: sense, light: sense, sound: WS.NONE, flags: { [ID]: { enc: "feature" } } });
  const ringW = (u, v, r, n, sense) => { const pts = [...Array(n)].map((_, k) => P(u + Math.cos(k / n * 6.283) * r, v + Math.sin(k / n * 6.283) * r)); for (let k = 0; k < n; k++) walls.push({ c: [...pts[k], ...pts[(k + 1) % n]], move: CONST.WALL_MOVEMENT_TYPES.NORMAL, sight: sense, light: sense, sound: WS.NONE, dir: LEFT, flags: { [ID]: { enc: "feature" } } }); };
  for (const q of plan.feats.stones ?? []) { const len = q.fallen ? q.w * 1.8 : q.w, ca = Math.cos(q.ang), sa = Math.sin(q.ang), c4 = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => P(q.u + (a * len / 2) * ca - (b * q.h / 2) * sa, q.v + (a * len / 2) * sa + (b * q.h / 2) * ca));
    for (let k = 0; k < 4; k++) fw(c4[k], c4[(k + 1) % 4], q.fallen || q.altar ? WS.NONE : WS.NORMAL); }
  for (const w of plan.feats.ruins ?? []) fw(P(w.a.u, w.a.v), P(w.b.u, w.b.v));
  for (const r of plan.feats.outcrops ?? []) ringW(r.u, r.v, r.r * .8, 8, WS.NORMAL);
  for (const q of plan.feats.caves ?? []) { const R = q.r * .62, n = 9, a0 = q.face + 1.15, a1 = q.face + 6.283 - 1.15, pts = [...Array(n + 1)].map((_, k) => { const a = a0 + (a1 - a0) * k / n; return P(q.u + Math.cos(a) * R, q.v + Math.sin(a) * R); });
    for (let k = 0; k < n; k++) fw(pts[k], pts[k + 1]); }
  if (walls.length) await scene.createEmbeddedDocuments("Wall", walls);
  /* lit campfires give light (a cold fire or no fire gives none) */
  const lights = (plan.feats.camps ?? []).filter(q => (q.fire ?? "lit") === "lit").map(q => { const [x, y] = P(q.u, q.v); return { x, y, config: { bright: 10, dim: 25, color: "#ff9a40", alpha: .45, animation: { type: "torch", speed: 3, intensity: 4 } }, flags: { [ID]: { enc: "camp" } } }; });
  if (lights.length) await scene.createEmbeddedDocuments("AmbientLight", lights);
  /* difficult terrain */
  const costs = squareCosts(plan), regions = [];
  for (const [want, name, walk, color] of [[1, "Difficult terrain (undergrowth, drifts, mud, scree, shallow water)", 2, "#8a7a2a"], [2, "Deep water (greater difficult)", 3, "#2a5a8a"]]) {
    const rects = costRects(costs, cols, rows, want); if (!rects.length) continue;
    regions.push({ name, color, visibility: CONST.REGION_VISIBILITY.LAYER, flags: { [ID]: { enc: "terrain" } },
      shapes: rects.map(r => ({ type: "rectangle", x: ox + r.i * ENC_PX, y: oy + r.j * ENC_PX, width: (r.e - r.i) * ENC_PX, height: r.h * ENC_PX, rotation: 0, hole: false })),
      behaviors: [{ name, type: "modifyMovementCost", system: { difficulties: { walk, travel: walk } } }] });   /* PF2e tokens move with the "travel" action outside combat */
  }
  if (regions.length) await scene.createEmbeddedDocuments("Region", regions);
  await scene.setFlag(ID, "encounter", { ...st, slot, rev, generator: GENERATOR, drawnFor: cal.label, yearFrac: +cal.yearFrac.toFixed(4) });
  /* this module sets the darkness (day length by latitude), so PF2e's own world-clock sync is switched off for the scene;
     global light only while it is light enough */
  if (scene.getFlag("pf2e", "syncDarkness") !== "disabled" || (scene.environment?.globalLight?.darkness?.max ?? 1) > .5)
    await scene.update({ "flags.pf2e.syncDarkness": "disabled", "environment.globalLight.darkness.max": .5 });
  await syncEncounterDarkness([scene]);
  /* last of all: the new picture and size in one update, so each client redraws once with everything already in place */
  const level = scene.levels.contents[0], background = { ...level.toObject().background, src: `${g.path}?v=${rev}` };
  if (grow) {
    await growExplored(scene, grow.fog).catch(e => { console.warn(`${ID} | explored areas not moved`, e); ui.notifications.warn("The map grew, but explored areas couldn't be moved with it."); });
    await scene.update({ width: d.sceneWidth, height: d.sceneHeight, levels: [{ ...level.toObject(), background }] });
    await grow.settle();
  }
  else await level.update({ background });
  /* other modules' map reads are stale now. Fires on the drawing client only; other clients compare the rev in the scene flag */
  Hooks.callAll(`${ID}.encounterDrawn`, scene, { rev, reason });
  const sea = plan.season;
  return { date: cal.label, season: { warmth: +sea.T.toFixed(2), leaf: +sea.leaf.toFixed(2), autumn: +sea.autumn.toFixed(2), snow: +sea.snow.toFixed(2) }, darkness: scene.environment?.darknessLevel, trees: plan.feats.trees.length, brush: plan.feats.brush.length, walls: walls.length, inWater: plan.placed.filter(f => f.wet).map(f => f.kind), difficult: costs.filter(v => v === 1).length, deep: costs.filter(v => v === 2).length, bytes: g.bytes + c.bytes };
}
/** Add features to an existing encounter map from notes ("a pond in the north-east") and redraw it. Unknown parts are kept. */
export const addEncounterNotes = (scene, notes) => encTurn(() => addNotes(scene, notes));
const encTurn = inTurn();   /* changes to encounter maps, one after another, each starting from what the last one saved */
async function addNotes(scene, notes) {
  if (!game.user.isGM) throw new Error("Only a GM can change an encounter map.");
  const st = scene?.getFlag(ID, "encounter"); if (!st) throw new Error("That scene is not an encounter map.");
  const parsed = parseNotes(notes), wmi = st.cols * SQ_FT / FT_PER_MI, hmi = st.rows * SQ_FT / FT_PER_MI;
  const add = parsed.features.map(f => ({ kind: f.kind, x: +(st.cx - wmi / 2 + f.fx * wmi).toFixed(5), y: +(st.cy + hmi / 2 - f.fy * hmi).toFixed(5), size: f.size, ang: f.ang, text: f.text, ...(f.fire ? { fire: f.fire } : {}) }));
  /* saved with the drawing, not before it: a draw that fails must not leave the notes on the scene, to be added twice by the next try */
  const r = await drawEncounterScene(scene, { patch: { features: [...(st.features ?? []), ...add], notes: [st.notes, notes].filter(Boolean).join("; ").slice(0, 4000), unknown: [...(st.unknown ?? []), ...parsed.unknown] } });
  return { added: add.map(f => f.kind), unknown: parsed.unknown, ...r };
}
/* where the party is in the world: its token on the active sheet, else its marker on the World Map. Members' own tokens stay on the last sheet when the
   marker goes to ground no sheet covers (partyFollowMarker), so on their own they don't count while it is there */
function partyWorldPoint() {
  const party = partyActor(); if (!party) return null;
  const s = game.scenes.active, own = s?.getFlag(ID, "state")?.frame ? partyOn(s, party) : [];
  const meta = survey(), marker = meta?.sceneId && game.scenes.get(meta.sceneId)?.tokens.find(t => t.actorId === party.id), w = marker ? mapGeometry().toWorld(tokenCentre(marker)) : null;
  if (own.length && (!w || own.some(t => t.actorId === party.id) || sheetScenes().some(o => inFrame(o.getFlag(ID, "state").frame, w)))) { const c = centroid(own); return { ...toMiles(s, c.x, c.y), from: s.id }; }
  return w ? { ...w, from: meta.sceneId } : null;
}
/** Make an encounter map at a world point (default: where the party is). The party's members are put in the middle when the
    map is made where the party is, or when party is true; a map planned ahead at a chosen spot leaves the party alone. */
export async function createEncounter({ x, y, cols = 40, rows = 40, name, from, activate = false, view = false, party, placement, tune, notes } = {}) {
  if (!game.user.isGM) throw new Error("Only a GM can make an encounter map.");
  const chosen = x !== undefined && y !== undefined && Number.isFinite(+x) && Number.isFinite(+y);
  party ??= !chosen;
  let at = chosen ? { x: num(x, 20000), y: num(y, 20000), from } : partyWorldPoint();
  if (!at) throw new Error("Couldn't find the party. Give a world point, or put the party token on a sheet or the World Map.");
  cols = Math.max(10, Math.min(ENC_MAX, Math.round(+cols) || 40)); rows = Math.max(10, Math.min(ENC_MAX, Math.round(+rows) || 40));
  /* notes: known features go on the map (kept in world miles), anything else is kept for Claude */
  const parsed = parseNotes(notes ?? ""), wmi = cols * SQ_FT / FT_PER_MI, hmi = rows * SQ_FT / FT_PER_MI;
  const features = parsed.features.map(f => ({ kind: f.kind, x: +(at.x - wmi / 2 + f.fx * wmi).toFixed(5), y: +(at.y + hmi / 2 - f.fy * hmi).toFixed(5), size: f.size, ang: f.ang, text: f.text, ...(f.fire ? { fire: f.fire } : {}) }));
  /* the trees the sheet's picture shows: the sheet it was asked for on, or, from the World Map, any sheet covering the spot */
  const src = game.scenes.get(at.from), pic = src?.getFlag(ID, "state")?.frame ? src : sheetScenes().find(s => inFrame(s.getFlag(ID, "state").frame, at)), cover = pic ? await sheetCover(pic, at.x, at.y, ENC_MAX, ENC_MAX) : null;   /* room to extend */
  name = String(name ?? "").trim().slice(0, 120) || `Encounter: ${src?.name ?? "the wilds"} (${at.x.toFixed(2)}, ${at.y.toFixed(2)})`;
  const scene = await Scene.create({ name, folder: (await encFolder()).id, navigation: false, width: cols * ENC_PX, height: rows * ENC_PX, padding: 0.1,
    grid: { type: CONST.GRID_TYPES.SQUARE, size: ENC_PX, distance: SQ_FT, units: "ft", alpha: 0.18 }, tokenVision: true, fog: { mode: 2 },
    environment: { globalLight: { enabled: true, darkness: { min: 0, max: .5 } } }, flags: { pf2e: { syncDarkness: "disabled" }, [ID]: { encounter: { version: 1, cx: at.x, cy: at.y, cols, rows, from: at.from ?? null, tune: tune ?? null, features, notes: String(notes ?? "").slice(0, 2000), unknown: parsed.unknown, cover } } } });
  let drawn;
  try { drawn = await drawEncounterScene(scene, { reason: "build" }); }
  catch (e) { await scene.delete().catch(() => {}); throw e; }   /* no half-built map left to be offered next time */
  const mode = placement ?? (party ? "middle" : null), crew = mode ? await placeMembers(scene, mode) : null;
  if (activate) await scene.activate(); else if (view) await scene.view();
  return { ok: true, scene: scene.id, name: scene.name, at, cols, rows, members: crew?.placed ?? 0, party: crew, features: features.map(f => f.kind), unknown: parsed.unknown, ...drawn };
}
/** Put tokens at given places, ignoring walls and terrain: the whole map moves together, nobody is walking anywhere. Foundry stops
    a token, without a word, at the edge of the canvas as it is drawn now. So a map growing west or north asks twice: before the
    resize for every token whose place is inside the present canvas (within), and for the rest once the bigger canvas is drawn. */
export async function tokensTo(scene, places, within = null) {
  const half = scene.grid.size / 2, there = p => { const t = scene.tokens.get(p._id); return !t || (t.x === p.x && t.y === p.y); };
  const inside = p => { const t = scene.tokens.get(p._id), x = p.x + (t.width ?? 1) * half, y = p.y + (t.height ?? 1) * half; return x < within.width && y < within.height; };
  const ups = places.filter(p => !there(p) && (!within || inside(p))); if (!ups.length) return true;
  await scene.updateEmbeddedDocuments("Token", ups, { animate: false, movement: Object.fromEntries(ups.map(p => [p._id, { constrainOptions: { ignoreWalls: true, ignoreCost: true } }])), [ID]: { [SYNC]: true } });
  return places.every(there);
}
/* the canvas follows a resize a moment later; at most 30 seconds, and at once for a scene not on screen here */
async function canvasDrawn(scene) {
  const { width, height } = scene.dimensions;
  for (let i = 0; i < 300 && scene.isView && !(canvas.ready && !canvas.loading && canvas.dimensions?.width === width && canvas.dimensions?.height === height); i++) await new Promise(r => setTimeout(r, 100));
}
/** Grow an encounter map at one edge by some squares. The land is fixed to the world, so what is already there stays put;
    everything placed by hand (tokens, notes, drawings, templates, lights and walls you added) is shifted with it. */
export const extendEncounter = (scene, side, squares = 10) => encTurn(() => extend(scene, side, squares));
async function extend(scene, side, squares) {
  if (!game.user.isGM) throw new Error("Only a GM can change an encounter map.");
  const st = scene?.getFlag(ID, "encounter"); if (!st) throw new Error("That scene is not an encounter map.");
  side = String(side).toLowerCase(); if (!["north", "south", "east", "west"].includes(side)) throw new Error("Pick an edge: north, south, east or west.");
  const n = Math.max(1, Math.min(60, Math.round(+squares) || 10)), mi = n * SQ_FT / FT_PER_MI, horiz = side === "east" || side === "west";
  const cols = st.cols + (horiz ? n : 0), rows = st.rows + (horiz ? 0 : n);
  if (cols > ENC_MAX || rows > ENC_MAX) throw new Error(`Encounter maps stop at ${ENC_MAX} squares a side.`);
  const cx = st.cx + (side === "east" ? mi / 2 : side === "west" ? -mi / 2 : 0), cy = st.cy + (side === "north" ? mi / 2 : side === "south" ? -mi / 2 : 0);
  /* where the old top-left square ends up: the padding change, plus the new strip when growing west or north */
  const before = scene.dimensions, width = cols * ENC_PX, height = rows * ENC_PX, g = scene.grid.calculateDimensions(width, height, scene.padding);
  const dims = { sceneX: g.x - scene.shiftX, sceneY: g.y - scene.shiftY, sceneWidth: width, sceneHeight: height };
  const dx = dims.sceneX - before.sceneX + (side === "west" ? n * ENC_PX : 0), dy = dims.sceneY - before.sceneY + (side === "north" ? n * ENC_PX : 0);
  const places = scene.tokens.map(t => ({ _id: t.id, x: t.x + dx, y: t.y + dy })), within = { width: before.width, height: before.height };
  const settle = async () => { await canvasDrawn(scene); if (!await tokensTo(scene, places)) ui.notifications.warn("The map grew, but some tokens couldn't be moved with it: check where they stand."); };
  const shift = async () => { if (dx || dy) for (const type of ["Wall", "Note", "Drawing", "AmbientLight", "AmbientSound", "Tile", "Region"]) {
    const docs = scene.getEmbeddedCollection(type)?.filter(x => !x.getFlag(ID, "enc")) ?? []; if (!docs.length) continue;
    const ups = docs.map(x => type === "Wall" ? { _id: x.id, c: [x.c[0] + dx, x.c[1] + dy, x.c[2] + dx, x.c[3] + dy] }
      : type === "Region" ? { _id: x.id, shapes: x.toObject().shapes.map(sh => sh.points ? { ...sh, points: sh.points.map((v, i) => v + (i % 2 ? dy : dx)) } : { ...sh, x: (sh.x ?? 0) + dx, y: (sh.y ?? 0) + dy }) }
      : { _id: x.id, x: x.x + dx, y: x.y + dy });
    await scene.updateEmbeddedDocuments(type, ups, { animate: false, [ID]: { [SYNC]: true } });
  } await tokensTo(scene, places, within); };
  const r = await drawEncounterScene(scene, { reason: "extend", grow: { state: { cx: +cx.toFixed(9), cy: +cy.toFixed(9), cols, rows }, dims, shift, settle,
    fog: { from: { width: before.sceneWidth, height: before.sceneHeight }, to: { width, height }, at: { x: side === "west" ? n * ENC_PX : 0, y: side === "north" ? n * ENC_PX : 0 } } } });
  return { side, squares: n, cols, rows, shifted: [dx, dy], ...r };
}
/** End an encounter: the party goes back to the overland at the spot where the fight was (the sheet covering it, through the
    World Map marker), that sheet is activated, and the members' tokens on the encounter map are removed. */
export async function returnFromEncounter(scene, { activate = true, removeTokens = true } = {}) {
  if (!game.user.isGM) throw new Error("Only a GM can do this.");
  const st = scene?.getFlag(ID, "encounter"); if (!st) throw new Error("That scene is not an encounter map.");
  const party = partyActor(), meta = survey(); if (!party || !meta?.sceneId) throw new Error("No party, or no surveyed World Map.");
  const ids = memberIds(party), toks = scene.tokens.filter(t => ids.has(t.actorId) || t.actorId === party.id), d = scene.dimensions;
  const c = toks.length ? centroid(toks) : { x: d.sceneX + d.sceneWidth / 2, y: d.sceneY + d.sceneHeight / 2 };
  const wmi = st.cols * SQ_FT / FT_PER_MI, hmi = st.rows * SQ_FT / FT_PER_MI, ft = 1 / ENC_PX * SQ_FT / FT_PER_MI;
  const w = { x: st.cx - wmi / 2 + (c.x - d.sceneX) * ft, y: st.cy + hmi / 2 - (c.y - d.sceneY) * ft };
  const map = game.scenes.get(meta.sceneId), g = mapGeometry();
  let marker = map?.tokens.find(t => t.actorId === party.id);
  if (!marker && map) { const data = (await party.getTokenDocument({ x: 0, y: 0 })).toObject(); Object.assign(data, placeAt(data, g.toMap(w), map)); [marker] = await map.createEmbeddedDocuments("Token", [data], { [ID]: { [SYNC]: true } }); }
  if (!marker) throw new Error("The World Map isn't there.");
  const pos = placeAt(marker, g.toMap(w));
  await marker.update(pos, { animate: false, [ID]: { [SYNC]: true } });
  await partyTurn(() => partyFollowMarker(marker, { id: marker.id, ...pos }, st.from));   /* back to the sheet the fight was started from, where sheets overlap */
  const from = game.scenes.get(st.from), fromFrame = from?.getFlag(ID, "state")?.frame;
  const sheet = fromFrame && inFrame(fromFrame, w) ? from : sheetScenes().find(s => inFrame(s.getFlag(ID, "state").frame, w) && s.tokens.some(t => ids.has(t.actorId))) ?? sheetScenes().find(s => inFrame(s.getFlag(ID, "state").frame, w));
  if (removeTokens && toks.length) await scene.deleteEmbeddedDocuments("Token", toks.map(t => t.id), { [ID]: { [SYNC]: true } });
  if (activate) await (sheet ?? map).activate();
  return { at: { x: +w.x.toFixed(3), y: +w.y.toFixed(3) }, to: (sheet ?? map).name, removed: removeTokens ? toks.length : 0 };
}
/** What is on an encounter map, as plain data for other modules: the same plan the picture was drawn from, with no names and no
    pins. null if the scene isn't an encounter map. Walls and regions on the scene stay the truth for what a GM can edit. */
export async function readEncounterMap(scene) {
  if (!game.user.isGM) throw new Error("Only a GM can read an encounter map.");
  const st = scene?.getFlag(ID, "encounter"); if (!st) return null;
  const { cx, cy, cols, rows, tune } = st, d = scene.dimensions, hd = game.settings.get(ID, "heading") ?? null, e = entrySquare(st, hd);
  /* the date stored with the picture, not today's, so the read matches what was drawn */
  const yearFrac = st.yearFrac ?? calendarNow().yearFrac, plan = planEncounter(await encounterInput(cx, cy, cols, rows), { cx, cy, cols, rows, tune, yearFrac, features: st.features ?? [], cover: st.cover ?? null });
  return { schema: READ_SCHEMA, rev: st.rev ?? null, stale: (st.generator ?? 1) < GENERATOR, cols, rows, sqFt: SQ_FT, pxPerSq: scene.grid.size, originPx: [d.sceneX, d.sceneY],
    world: { x: cx, y: cy, from: st.from ?? null }, when: { yearFrac, drawnFor: st.drawnFor ?? null },
    tune: tune ?? null, features: st.features ?? [], notes: st.notes ?? "", unknown: st.unknown ?? [],
    terrainCodes: { ...TERRAIN }, ...readPlan(plan),
    entry: { heading: hd, known: !!hd, edge: Math.abs(e.ey) >= Math.abs(e.ex) ? (e.ey > 0 ? "south" : "north") : (e.ex > 0 ? "east" : "west"), square: [e.ci, e.cj] } };
}
/** The land at a world point, read without making a scene (0.15.0; for Angel's Map Generator's yard): `x`, `y` in world miles,
    the map's size in squares round it, and the time of year (default: the calendar now). With `from` (a sheet scene's id), trees
    grow where that sheet's picture shows crowns, as on an encounter map made there. See encounter.mjs `readLand` for the fields. */
export async function readLand({ x, y, cols = 30, rows = 30, from = null, yearFrac = null } = {}) {
  if (!game.user.isGM) throw new Error("Only a GM can read the land.");
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error("readLand needs a world point { x, y } in miles.");
  cols = Math.max(4, Math.min(ENC_MAX, Math.round(cols))); rows = Math.max(4, Math.min(ENC_MAX, Math.round(rows)));
  const sheet = from ? game.scenes.get(from) : null, cover = sheet?.getFlag(ID, "state")?.frame ? await sheetCover(sheet, x, y, cols, rows) : null;
  const yf = Number.isFinite(yearFrac) ? yearFrac : calendarNow().yearFrac;
  const plan = planEncounter(await encounterInput(x, y, cols, rows), { cx: x, cy: y, cols, rows, yearFrac: yf, features: [], cover });
  return { ...landOfPlan(plan), from: sheet ? sheet.id : null };
}
/** A world point for a spot on the canvas of a sheet or the World Map (scene pixels), or null elsewhere; and where the party stands. */
export const worldPoint = (scene, p) => worldPointAt(scene, p);
export const partyPoint = () => partyWorldPoint();

/* the party's members around the middle of the map, on open squares, in a loose ring */
/* mode "middle" (ambush: the party in the centre) or "edge" (arriving: on the edge they came in by, from the last heading; south if unknown) */
async function placeMembers(scene, mode = "middle") {
  const party = partyActor(); if (!party) return { placed: 0, wanted: 0 };
  const st = scene.getFlag(ID, "encounter"), d = scene.dimensions, actors = party.members.filter(a => !scene.tokens.some(t => t.actorId === a.id));
  const sq = (x, y) => [Math.round((x - d.sceneX) / ENC_PX), Math.round((y - d.sceneY) / ENC_PX)], squares = (i, j, w, h) => { const out = []; for (let a = 0; a < w; a++) for (let b = 0; b < h; b++) out.push(`${i + a},${j + b}`); return out; };
  const terrain = cost => new Set(scene.regions.filter(r => r.getFlag(ID, "enc") === "terrain" && r.behaviors.some(b => (b.system?.difficulties?.walk ?? 2) === cost)).flatMap(r => r.shapes.flatMap(sh => squares(...sq(sh.x, sh.y), Math.round(sh.width / ENC_PX), Math.round(sh.height / ENC_PX)))));
  /* never on top of a token already there (a monster placed before the party arrives), nor inside a trunk, a wall or a rock */
  const taken = new Set(scene.tokens.contents.flatMap(t => squares(...sq(t.x, t.y), Math.ceil(t.width), Math.ceil(t.height))));
  const walls = scene.walls.filter(w => w.move).map(w => ({ c: [(w.c[0] - d.sceneX) / ENC_PX, (w.c[1] - d.sceneY) / ENC_PX, (w.c[2] - d.sceneX) / ENC_PX, (w.c[3] - d.sceneY) / ENC_PX], ring: !!w.getFlag(ID, "enc") && w.dir === CONST.EDGE_DIRECTIONS.LEFT }));
  const { ci, cj } = mode === "edge" ? entrySquare(st, game.settings.get(ID, "heading")) : { ci: Math.floor(st.cols / 2), cj: Math.floor(st.rows / 2) };
  const toks = []; for (const a of actors) toks.push((await a.getTokenDocument({ x: 0, y: 0 })).toObject());
  const spots = partySpots({ cols: st.cols, rows: st.rows, ci, cj, sizes: toks.map(t => Math.max(t.width ?? 1, t.height ?? 1)), walls, slow: terrain(2), deep: terrain(3), taken });
  const data = toks.map((t, k) => spots[k] && Object.assign(t, { x: d.sceneX + spots[k].i * ENC_PX, y: d.sceneY + spots[k].j * ENC_PX })).filter(Boolean);
  if (data.length) await scene.createEmbeddedDocuments("Token", data, { [ID]: { [SYNC]: true } });
  return { placed: data.length, wanted: actors.length };
}

/* ---------- start ---------- */
Hooks.once("init", () => {
  startPins();
  game.settings.register(ID, "world", { scope: "world", config: false, type: Object, default: WORLD_DEFAULT });
  game.settings.register(ID, "spreadPins", { name: "Keep map pins readable at every zoom", hint: "Pins stay one size on your screen, so they take up less of the map as you zoom in. One that lies on another is drawn beside it, with a thin line to where it really is. Off, pins you placed yourself grow with the map and stay on their spot. Only for you.", scope: "client", config: true, type: Boolean, default: true, onChange: () => queueLayout() });
  game.settings.register(ID, "sheetNav", { name: "Show sheets in the navigation bar", hint: "Off keeps the bar to the World Map and the active sheet; sheets stay in the Overland Sheets folder of the Scenes tab.", scope: "world", config: true, type: Boolean, default: false, onChange: () => { if (isActiveGM()) organizeSheets().catch(e => ui.notifications.error(e.message)); } });
  game.settings.register(ID, "survey", { scope: "world", config: false, type: Object, default: null });
  game.settings.register(ID, "streams", { scope: "world", config: false, type: Object, default: null });
  for (const place of [PANEL_POS, KEY_POS]) game.settings.register(ID, place, { scope: "client", config: false, type: Object, default: {} });
  game.settings.register(ID, "heading", { scope: "world", config: false, type: Object, default: null });
  game.settings.register(ID, "explored", { scope: "world", config: false, type: Object, default: { version: 1, chunks: {}, harvested: {} } });
});
async function askExtend() {
  const scene = canvas.scene; if (!scene?.getFlag(ID, "encounter")) throw new Error("Open an encounter map first.");
  const st = scene.getFlag(ID, "encounter"), D = foundry.applications.api.DialogV2;
  const o = await D.input({ ...asks(), window: { title: "Extend this map" }, ok: { label: "Extend this map", class: MAIN }, content: `<p>${st.cols}×${st.rows} squares now. Everything on the map stays where it is.${(st.generator ?? 1) < GENERATOR ? " This map was made by an older version of the module, so growing it draws all of it afresh: water and streams may change." : ""}</p>
    <div class="form-group"><label>Edge</label><select name="side"><option value="north">North (top)</option><option value="east" selected>East (right)</option><option value="south">South (bottom)</option><option value="west">West (left)</option></select></div>
    <div class="form-group"><label>Squares to add</label><input type="number" name="squares" value="10" min="1" max="60"></div>` }).catch(() => null);
  if (!o) return;
  const note = busy ? null : ui.notifications.info("Extending the map… about 15 seconds.", { permanent: true });
  try { await exclusive(async () => { const r = await extendEncounter(scene, o.side, o.squares); ui.notifications.info(`Now ${r.cols}×${r.rows} squares.`); }); } finally { if (note) ui.notifications.remove?.(note); }
}
async function askReturn() {
  const scene = canvas.scene; if (!scene?.getFlag(ID, "encounter")) throw new Error("Open an encounter map first.");
  const ok = await foundry.applications.api.DialogV2.confirm({ ...asks(), window: { title: "Back to the overland" }, yes: { label: "Go back", class: MAIN }, no: { label: "Stay here" }, content: "<p>Move the party back to the overland sheet at this spot, make that sheet active, and remove the party's tokens from this encounter map?</p>" }).catch(() => false);
  if (!ok) return;
  const r = await exclusive(() => returnFromEncounter(scene)); ui.notifications.info(`The party is back on ${r.to}.`);
}
/* A safety net for what the drawing order can't reach: a client that is mid-redraw for its own reasons (joining, changing scene)
   when a region is created still draws it twice. The copy is the one that isn't the document's object any more. Destroying a
   placeable also clears its document's links, so those are put back for the live one. Runs on every client. */
Hooks.on("canvasReady", () => {
  for (const mesh of [...(canvas.regions?._highlights?.children ?? [])]) {
    const region = mesh.region, doc = region?.document; if (!doc || region.destroyed || doc._object === region) continue;
    const live = doc._object, gone = doc._destroyed;
    region.destroy({ children: true }); doc._object = live; doc._destroyed = gone;
  }
});
/* An encounter map is growing and its explored images have just been moved. Each client saves pending exploration as its canvas
   tears down, and that would write its old-sized image over the moved one, so drop it: at most the last two seconds of walking,
   and the redraw marks where the tokens stand again. This hook runs before the teardown starts. */
Hooks.on("updateScene", (scene, changed) => { if (("width" in changed || "height" in changed) && scene.getFlag(ID, "encounter") && canvas.scene?.id === scene.id) canvas.fog._updated = false; });
/* The map key: what the colours and lines on a sheet mean. Anyone can open it, and it says nothing about what is where. */
class KeyPanel extends PlacedWindow {
  static DEFAULT_OPTIONS = { id: "lss-key", classes: ["lss-key"], window: { title: "Map key", icon: "fa-solid fa-list-ul", contentClasses: ["standard-form"] }, position: { width: 460, height: "auto" } };
  static PLACE = KEY_POS; static FIRST = { left: 90, top: 80 };   /* beside the left-hand bar: a key is read next to the map, and the Survey Sheet window opens in the middle */
  async _renderHTML() {
    const el = document.createElement("div"), part = (title, list, draw) => {
      const h = document.createElement("h4"), ul = document.createElement("ul"); h.textContent = title;
      for (const g of list) { const li = document.createElement("li"), t = document.createElement("span"), cv = draw(g); cv.setAttribute("aria-hidden", "true"); t.textContent = g.label; li.append(cv, t); ul.append(li); }
      el.append(h, ul);
    };
    part("Ground", KEY_GROUND, drawGround); part("Lines", KEY_LINES, drawLine);
    return el;
  }
  _replaceHTML(result, content) { content.replaceChildren(result); }
}
let keyPanel = null;
function toggleKey() { if (keyPanel?.rendered) return keyPanel.close(); keyPanel ??= new KeyPanel(); return keyPanel.open(); }
const keyTool = order => ({ name: "mapKey", title: "Map key", icon: "fa-solid fa-list-ul", button: true, order, onChange: () => { toggleKey(); } });
/* the module's own group in the left-hand bar (GM only). It works on the notes layer, so pins stay visible and draggable
   with its Select tool. */
const CONTROL = "lythara";
/* how a picking tool is used, said once each time it is picked up, not again when Foundry redraws the bar or the map; but said anew when another map needs other words */
const told = new Map(), howTo = (tool, active, text) => { if (!active) told.delete(tool); else if (told.get(tool) !== text) { told.set(tool, text); ui.notifications.info(text); } };
/* Foundry wakes a layer only from that layer's own group, and a layer that wakes (by hand, or when another map is drawn) throws the bar over to
   that group. So while our group is in hand the notes layer answers to our group's name, and the bar stays where it is. */
const wakeNotes = () => { if (canvas.ready && !canvas.notes.active) canvas.notes.activate(); };
Hooks.once("setup", () => {
  const C = CONFIG.Canvas.layers.notes.layerClass, own = Object.getOwnPropertyDescriptor(C, "layerOptions")?.get; if (!own) return;
  Object.defineProperty(C, "layerOptions", { configurable: true, get() { const o = own.call(this); return ui.controls?.control?.name === CONTROL ? { ...o, name: CONTROL } : o; } });
});
Hooks.on("canvasReady", () => { if (ui.controls?.control?.name === CONTROL) wakeNotes(); });   /* another map opened with our group in hand */
Hooks.on("getSceneControlButtons", controls => {
  if (!game.user.isGM) { if (controls.tokens?.tools && canvas.scene?.getFlag(ID, "state")?.frame) controls.tokens.tools.mapKey = keyTool(90); return; }   /* players find the key among their token tools, on a sheet */
  controls[CONTROL] = { name: CONTROL, title: "Maps", icon: "fa-solid fa-map-location-dot", layer: "notes", order: (controls.notes?.order ?? 10) + 0.5, activeTool: "select",
    onChange: (ev, active) => { if (active) wakeNotes(); else { setPicking(false); setEncPlacing(false); told.clear(); } },
    tools: {
      select: { name: "select", title: "Select and move pins", icon: "fa-solid fa-expand", order: 1, interaction: true, control: true },
      pickHexes: { name: "pickHexes", title: "Pick hexes for a sheet", icon: "fa-solid fa-draw-polygon", order: 8, onChange: (ev, active) => { setPicking(active); howTo("pick", active, !survey() ? "Survey the World Map first, in the Survey Sheet window." : isWorldMap(canvas.scene) ? "Click hexes on the World Map to pick them; click one again to drop it. Then make the sheet in the Survey Sheet window." : "Open the World Map to pick hexes."); } },
      fightHere: { name: "fightHere", title: "Fight here", icon: "fa-solid fa-khanda", button: true, order: 2, onChange: () => fightHere().catch(e => ui.notifications.error(e.message)) },
      encounterHere: { name: "encounterHere", title: "Encounter map on a spot", icon: "fa-solid fa-chess-board", order: 3, onChange: (ev, active) => { setEncPlacing(active); howTo("spot", active, "Click a spot on a sheet or the World Map to make an encounter map there."); } },
      extendMap: { name: "extendMap", title: "Extend this map", icon: "fa-solid fa-expand-arrows-alt", button: true, order: 4, onChange: () => askExtend().catch(e => ui.notifications.error(e.message)) },
      backOverland: { name: "backOverland", title: "Back to the overland", icon: "fa-solid fa-person-walking-arrow-right", button: true, order: 5, onChange: () => askReturn().catch(e => ui.notifications.error(e.message)) },
      surveySheet: { name: "surveySheet", title: "Survey Sheet", icon: "fa-solid fa-sliders", button: true, order: 9, onChange: () => { openPanel(); } },
      mapKey: keyTool(6)
    } };
});
Hooks.once("ready", () => {
  game.modules.get(ID).api = { applySheet, exportSheet, createSheet, renderSheet, linkSheets, organizeSheets, placePartyOnNewSheet, createEncounter, drawEncounterScene, readEncounterMap, readLand, landSchema: LAND_SCHEMA, worldPoint, partyPoint, addEncounterNotes, extendEncounter, returnFromEncounter, surveyWorldMap, setWorldOrigin, harvestScene, restoreScene, syncExploration, exploredArea, renderMap, world, picked, PPM, CELL };
  /* the active GM quietly keeps the world record up to date from whatever sheet the party is on */
  if (game.user.isGM) setInterval(async () => {
    if (!game.users.activeGM?.isSelf) return; const party = partyActor();
    for (const s of sheetScenes()) if (s.active || party && partyOn(s, party).length) await harvestScene(s).catch(e => console.warn(`${ID} | exploration not read on ${s.name}`, e));
  }, 120000);
});
