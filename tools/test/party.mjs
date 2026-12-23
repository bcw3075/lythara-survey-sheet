/* The party marker, pins, gates and sheets, on a stand-in for Foundry: node tools/test/party.mjs   (what the README promises, worked out by hand) */
import assert from "node:assert/strict";
import { S, ID, Scene, sheet, actor, settle, fire, log, player, tick } from "./standin.mjs";
const M = await import("../../scripts/main.mjs");
const map = new Scene({ name: "World Map", width: 4000, height: 4000, grid: { size: 100, sizeX: 100, sizeY: 100 } }); game.scenes.push(map);
let A, B, party, hero; const SY = { [ID]: { sync: true } };
const frame = s => s.flags[ID]?.state?.frame, where = (s, t) => frame(s) ? [frame(s).x0 + (t.x + 75) / 150, frame(s).y1 - (t.y + 75) / 150] : [(t.x + 50 - 2000) / 10, (2000 - t.y - 50) / 10];
const px = (s, x, y) => frame(s) ? { x: (x - frame(s).x0) * 150 - 75, y: (frame(s).y1 - y) * 150 - 75 } : { x: 2000 + x * 10 - 50, y: 2000 - y * 10 - 50 };
const put = async (s, a, x, y, o = SY) => (await s.createEmbeddedDocuments("Token", [{ name: a.name, actorId: a.id, ...px(s, x, y) }], o))[0], move = (s, t, x, y) => t.update(px(s, x, y));
const at = (s, a) => s.tokens.filter(t => t.actorId === a.id).map(t => where(s, t).map(v => +v.toFixed(1)));
const fresh = async (x = 10, y = 10) => { S.world = { seed: 1, pins: [], lines: [], paint: "" }; S.survey = { sceneId: map.id, pxPerMile: 10, originScene: { x: 2000, y: 2000 }, grid: {} };
  game.scenes.splice(1); map.tokens.splice(0); map.notes.splice(0); game.actors.splice(0); game.journal.splice(0); log.length = 0; game.scenes.active = null; delete player.viewedScene;
  A = sheet("A", { x0: 0, x1: 20, y0: 0, y1: 20 }); B = sheet("B", { x0: 14, x1: 34, y0: 0, y1: 20 }); hero = actor("Hero"); party = actor("Party", "party", [hero]); return put(map, party, x, y); };
let failed = 0, ran = 0; const test = async (name, fn) => { ran++; try { await fn(); console.log("PASS", name); } catch (e) { failed++; console.log("FAIL", name, "\n    ", e.message.split("\n").slice(0, 12).join("\n     ")); } };

await test("the party token walks on a sheet: the marker and the other sheet's token follow", async () => { await fresh(); const t = await put(A, party, 10, 10); await move(A, t, 16, 8); await settle(); assert.deepEqual([at(map, party), at(A, party), at(B, party)], [[[16, 8]], [[16, 8]], [[16, 8]]]); });
await test("through a gate onto a sheet that already shows the party: one token there, and the marker keeps up", async () => {
  await fresh(); await M.linkSheets(); const t = await put(A, party, 10, 10); await move(A, t, 19.7, 10); await settle();
  const [n] = await B.createEmbeddedDocuments("Token", [{ name: "Party", actorId: party.id, ...px(B, 19.7, 10) }], { teleport: true }); await A.deleteEmbeddedDocuments("Token", [t.id]); await settle();
  assert.deepEqual(at(B, party), [[19.7, 10]]); await move(B, n, 27.7, 10); await settle(); assert.deepEqual([at(map, party), at(B, party), at(A, party)], [[[27.7, 10]], [[27.7, 10]], []]); });
