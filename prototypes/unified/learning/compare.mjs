import assert from "node:assert/strict";
import {readFileSync,writeFileSync} from "node:fs";
import {loadWebSolver} from "../../../tools/load_web_solver.mjs";
import {makeUnifiedRequest,renderCandidates} from "../../../src/solver/unifiedClient.js";
import {solveUnified} from "../../../src/solver/unifiedSearch.js";
import {fixtures,config,verified,best} from "../routes/fixtures.mjs";
import {compare} from "../solver.mjs";

const v3=process.argv.includes("--v3");
const dir = v3?"reports/unified-learning-v3/":"reports/unified-learning/";
const web = await loadWebSolver();
import {mkdirSync} from "node:fs";
import {createHash} from "node:crypto";
import {guidance,loadModel} from "./guide.mjs";
mkdirSync(dir,{recursive:true});
const bytes=readFileSync(v3?"training_runs/unified_v3/best.onnx":"training_runs/unified_v2/best.onnx");
const hash=createHash("sha256").update(bytes).digest("hex");
writeFileSync(dir+"bench.onnx",bytes);
const model=await loadModel(dir+"bench.onnx");
const rows=[];
async function solve({options:o},session) {
  const q=makeUnifiedRequest(o.board,{...config,hardStepLimit:o.maxSteps,searchSeed:o.searchSeed},
    {...o,priority:"combo"});
  const start=performance.now();
  const hint=await guidance({...q.options,board:q.board},session);
  let calls=0;
  const result=solveUnified(q,null,hint?(a,b)=>{calls++;return hint(a,b)}:undefined);
  if(session)assert.ok(calls>0);
  const ms=Math.round(performance.now()-start);
  assert.ok(result.nodes<=config.maxNodes && result.extraNodes===0);
  const list=verified(o,renderCandidates(q,result,web.evaluateBoard),true);
  assert.deepEqual(best(list),list[0]);
  return {list,calls,ms,nodes:result.nodes};
}
await solve(fixtures[0],null);
await solve(fixtures[0],model);
for(const f of fixtures){
  const reverse=(Math.floor(rows.length/2)+rows.length)%2;
  const first=await solve(f,reverse?model:null);
  const second=await solve(f,reverse?null:model);
  const {list,ms,nodes,calls}=reverse?first:second;
  const old=reverse?second:first;
  const before=old.list;
  const a=best(before), b=best(list);
  const pairs=[];
  for(const s of list) {
    const peer=best(before.filter(v=>v.signature===s.signature));
    if(peer && peer.rank.slice(0,-1).every((n,i)=>s.rank[i]===n)) pairs.push([peer.steps,s.steps]);
  }
  rows.push({key:f.key,digest:f.digest,limit:f.options.maxSteps,old:a,current:b,
    win:Math.sign(compare(a,b)),pairs,calls,offList:before,ms,nodes,oldMs:old.ms,top10:list});
  console.log(rows.length,f.key,ms);
}
const lines=["# 共通反推同盤測試","",
"35 張盤面、38 組設定。固定種子、消除優先、每次上限 50,000 節點、關閉額外最短驗證。沿用原案例斜轉禁止或不限。依符石需求、盾、首消目標、總 Combo、步數比較首位，逐條重播 Top 10。交替執行順序，各測一次，計時包含 WASM 推論，不含載入及重播。","",
"模型 SHA256 "+hash,""];
const mean=xs=>(xs.reduce((a,b)=>a+b,0)/xs.length).toFixed(2);
const show=s=>s.signature.replace("|","+")+" · "+s.steps+(s.success?" ✓":"");
for(const cap of [30,80]){
  const cases=rows.filter(r=>r.limit===cap), pairs=cases.flatMap(r=>r.pairs);
  const count=fn=>cases.filter(fn).length;
  const summary={cap,old:count(r=>r.old.success),current:count(r=>r.current.success),
    wins:[1,0,-1].map(n=>count(r=>r.win===n)),combos:["old","current"].map(k=>mean(cases.map(r=>r[k].combos))),pairs:pairs.length,
    steps:[0,1].map(i=>mean(pairs.map(p=>p[i]))),ms:["oldMs","ms"].map(k=>mean(cases.map(r=>r[k])))};
  console.log(summary);
  lines.push("## "+cap+" 步","",
    "全部達成由 "+summary.old+" 組變成 "+summary.current+" 組。有模型勝 / 平 / 負為 "+summary.wins.join(" / ")+"。",
    "高優先條件及首消、疊消相同的 "+pairs.length+" 對分組，平均步數由 "+summary.steps.join(" 變成 ")+"。首位平均總 Combo 由 "+summary.combos.join(" 變成 ")+"。平均耗時由 "+summary.ms.join(" 變成 ")+" 毫秒。","",
    "✓ 表示全部達成。數字為首消＋疊消 · 步數。","",
    "| 案例 | 無模型 | 有模型 | 勝負 |","|---|---|---|---|",
    ...cases.map(r=>"| "+[r.key,show(r.old),show(r.current),["負","平","勝"][1+r.win]].join(" | ")+" |"),"");
}
writeFileSync(dir+"comparison.json",JSON.stringify(rows));
writeFileSync(dir+"comparison.md",lines.join("\n"));
