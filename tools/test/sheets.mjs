/* Drawing sheets and the Survey Sheet window, in a real browser on a stand-in for Foundry: node tools/test/sheets.mjs. Needs no data, only
   Playwright. What goes wrong around a drawing: a pin dragged meanwhile, a sheet that fails or goes, an upload refused, no memory, no clipboard.
   REPO=<folder> runs it on another copy's scripts. */
import http from "node:http"; import fs from "node:fs"; import path from "node:path"; import { createRequire } from "node:module"; import { fileURLToPath } from "node:url";
const HERE = path.dirname(fileURLToPath(import.meta.url)), REPO = process.env.REPO ?? path.resolve(HERE, "../.."), kept = new Map(), TYPE = { css: "text/css", mjs: "text/javascript", html: "text/html", png: "image/png", webp: "image/webp" };
const server = http.createServer(async (q, r) => { const u = decodeURIComponent(q.url.split("?")[0]);
  if (q.method === "PUT") { const c = []; for await (const x of q) c.push(x); kept.set(u, Buffer.concat(c)); return r.end("ok"); }
  let b = kept.get(u); if (u === "/") b = "<!doctype html><link rel=stylesheet href=/styles/sheet.css><body></body>"; if (!b) try { b = fs.readFileSync(path.join(/^\/(scripts|styles)\//.test(u) ? REPO : HERE, u)); } catch { r.writeHead(404); return r.end(); }
  r.writeHead(200, { "content-type": u === "/" ? "text/html" : TYPE[u.split(".").pop()] ?? "text/plain" }); r.end(b); });
await new Promise(res => server.listen(0, res));
const { chromium } = createRequire(import.meta.url)("playwright"), browser = await chromium.launch(), page = await browser.newPage({ viewport: { width: 1600, height: 1000 } }); let failed = 0, ran = 0;
page.on("console", m => { const t = m.text(); if (/^(PASS|FAIL)/.test(t)) { ran++; failed += t.startsWith("FAIL"); console.log(t); } }); page.on("pageerror", e => { failed++; console.log("FAIL page error", e.message); });
await page.goto(`http://localhost:${server.address().port}/`);
await page.evaluate(() => import("/sheets-tests.mjs").then(m => m.default())).catch(e => { failed++; console.log("FAIL the run stopped:", e.message.slice(0, 900)); });
await browser.close(); server.close(); console.log(`sheets: ${ran - failed} of ${ran} passed`); process.exit(failed ? 1 : 0);