await test("doubles left by an older version go: one marker, one party token a sheet, where the moved one is", async () => { await fresh(5, 10); await put(map, party, 5, 10); await put(A, party, 5, 10); const t = await put(A, party, 5, 10); await move(A, t, 9, 10); await settle(); assert.deepEqual([at(map, party), at(A, party)], [[[9, 10]], [[9, 10]]]); });
await test("a gate slow to take the token off the old sheet doesn't leave that sheet without one", async () => { await fresh(); await M.linkSheets(); const t = await put(A, party, 19.7, 10); await put(B, party, 15, 10);
  await B.createEmbeddedDocuments("Token", [{ name: "Party", actorId: party.id, ...px(B, 19.7, 10) }], { teleport: true }); await new Promise(r => setTimeout(r, 900)); await A.deleteEmbeddedDocuments("Token", [t.id]); await settle(); await settle();
  assert.deepEqual([at(A, party).length, at(B, party)], [1, [[19.7, 10]]]); });
await test("members following a marker into a gate strip are set down beside it too", async () => { const m = await fresh(); await M.linkSheets(); await put(A, party, 10, 10); await put(A, hero, 10, 10); await move(map, m, 19.7, 10); await settle(); for (const a of [party, hero]) assert.ok(at(A, a)[0][0] < 19.5, `${a.name} at ${at(A, a)}`); });
await test("the marker dropped off every sheet: no party token is left behind on one", async () => { const m = await fresh(); await put(A, party, 10, 10); await move(map, m, 60, 60); await settle(); assert.deepEqual([at(A, party), at(B, party)], [[], []]); assert.equal(M.partyPoint().x, 60); });
await test("the marker dropped in a gate strip: the token stands beside the strip, within a mile", async () => { const m = await fresh(); await M.linkSheets(); await put(A, party, 10, 10); await move(map, m, 19.7, 10); await settle(); const [[x, y]] = at(A, party); assert.ok(x < 19.5 && x > 18.7 && y === 10, `${x}, ${y}`); });
await test("marker and member dragged together, twice over: one marker, one party token a sheet", async () => { const m = await fresh(); const t = await put(A, party, 10, 10), h = await put(A, hero, 10, 10); map.tokens.splice(0); await Promise.all([move(A, t, 15, 10), move(A, h, 15, 10), move(A, t, 16, 10)]); await settle(); assert.equal(at(map, party).length, 1); assert.equal(at(B, party).length, 1); });
await test("with no member tokens out, the players still follow the party to its new sheet", async () => { const m = await fresh(); player.viewedScene = A.id; await put(A, party, 10, 10); await move(map, m, 28, 10); await settle(); assert.deepEqual(log, ["pull Player to B"]); });
await test("a stranger's token moving is not the party's business", async () => { await fresh(); const z = actor("Bear"), t = await put(A, z, 5, 5); await put(A, party, 10, 10); await move(A, t, 6, 6); await settle(); assert.deepEqual(at(map, party), [[10, 10]]); });
await test("back to the overland goes to the sheet the fight began on, where two cover the spot", async () => { await fresh(17, 10); await put(A, party, 17, 10); await put(B, party, 17, 10);
  const e = new Scene({ name: "Fight", width: 4000, height: 4000, grid: { size: 100, sizeX: 100, sizeY: 100 }, flags: { [ID]: { encounter: { cx: 17, cy: 10, cols: 40, rows: 40, from: B.id } } } }); game.scenes.push(e); await e.createEmbeddedDocuments("Token", [{ name: "Hero", actorId: hero.id, x: 1950, y: 1950 }]);
  assert.equal((await M.returnFromEncounter(e)).to, "B"); assert.equal(game.scenes.active.name, "B"); });
await test("PF2e's active party is the one followed", async () => { await fresh(); const other = actor("New party", "party", [hero]); await put(map, other, 3, 3); game.actors.party = other; assert.equal(M.partyPoint().x, 3); delete game.actors.party; });
await test("two pins dragged at once both keep their new places; a player's drag of a pin changes nothing", async () => { await fresh(); S.world.pins = [{ id: "p1", name: "P1", kind: "site", x: 5, y: 5 }, { id: "p2", name: "P2", kind: "site", x: 6, y: 5 }];
  const n = await A.createEmbeddedDocuments("Note", ["p1", "p2"].map((pinId, k) => ({ x: 750 + 150 * k, y: 2250, flags: { [ID]: { pinId } } }))); await A.updateEmbeddedDocuments("Note", n.map(q => ({ _id: q.id, x: q.x + 600 }))); await settle(); assert.deepEqual(S.world.pins.map(p => p.x), [9, 10]);
  n[0].x = 150; fire("updateNote", n[0], { x: 150 }, {}, player.id); await settle(); assert.equal(S.world.pins[0].x, 9); });
