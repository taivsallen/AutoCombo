import assert from "node:assert/strict";
import {readFileSync,writeFileSync} from "node:fs";
import {loadWebSolver} from "./load_web_solver.mjs";
import {makeUnifiedRequest,renderCandidates} from "../src/solver/unifiedClient.js";
import {solveUnified} from "../src/solver/unifiedSearch.js";
import {fixtures,config,verified,best} from "../prototypes/unified/routes/fixtures.mjs";
import {compare} from "../prototypes/unified/solver.mjs";

const dir = "reports/unified-web/";
const web = await loadWebSolver();
const legacy = JSON.parse(readFileSync(dir+"legacy.json","utf8"));
assert.deepEqual(legacy.config,config);
const rows=[];
function solve({options:o}) {
  const q=makeUnifiedRequest(o.board,{...config,hardStepLimit:o.maxSteps,searchSeed:o.searchSeed},
    {...o,priority:"combo"});
  const start=performance.now();
  const result=solveUnified(q);
  const ms=Math.round(performance.now()-start);
  assert.ok(result.nodes<=config.maxNodes && result.extraNodes===0);
  const list=verified(o,renderCandidates(q,result,web.evaluateBoard),true);
  assert.deepEqual(best(list),list[0]);
  return {list,ms,nodes:result.nodes};
}
solve(fixtures[0]);
for(const f of fixtures) {
  const old=legacy.results.find(r=>r.key===f.key);
  assert.equal(old.digest,f.digest);
  const before=verified(f.options,old.native);
  const {list,ms,nodes}=solve(f);
  const a=best(before), b=best(list);
  const pairs=[];
  for(const s of list) {
    const peer=best(before.filter(v=>v.signature===s.signature));
    if(peer && peer.rank.slice(0,-1).every((n,i)=>s.rank[i]===n)) pairs.push([peer.steps,s.steps]);
  }
  rows.push({key:f.key,digest:f.digest,limit:f.options.maxSteps,old:a,current:b,
    win:Math.sign(compare(a,b)),pairs,ms,nodes,oldMs:old.ms,top10:list});
  console.log(rows.length,f.key,ms);
}
const lines=["# 共通反推與舊版同盤比較","",
  "沿用 35 張盤面、38 組設定，消除優先、各 50,000 節點、關閉額外最短驗證。各跑一次，節點定義不同。斜轉依原案例使用禁止或不限。對照取雙方 Top 10 經獨立重播後的合法首位，依符石需求、盾、首消目標、總 Combo、步數比較。","",
  "舊版快照來自本次重新執行的 baseline.mjs 計算，App.jsx SHA256 為 "+legacy.sha256+"。新舊都在 Node 執行，僅計搜尋核心時間。",""];
const mean=xs=>(xs.reduce((a,b)=>a+b,0)/xs.length).toFixed(2);
const show=s=>s.signature.replace("|","+")+" · "+s.steps+(s.success?" ✓":"");
for(const cap of [30,80]){
  const cases=rows.filter(r=>r.limit===cap), pairs=cases.flatMap(r=>r.pairs);
  const count=fn=>cases.filter(fn).length;
  const summary={cap,old:count(r=>r.old.success),current:count(r=>r.current.success),
    wins:[1,0,-1].map(n=>count(r=>r.win===n)),pairs:pairs.length,
    steps:[0,1].map(i=>mean(pairs.map(p=>p[i]))),ms:["oldMs","ms"].map(k=>mean(cases.map(r=>r[k])))};
  console.log(summary);
  lines.push("## "+cap+" 步","",
    "全部達成由 "+summary.old+" 組變成 "+summary.current+" 組。新版勝 / 平 / 負為 "+summary.wins.join(" / ")+"。",
    "高優先條件及首消、疊消相同的 "+pairs.length+" 對分組，平均步數由 "+summary.steps.join(" 變成 ")+"。平均耗時由 "+summary.ms.join(" 變成 ")+" 毫秒。","",
    "✓ 表示全部達成。數字為首消＋疊消 · 步數。","",
    "| 案例 | 舊版 | 共通反推 | 勝負 |","|---|---|---|---|",
    ...cases.map(r=>"| "+[r.key,show(r.old),show(r.current),["負","平","勝"][1+r.win]].join(" | ")+" |"),"");
}
writeFileSync(dir+"comparison.json",JSON.stringify(rows));
writeFileSync(dir+"comparison.md",lines.join("\n"));
