import assert from "node:assert/strict";
import {readFileSync,writeFileSync} from "node:fs";
import {hash,fixtures,verified,best,config} from "../unified/routes/fixtures.mjs";
import {compare} from "../unified/solver.mjs";
import {makePlan} from "../unified/plan.mjs";
import {analyze} from "../unified/bounds.mjs";

const file=n=>new URL("./results/"+n,import.meta.url);
const read=n=>readFileSync(file(n),"utf8");
const write=(n,s)=>writeFileSync(file(n),s);
const meta=JSON.parse(read("meta.json"));
assert.equal(meta.fixtures,hash(JSON.stringify(fixtures)));
assert.equal(meta.model,hash(readFileSync(file("champion.onnx"))));
assert.deepEqual(meta.config,config);
const names={pure:"純演算",classic:"舊版",v3:"V3",v4:"V4"};
const engines=Object.keys(names);
const cases=fixtures.map(f=>{
  const o=f.options,bounds=analyze(makePlan(o.board,o));
  return {key:f.key,cap:o.maxSteps,impossible:bounds.impossible,options:o,
    lower:bounds.minimumFirstBeads,requested:o.specials.find(s=>s.type==="clearCount")?.clearCount};
});
let paths=0,invalid=0;
for(const name of engines){
  const rows=read(name+".jsonl").trim().split("\n").map(JSON.parse);
  assert.equal(rows.length,fixtures.length);
  for(const [i,row] of rows.entries()){
    const f=fixtures[i],o=f.options;
    assert.equal(f.key,row.key);
    assert.equal(f.digest,row.digest);
    assert.equal(row.limit,o.maxSteps);
    assert.ok(row.ms>0&&row.nodes<=config.maxNodes+Number(name==="classic"));
    if(name==="v4")assert.ok(row.details.guided>0);
    const list=verified(o,row.list,name!=="classic");
    assert.deepEqual(row.top,best(list));
    paths+=list.length;
    invalid+=list.filter(y=>!y.legal).length;
    assert.ok(row.top.legal&&row.top.steps<=o.maxSteps);
    cases[i][name]=row;
  }
}
const total=xs=>xs.reduce((s,x)=>s+x,0);
const avg=xs=>xs.length?total(xs)/xs.length:null;
const median=xs=>{
  const sorted=xs.slice().sort((a,b)=>a-b);
  return (sorted[Math.floor(xs.length/2)]+sorted[Math.floor((xs.length-1)/2)])/2;
};
const show=x=>x==null?"—":x.toFixed(2);
const same=(a,b)=>a.signature===b.signature&&a.rank.slice(0,-1).every((n,i)=>b.rank[i]===n);
function summary(rows,name){
  const data=rows.map(r=>r[name]),heads=data.map(x=>x.top),times=data.map(x=>x.ms);
  const out={n:rows.length,full:heads.filter(x=>x.success).length,
    ms:avg(times),median:median(times),combos:avg(heads.map(x=>x.combos)),
    first:avg(heads.map(x=>x.initialCombos)),steps:avg(heads.map(x=>x.steps)),
    nodes:avg(data.map(x=>x.nodes)),groups:avg(data.map(x=>x.list.filter(y=>y.legal).length))};
  if(name==="v4")return out;
  const pairs=[];
  for(const r of rows)for(const y of r.v4.list){
    const peer=best(r[name].list.filter(x=>x.legal&&same(y,x)));
    if(peer)pairs.push([peer.steps,y.steps]);
  }
  const results=rows.map(r=>Math.sign(compare(r[name].top,r.v4.top)));
  const diff=fn=>rows.filter(fn).map(r=>r.key);
  return {...out,wld:[1,0,-1].map(n=>results.filter(x=>x===n).length),
    speedup:total(times)/total(rows.map(r=>r.v4.ms)),
    faster:rows.filter(r=>r.v4.ms<r[name].ms).length,
    gained:diff(r=>r.v4.top.success&&!r[name].top.success),
    lost:diff(r=>!r.v4.top.success&&r[name].top.success),
    pairs:pairs.length,pairedSteps:[0,1].map(i=>avg(pairs.map(p=>p[i])))};
}
const stats={};
const lines=["# V4 獨立原型同盤測試","",
  "每種引擎測試 "+new Set(fixtures.map(f=>f.digest)).size+" 張盤面共 "+fixtures.length/2+" 組設定，各跑 30、80 步。共 "+cases.length*4+" 次計時。逐條重播 "+paths+" 條，排除 "+invalid+" 條不合法路徑。","",
  "首位依符石需求順序、盾、首消目標、總 Combo、步數排名。舊版從原生 Top 10 重新依共通規則取首位。✓ 表示全部達標。未達標的部分解仍納入統計。","",
  "每次設定上限 50,000 節點，消除優先，不加開最短證明。舊版計數方式不同，可能多記最後一個節點。V3、V4 共用第 "+JSON.parse(read("champion.json")).round+" 輪模型。計時含模型推論，不含初次載入與事後重播。每引擎先暖機一次，同盤各測一次。三個對照組交替執行，V4 另外依序執行。背景訓練仍在跑，耗時受系統負載影響。","",
  "模型 SHA-256 `"+meta.model+"`。",""];
