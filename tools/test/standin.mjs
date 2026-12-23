/* A small stand-in for Foundry: scenes, tokens, notes and regions whose changes take a moment and fire their hooks afterwards, as the real ones do.
   It proves this module's own logic, not Foundry's behaviour. */
const hooks={};globalThis.Hooks={on:(h,f)=>(hooks[h]??=[]).push(f),once:(h,f)=>(hooks[h]??=[]).push(f),callAll:(h,...a)=>{for(const f of hooks[h]??[])f(...a)}};
export const fire=Hooks.callAll;
let id=0;const rid=()=>"id"+(++id);export const tick=(ms=1)=>new Promise(r=>setTimeout(r,ms));export const log=[];
const clone=o=>o==null?o:JSON.parse(JSON.stringify(o));
const merge=(a,b)=>{for(const k in b){if(b[k]&&typeof b[k]==="object"&&!Array.isArray(b[k])&&a[k]&&typeof a[k]==="object")merge(a[k],b[k]);else a[k]=b[k]}return a};
class Coll extends Array{get contents(){return [...this]}get(i){return this.find(d=>d.id===i)}has(i){return !!this.get(i)}static get[Symbol.species](){return Array}}
class Doc{constructor(type,parent,data){Object.assign(this,clone(data));this.id=this._id=data._id??rid();this.type_=type;this.parent=parent;this.flags??={};this._source=this;this.width??=1;this.height??=1}
 getFlag(s,k){return this.flags[s]?.[k]}
 toObject(){const{parent,type_,id,_source,...d}=this;return clone(d)}
 async update(c,o={}){return this.parent.updateEmbeddedDocuments(this.type_,[{_id:this.id,...c}],o)}
 async createEmbeddedDocuments(){await tick();return[]}}
const KEY={Token:"tokens",Note:"notes",Region:"regions"};
export class Scene{static async updateDocuments(ups,o){await tick();for(const{_id,...c}of ups)await game.scenes.get(_id).update(c,o)}constructor(d){this.id=rid();this.flags={};this.tokens=new Coll;this.notes=new Coll;this.regions=new Coll;this.grid={size:150,sizeX:150,sizeY:150};Object.assign(this,d);this.dimensions??={sceneRect:{x:0,y:0,width:this.width,height:this.height},sceneX:0,sceneY:0,sceneWidth:this.width,sceneHeight:this.height}}
 getFlag(s,k){return this.flags[s]?.[k]}
 getEmbeddedCollection(t){return this[KEY[t]]??new Coll}
 async createEmbeddedDocuments(t,arr,o={}){await tick();const out=arr.map(d=>new Doc(t,this,d));for(const x of out){x.uuid=this.id+"."+x.id;this[KEY[t]].push(x)}for(const x of out)fire("create"+t,x,o,"gm");return out}
 async updateEmbeddedDocuments(t,arr,o={}){await tick();const hits=[];for(const{_id,...c}of arr){const d=this[KEY[t]].get(_id);if(!d)throw new Error(t+" "+_id+" does not exist");Object.assign(d,c);hits.push([d,c])}for(const[d,c]of hits)fire("update"+t,d,c,o,"gm");return hits.map(h=>h[0])}
 async delete(){const i=game.scenes.indexOf(this);if(i>=0)game.scenes.splice(i,1);log.push(`deleted ${this.name}`);fire('deleteScene',this,{},'gm')}
 async update(c,o={}){await tick();const full={};for(const k in c){foundry.utils.setProperty(this,k,c[k]);foundry.utils.setProperty(full,k,c[k])}fire('updateScene',this,full,o,'gm')}
 async deleteEmbeddedDocuments(t,ids){await tick();for(const i of ids){const k=this[KEY[t]].findIndex(d=>d.id===i);if(k<0)throw new Error(t+" "+i+" does not exist");this[KEY[t]].splice(k,1)}}
 async setFlag(s,k,v){await tick();(this.flags[s]??={})[k]=clone(v)}
 async activate(){for(const s of game.scenes)s.active=false;this.active=true;game.scenes.active=this}
 async pullUsers(u){log.push(`pull ${u.map(x=>x.name)} to ${this.name}`)}}
const store={};const gm={id:"gm",name:"GM",isGM:true,isSelf:true,active:true};export const player={id:"p1",name:"Player",isGM:false,active:true};
const users=new Coll;users.push(gm,player);users.activeGM=gm;
globalThis.CONST={REGION_VISIBILITY:{LAYER:1},TEXT_ANCHOR_POINTS:{BOTTOM:1}};
globalThis.game={user:gm,users,scenes:new Coll,actors:new Coll,folders:new Coll,journal:new Coll,modules:{get:()=>game._m??={}},settings:{register(){},get:(i,k)=>clone(store[k]),set:async(i,k,v)=>{const c=clone(v);await tick(3);store[k]=c;return c}}};
globalThis.foundry={applications:{api:{ApplicationV2:class{},DialogV2:{}},apps:{FilePicker:{implementation:{}}}},utils:{mergeObject:merge,deepClone:clone,setProperty:(o,k,v)=>{const p=k.split('.'),l=p.pop();for(const q of p)o=o[q]??={};o[l]=v},randomID:()=>rid(),getRoute:p=>p},grid:{HexagonalGrid:class{getVertices(){return[]}getCenterPoint(){return{x:0,y:0}}}}};
globalThis.canvas={ready:false,scene:null};globalThis.requestAnimationFrame=()=>{};globalThis.ui={notifications:{warn:t=>log.push("warn "+t),info(){},error(){}}};
globalThis.Folder={create:async d=>{const f={id:rid(),...d};game.folders.push(f);return f}};
globalThis.JournalEntry={create:async d=>{const j={id:rid(),...clone(d),getFlag(s,k){return this.flags[s]?.[k]},async update(c){for(const k in c)foundry.utils.setProperty(this,k,c[k])},async delete(){game.journal.splice(game.journal.indexOf(this),1)}};j.pages=Object.assign((d.pages??[]).map(p=>({...clone(p),async update(c){for(const k in c)foundry.utils.setProperty(this,k,c[k])}})),{});j.pages.contents=[...j.pages];game.journal.push(j);return j}};
export const S=store;
export const ID="lythara-survey-sheet";
export const actor=(name,type="character",members)=>{const a={id:rid(),name,type,members,testUserPermission:u=>u===player,async getTokenDocument(){return{toObject:()=>({name,actorId:a.id,width:1,height:1,x:0,y:0})}}};game.actors.push(a);return a};
export const sheet=(name,f)=>{const s=new Scene({name,width:(f.x1-f.x0)*150,height:(f.y1-f.y0)*150,flags:{[ID]:{state:{frame:f}}}});game.scenes.push(s);return s};
export const settle=()=>tick(650);

globalThis.Scene=Scene;
