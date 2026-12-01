// Проверка демо-режима: node tools/demo_audit.mjs — все не-игровые операции отказывают, демо пишет только в dm:*, реальный игрок не меняется
import { Game, demoStore } from "../game.js";
const m = new Map(); let badWrites = [];
const wr = (k,v)=>{ if(!String(k).startsWith("dm:")) badWrites.push(String(k)); m.set(k,v) };
const s = { get: async k => Array.isArray(k)?new Map(k.map(x=>[x,m.get(x)])):m.get(k), put: async (k,v)=>{ if (typeof k==="object"){for(const [a,b] of Object.entries(k))wr(a,b);return} wr(k,v)}, delete: async k=>{ const ks=Array.isArray(k)?k:[k]; ks.forEach(x=>{ if(!String(x).startsWith("dm:")) badWrites.push("DEL "+x); m.delete(x)}); return true}, list: async ({prefix=""}={})=>{const r=new Map();for(const [k,v] of [...m].sort())if(k.startsWith(prefix))r.set(k,v);return r} };
// реальные данные игрока 42: подарок и баланс
m.set("u:42",{name:"Real",bal:777,tick:0,inv:["stars5"],done:{},daily:0,t:1});
m.set("settings",JSON.stringify({}));
const before=JSON.stringify(m.get("u:42"));
const D=(op,d={},uid="42")=>new Game(demoStore(s),true).run(op,uid,"T",d,false).catch(e=>({err:e.message}));
// 1) все op_* методы кроме белого списка должны отказывать в демо
const names=Object.getOwnPropertyNames(Game.prototype).filter(n=>n.startsWith("op_")).map(n=>n.slice(3));
const ALLOW=new Set(["me","case","egg","upgrade","contract","crash_state","crash_bet","crash_cash","mines_bet","mines_open","mines_cash","chick_state","chick_bet","chick_step","chick_cash","plinko","dice","slots","sell","sellall"]);
let leaks=[]; for(const n of names){ if(ALLOW.has(n)) continue; const r=await D(n,{i:0,slug:"stars5",id:"42",code:"x",n:1,hash:"h",amount:99999,bet:1}); if(!r.err||!/демо/i.test(r.err)) leaks.push([n,r.err]) }
console.log("op_ всего:",names.length,"| не в белом списке:",names.length-[...names].filter(n=>ALLOW.has(n)).length,"| утечек:",leaks);
for(const pre of ["admin/stats","admin/give","admin/anything","chat_msg","nick_ok","nick_drop","remind_due","feedget","tour","online"]){const r=await D(pre,{}); if(!/демо/i.test(r.err||"")) leaks.push([pre,r.err])}
console.log("служебные/админ-операции:",leaks.length?leaks:"все отказывают");
// 2) фаззинг разрешённых операций
const rnd=n=>Math.floor(Math.random()*n); let ok=0,err=0;
for(let i=0;i<600;i++){const op=[...ALLOW][rnd(ALLOW.size)];
  const d={bet:1+rnd(50),n:[3,5,7][rnd(3)],risk:rnd(3),chance:1+rnd(94),dir:rnd(2)?"over":"under",i:rnd(25),d:rnd(4),name:"x",price:[10,50][rnd(2)],gi:undefined,slug:"stars5",target:"stars5",items:["stars5","stars5"],m:1};
  const r=await D(op,d); r.err?err++:ok++}
console.log("фаззинг: успешных",ok,"ошибок",err);
console.log("запись вне dm: →",badWrites.length?badWrites:"нет");
console.log("реальный игрок не изменён:",JSON.stringify(m.get("u:42"))===before);
const dm=m.get("dm:u:42"); console.log("демо-аккаунт: bal",dm&&dm.bal,"подарков",dm&&dm.inv.length);