await test("a pin hidden in the data is hidden from players even when a drawing fails, or its sheet isn't redrawn; one revealed by hand stays so", async () => { await fresh();
  const j = await JournalEntry.create({ name: "P1", ownership: { default: 1 }, flags: { [ID]: { managed: true, pinId: "p1" } }, pages: [] }), pin = (known, x = 5) => [{ id: "p1", name: "P1", kind: "site", known, x, y: 5 }];
  S.world.pins = pin(true); await M.applySheet({ pins: pin(false, 30) }, A).catch(() => {}); assert.equal(j.ownership.default, 0);
  j.ownership.default = 1; await M.applySheet({ pins: pin(false, 31) }, A).catch(() => {}); assert.equal(j.ownership.default, 1); });
await test("darkness follows the clock until the GM sets it by hand, and again once they put it back", async () => { await fresh(); game.time = { worldTime: 12 * 3600 };
  const e = new Scene({ name: "Fight", flags: { [ID]: { encounter: { cx: 0, cy: 0 } } } }); e.environment = { darknessLevel: 0 }; game.scenes.push(e); const dark = () => e.environment.darknessLevel, hour = async h => { game.time.worldTime = h * 3600; fire("updateWorldTime"); await settle(); };
  await hour(23); assert.equal(dark(), .95); await hour(36); assert.equal(dark(), 0);
  hour(47); await tick(); await hour(36); assert.equal(dark(), 0, "two clock changes at once: the later one counts");
  await e.update({ environment: { darknessLevel: .9 } }); await settle(); for (const h of [41, 42, 43, 47, 60]) { await hour(h); assert.equal(dark(), .9, `hour ${h}`); }
  await e.update({ environment: { darknessLevel: 0 } }); await settle(); await hour(71); assert.equal(dark(), .95); });
await test("a map grown west moves tokens at its far edge too, though Foundry refuses a place outside the present canvas", async () => { await fresh();
  const s = new Scene({ name: "Grown", width: 4000, height: 4000 }); let edge = 4800, asked = 0; const put = s.updateEmbeddedDocuments.bind(s);
  s.updateEmbeddedDocuments = (t, ups, o) => { asked += ups.length; return put(t, ups.map(u => ({ ...u, x: Math.min(u.x, edge - 75) })), o); };   /* the host stops a token at the edge */
  await s.createEmbeddedDocuments("Token", [{ x: 1000, y: 800 }, { x: 4100, y: 800 }]); const to = s.tokens.map(t => ({ _id: t.id, x: t.x + 1100, y: t.y }));
  await M.tokensTo(s, to, { width: 4800, height: 4800 }); assert.deepEqual(s.tokens.map(t => t.x), [2100, 4100]); assert.equal(await M.tokensTo(s, to), false);
  edge = 6000; assert.equal(await M.tokensTo(s, to), true); assert.deepEqual(s.tokens.map(t => t.x), [2100, 5200]); await M.tokensTo(s, to); assert.equal(asked, 3); });
await test("without Simple Calendar the hour is the one PF2e's World Clock shows", async () => { await fresh(); const e = new Scene({ name: "E", flags: { [ID]: { encounter: { cx: 0, cy: 0 } } }, environment: { darknessLevel: .5 } }); game.scenes.push(e);
  const was = game.pf2e, at = async h => { game.time.worldTime = h * 3600; fire("updateWorldTime"); await settle(); return e.environment.darknessLevel; };
  game.pf2e = { settings: { worldClock: { worldCreatedOn: "2026-06-22T12:00:00.000Z" } } }; assert.equal(await at(0), 0, "noon"); assert.equal(await at(12), .95, "midnight"); game.pf2e = was; assert.equal(await at(12), 0); });
