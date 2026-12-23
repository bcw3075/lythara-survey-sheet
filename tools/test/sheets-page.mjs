/* The browser side of sheets.mjs: a stand-in for Foundry with its own window, uploads, notices and flags, and a made-up survey of 240 by 240 miles. */
import * as SI from "./standin.mjs"; import { WORLD } from "./world.mjs"; import { surveyToPng } from "/scripts/survey.mjs";
const {S,ID,Scene,sheet,log,tick,fire}=SI; export {S,ID,Scene,sheet,log,tick,fire};
export const notes=[]; const note=k=>(t,o)=>{const n={k,t,o,pct:null,update(c){Object.assign(n,c)}};notes.push(n);return n};
ui.notifications={info:note("info"),warn:note("warn"),error:note("error"),remove(n){n.removed=true}}; ui.controls={tool:null,activate(){}};
export const F={refuse:()=>false,uploads:[],uploadDelay:0};
foundry.applications.apps.FilePicker.implementation={async createDirectory(){throw new Error("exists")},async upload(s,d,f){await tick(5+F.uploadDelay);F.uploads.push(f.name);if(F.refuse(f.name))return false;const p="/"+d+"/"+f.name;await fetch(p,{method:"PUT",body:f});return{path:p}}};
/* Foundry merges objects on setFlag, and refuses writes to a deleted scene */
const mg=(a,b)=>{for(const k in b){if(b[k]&&typeof b[k]==="object"&&!Array.isArray(b[k])&&a[k]&&typeof a[k]==="object"&&!Array.isArray(a[k]))mg(a[k],b[k]);else a[k]=b[k]}return a};
const alive=s=>{if(!game.scenes.includes(s))throw new Error(`Scene ${s.id} does not exist!`)};
Scene.prototype.setFlag=async function(s,k,v){await tick(3);alive(this);v=JSON.parse(JSON.stringify(v));const o=this.flags[s]??={};const old=o[k]?JSON.parse(JSON.stringify(o[k])):null;o[k]=old&&typeof v==="object"?mg(old,v):v;fire("updateScene",this,{flags:{[s]:{[k]:v}}},{},"gm")};
export const lev=s=>{const L={background:{src:null},toObject(){return{background:{...L.background}}},async update(c){await tick(3);alive(s);if(L.fail)throw new Error(L.fail);Object.assign(L.background,c.background)}};s.levels={contents:[L]};return s};
Scene.create=async d=>{await tick();const s=lev(new Scene(d));game.scenes.push(s);return s};
/* a small ApplicationV2 */
foundry.applications.instances=new Map();
foundry.applications.api.ApplicationV2=class{constructor(){this.position={...this.constructor.DEFAULT_OPTIONS.position,left:100,top:100};this.renders=0}
 async render(o={}){if(!this.rendered&&!o.force)return this;const r=await this._renderHTML({},o);if(!this.element){this.element=document.createElement("div");this.element.style.width="480px";this.element.className=this.constructor.DEFAULT_OPTIONS.classes.join(" ");this.element.innerHTML='<header class="window-header"></header><section class="window-content"></section>';document.body.append(this.element)}
 this._replaceHTML(r,this.element.querySelector(".window-content"),o);this.rendered=true;this.hasFrame=true;foundry.applications.instances.set(this.constructor.DEFAULT_OPTIONS.id,this);this.renders++;if(o.position)this.setPosition(o.position);return this}
 setPosition(p={}){Object.assign(this.position,p);this._onPosition(this.position);return this.position}_onPosition(){}async _preClose(){}async close(){await this._preClose({});this.element.remove();this.element=null;this.rendered=false;foundry.applications.instances.delete(this.constructor.DEFAULT_OPTIONS.id)}
 changeTab(t,g){this.tabGroups[g]=t}};
const old=game.settings.get;S.panelPos={};S.explored={version:1,chunks:{},harvested:{}};S.sheetNav=false;
export const N=240; const cells=new Uint8Array(N*N),sea=new Uint8Array(N*N),mass=new Uint8Array(N*N);
for(let j=0;j<N;j++)for(let i=0;i<N;i++){const k=j*N+i,ocean=i>N-20;cells[k]=ocean?2<<4:(((i>>4)+(j>>4))%3?0<<4|8:1<<4|1);sea[k]=ocean?0:Math.min(255,N-20-i+1)}
export async function world(o={}){notes.length=0;log.length=0;F.uploads.length=0;F.refuse=()=>false;game.scenes.splice(0);game.journal.splice(0);game.folders.splice(0);
 const b=await surveyToPng({w:N,h:N,cells,sea,mass});await fetch("/assets/survey.png",{method:"PUT",body:b});
 const map=lev(new Scene({name:"World Map",width:4000,height:4000,grid:{type:2,size:100,sizeX:100,sizeY:100,distance:10}}));game.scenes.push(map);
 S.world={version:1,seed:4242,origin:{sceneId:map.id,x:2000,y:2000},paint:"",lines:JSON.parse(JSON.stringify(WORLD.lines)),pins:[{id:"v",name:"Vill",kind:"village",x:5.2,y:5.2},{id:"c",name:"Camp",kind:"camp",x:-5,y:5}]};
 S.survey={version:o.version??2,path:"/assets/survey.png",date:Date.now(),w:N,h:N,pxPerMile:10,sceneId:map.id,origin:{x:N/2,y:N/2},originScene:{x:2000,y:2000},grid:{}};S.streams=null;
 const A=lev(sheet("A",{x0:-10,x1:10,y0:0,y1:12})),B=lev(sheet("B",{x0:4,x1:20,y0:0,y1:12}));return{map,A,B}}

