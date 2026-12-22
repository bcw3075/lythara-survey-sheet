/* Exploration carried between sheets, in headless Chromium with a stand-in for Foundry's fog records: node tools/test/explore.js
   A disc of one mile (3.14 square miles) is carried round two sheets and a World Map six times. It must arrive, and it must not grow. */
const { chromium } = require("playwright"), path = require("path"), fs = require("fs"), http = require("http");
const PAGE = `<!doctype html><script type="module">
const S={explored:{version:1,chunks:{},harvested:{}},survey:{sceneId:"map",pxPerMile:12,originScene:{x:2000.4,y:2000.7}}};const clone=o=>structuredClone(o);
let docs=[],n=0;const users=[{id:"p1",isGM:false}];users.get=i=>users.find(u=>u.id===i);
globalThis.game={settings:{get:(i,k)=>clone(S[k]),set:async(i,k,v)=>S[k]=clone(v)},users,collections:{get:()=>({has:()=>true,set(){}})},scenes:[]};
class FE{constructor(d){Object.assign(this,d);this.id="f"+n++}async update(d){Object.assign(this,d)}static async create(d){const x=new FE(d);docs.push(x);return x}static database={get:async(c,{query})=>docs.filter(d=>d.scene===query.scene)}}
globalThis.foundry={documents:{FogExploration:FE}};globalThis.canvas={};
const sc=(id,w,h,frame)=>({id,name:id,dimensions:{sceneRect:{x:0,y:0,width:w,height:h}},getFlag:()=>frame?{frame}:undefined,levels:{contents:[{id:"l"}]}});
const A=sc("A",46*150,46*150,{x0:-23,x1:23,y0:-23,y1:23}),B=sc("B",56*150,46*150,{x0:-19.875,x1:36.125,y0:-23,y1:23}),M=sc("map",4000,4000);game.scenes=[A,B,M];
const X=await import("/scripts/explore.mjs");
const cv=document.createElement("canvas");cv.width=cv.height=2048;const c=cv.getContext("2d");c.fillStyle="#000";c.fillRect(0,0,2048,2048);c.fillStyle="#fff";c.beginPath();c.arc(1024,1024,2048/46*1,0,7);c.fill();
docs.push(new FE({scene:"A",user:"p1",explored:cv.toDataURL(),timestamp:1}));
const out=[];for(let k=0;k<6;k++){await X.syncExploration();out.push(X.exploredArea());/* each player looks at each scene again: core re-saves the record */for(const d of docs)d.timestamp=Date.now()+1e6*(k+1)}
window.out=out;window.fin=true;
</script>`;
(async () => {
  const srv = http.createServer((q, r) => { const u = q.url.split("?")[0]; r.setHeader("content-type", u === "/" ? "text/html" : "text/javascript"); r.end(u === "/" ? PAGE : fs.readFileSync(path.join(__dirname, "../..", path.normalize(u)))); }).listen(8791);
  const b = await chromium.launch(), p = await b.newPage(); p.on("pageerror", e => console.log("ERR", e.message));
  await p.goto("http://localhost:8791/"); await p.waitForFunction(() => window.fin, null, { timeout: 50000 }); const a = await p.evaluate(() => out); await b.close(); srv.close();
  const ok = a[0] > 2.9 && a[0] < 3.4 && a[5] < 3.4 && a[5] === a[2]; console.log(ok ? "PASS" : "FAIL", "explored square miles after each carry:", a.join(", ")); process.exit(ok ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