if(invalid){
  lines.push("## 不合法候選","",
    "同一候選可能同時被兩個驗證器標記，只計一次。以下候選已排除在首位和配對比較之外。","");
  for(const r of cases)for(const n of engines)for(const y of r[n].list.filter(x=>!x.legal)){
    lines.push("- "+names[n]+" "+r.key+"，"+y.steps+" 步，"+
      (y.errors.includes("noReturn")?"從第 0 列起手後再次進入第 0 列，違反路徑規則。":y.errors.join("、")));
  }
  lines.push("");
}
lines.push("## 先天衝突","",
  "下列設定的指定首消粒數低於同時滿足其餘需求所需的下限。兩種步數都納入比較。","",
  "| 案例 | 指定首消粒數 | 至少需要 |","|---|---:|---:|",
  ...cases.filter(r=>r.cap===30&&r.impossible).map(r=>"| "+[r.key.split("/")[0],r.requested,r.lower].join(" | ")+" |"),"");
const csv=[["案例","步數上限","求解器","全部達標","首消","疊消","總 Combo","步數","毫秒","節點","完整排名向量"]];
for(const cap of [30,80]){
  const rows=cases.filter(r=>r.cap===cap);
  const s=stats[cap]=Object.fromEntries(engines.map(n=>[n,summary(rows,n)]));
  lines.push("## 上限 "+cap+" 步","",
    "其中 "+rows.filter(r=>r.impossible).length+" 組經共通條件預檢確認無法全達成。","",
    "| 引擎 | 全達成 | 平均毫秒 | 中位毫秒 | 平均首消 | 平均總 Combo | 首位平均步數 | 平均合法組數 |",
    "|---|---:|---:|---:|---:|---:|---:|---:|");
  for(const n of engines){
    const x=s[n];
    lines.push("| "+[names[n],x.full+"/"+x.n,...[x.ms,x.median,x.first,x.combos,x.steps,x.groups].map(show)].join(" | ")+" |");
  }
  lines.push("","加速比為對手總耗時除以 V4 總耗時。配對步數只計兩邊都有相同首消＋疊消、相同高優先排名的合法組別，數值越低越好。","",
    "| V4 對手 | 加速比 | V4 較快 | V4 勝／平／負 | 配對組數 | 對手步數 → V4 步數 |",
    "|---|---:|---:|---:|---:|---:|");
  for(const n of engines.slice(0,3)){
    const x=s[n];
    lines.push("| "+[names[n],show(x.speedup)+"×",x.faster+"/"+x.n,x.wld.join(" / "),x.pairs,x.pairedSteps.map(show).join(" → ")].join(" | ")+" |");
  }
  lines.push("","每格為首消＋疊消 · 步數 · 毫秒。","",
    "| 案例 | 純演算 | 舊版 | V3 | V4 | V4 對純演算 |","|---|---|---|---|---|---|");
  for(const r of rows){
    const cards=engines.map(n=>{
      const x=r[n],y=x.top;
      csv.push([r.key.split("/")[0],cap,names[n],+y.success,y.initialCombos,y.skyfallCombos,y.combos,y.steps,x.ms,x.nodes,y.rank.join(" ")]);
      return y.signature.replace("|","+")+" · "+y.steps+" · "+Math.round(x.ms)+(y.success?" ✓":"");
    });
    lines.push("| "+[r.key.split("/")[0],...cards,["負","平","勝"][1+Math.sign(compare(r.pure.top,r.v4.top))]].join(" | ")+" |");
  }
  lines.push("");
}
write("comparison.md",lines.join("\n"));
write("summary.json",JSON.stringify({stats,paths,invalid},null,2));
write("comparison.csv","\ufeff"+csv.map(r=>r.join(",")).join("\r\n"));
const cards=cases.map(r=>{
  const values=engines.map(n=>{
    const {top:y,ms,nodes}=r[n];
    return {ms,nodes,hit:y.success,c:y.signature.replace("|","+"),steps:y.steps,path:y.path,
      win:Math.sign(compare(y,r.v4.top))};
  });
  return {id:r.key.split("/")[0],cap:r.cap,values,reason:r.impossible?
    "指定首消 "+r.requested+" 粒，但至少需要 "+r.lower+" 粒。":""};
});
const template=readFileSync(new URL("./viewer.html",import.meta.url),"utf8");
write("comparison.html",template.replace("/*DATA*/",JSON.stringify({stats,cards,paths}).replaceAll("<","\\u003c")));
console.log({paths,invalid});
for(const cap of [30,80])console.table(Object.entries(stats[cap]).map(([name,r])=>({
  name,full:r.full,ms:Math.round(r.ms),combo:show(r.combos),steps:show(r.steps),
  speedup:show(r.speedup),wld:r.wld?.join("/"),paired:r.pairedSteps?.map(show).join("/")
})));