await test("gates rebuilt twice at once: no error, no doubles", async () => { await fresh(); await M.linkSheets(); const n = A.regions.length + B.regions.length; await Promise.all([M.linkSheets(), M.linkSheets()]); assert.equal(A.regions.length + B.regions.length, n); assert.equal(n, 4); });
await test("a deleted sheet takes its gates and World Map pin; its journal goes only if the GM wrote nothing in it", async () => { await fresh(); await M.linkSheets();
  for (const s of [A, B]) { const j = await JournalEntry.create({ name: s.name, flags: { [ID]: { sheet: s.id } }, pages: [{ name: s.name, text: { content: `<p>@UUID[Scene.${s.id}]{${s.name}}</p>${s === A ? "<p>GM notes</p>" : ""}` } }] }); await map.createEmbeddedDocuments("Note", [{ x: 0, y: 0, entryId: j.id, text: s.name, flags: { [ID]: { sheet: s.id } } }]); }
  await B.delete(); await settle(); assert.deepEqual([map.notes.map(n => n.text), game.journal.map(j => j.name), A.regions.length], [["A"], ["A"], 0]);
  await A.update({ name: "New name" }); await settle(); assert.deepEqual([map.notes[0].text, game.journal[0].name], ["New name", "New name"]); assert.match(game.journal[0].pages[0].text.content, /GM notes/); });
await test("pasted data that would move a pin asks first: keep, move or call it off", async () => { await fresh(); let answer = null, asked = null; const loud = console.error; console.error = () => {};   /* no pictures here, so no sheet can be drawn */
  const D = foundry.applications.api.DialogV2 ??= {}, was = D.wait; D.wait = async o => { asked = o.content; return answer; };
  const P = (x, known = true, extra = []) => ({ pins: [{ id: "p1", name: "A <b>pin</b>", kind: "site", known, x, y: 0 }, ...extra] }), x = () => S.world.pins.find(p => p.id === "p1").x;
  S.world.pins = P(2).pins; const go = async (a, d) => { answer = a; asked = null; return M.applyPasted(d).catch(e => { if (!/Image is not defined|draw|picture|canvas|survey/i.test(e.message)) throw e; return "saved"; }); };
  assert.equal(await go("cancel", P(5)), null); assert.equal(x(), 2); assert.equal(await go(null, P(5)), null); assert.equal(x(), 2); assert.match(asked, /3\.0 miles/); assert.ok(!asked.includes("<b>pin"), "the name is shown as text");
  await go("keep", P(5, false, [{ id: "p2", name: "New", kind: "site", x: 1, y: 1 }])); assert.equal(x(), 2); assert.equal(S.world.pins[0].known, false); assert.equal(S.world.pins.length, 2);
  await go("move", P(5)); assert.equal(x(), 5); await go("cancel", P(5.001, false)); assert.equal(asked, null, "nothing moves: no question"); D.wait = was; console.error = loud; });
await test("damaged pasted data is refused and nothing is saved", async () => { await fresh(); const was = JSON.stringify(S.world); for (const bad of [{ paint: "5" }, { pins: "x" }, { seed: null }, { seed: 1.5 }, {}, [], null, { pins: [], paint: "3:" }]) await assert.rejects(async () => M.applySheet(bad)); assert.equal(JSON.stringify(S.world), was); });
await test("a sheet that fails to draw is taken away again", async () => { await fresh(); foundry.grid.HexagonalGrid = class { getVertices() { return [{ x: 2000, y: 2000 }, { x: 2100, y: 2100 }]; } getCenterPoint() { return { x: 2050, y: 2050 }; } }; const n = game.scenes.length; let made = null; globalThis.Scene = { create: async d => { made = new Scene(d); game.scenes.push(made); return made; } }; globalThis.Image = class { async decode() { throw new Error("no survey picture"); } };
  await assert.rejects(M.createSheet({ hexes: [{ i: 1, j: 1 }], name: "New" }), /survey picture/); assert.ok(made); assert.equal(game.scenes.length, n); });
console.log(`party: ${ran - failed} of ${ran} passed`); process.exit(failed ? 1 : 0);
