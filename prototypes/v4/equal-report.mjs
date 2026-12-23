import {readFileSync,writeFileSync} from "node:fs";
import assert from "node:assert/strict";
import {compare} from "../unified/solver.mjs";
import {makePlan} from "../unified/plan.mjs";
import {analyze} from "../unified/bounds.mjs";
import {fixtures,hash,verified,best} from "../unified/routes/fixtures.mjs";

const file=n=>new URL("./equal/"+n,import.meta.url);
const read=n=>readFileSync(file(n),"utf8");
const write=(n,s)=>writeFileSync(file(n),s);
const meta=JSON.parse(read("meta-0.json"));
assert.deepEqual(meta,JSON.parse(read("meta-1.json")));
assert.equal(hash(JSON.stringify(fixtures)),meta.fixtures);
assert.equal(hash(readFileSync(file("../results/champion.onnx"))),meta.model);
const engines=["pure","classic","v3","v4"],names={pure:"純演算",classic:"舊版",v3:"V3",v4:"V4",base:"原 V4（5 萬節點）"};
const jsonl=n=>read(n).trim().split("\n").map(JSON.parse);
const logs=[...jsonl("run-0.jsonl"),...jsonl("run-1.jsonl")];
const map=new Map(logs.map(r=>[r.id,r]));
assert.equal(logs.length,fixtures.length*4);
assert.equal(map.size,logs.length);
const fixed=jsonl("../results/v4.jsonl");
const csv=[["案例","上限","求解器","全達成","首消","疊消","總Combo","首位步數","牆鐘毫秒","完整輪數","修路嘗試"]];
let paths=0;
const cases=fixtures.map(({key,options:o,digest},i)=>{
  const b=analyze(makePlan(o.board,o));
  const row={key,cap:o.maxSteps,base:fixed[i],reason:b.impossible?"首消需求衝突，至少需要 "+b.minimumFirstBeads+" 粒。":""};
  assert.equal(row.base.key,key);
  assert.equal(row.base.digest,digest);
  for(const n of engines){
    const x=map.get(key+"/"+n);
    assert.equal(x.ms,meta.budget);
    assert.equal(x.digest,digest);
    assert.equal(x.limit,row.cap);
    assert.ok(x.latest===null||x.latest<=x.ms);
    const list=verified(o,x.list,true);
    assert.equal(list.length,new Set(list.map(y=>y.signature)).size);
    assert.deepEqual(best(list),x.top);
    assert.ok(list.length>0&&list.length<=10&&list.every(y=>y.legal&&y.steps<=row.cap));
    paths+=list.length;
    const y=x.top;
    if(n==="v4"&&x.first)assert.ok(compare(y,x.first)<=0);
    row[n]=x;
    csv.push([o.id,row.cap,names[n],+y.success,y.initialCombos,y.skyfallCombos,y.combos,y.steps,x.wall,x.passes,x.repairs]);
  }
  return row;
});
const avg=a=>a.length?a.reduce((s,x)=>s+x,0)/a.length:null;
const fmt=x=>x==null?"–":x.toFixed(2);
const same=(x,y)=>x.signature===y.signature&&x.rank.slice(0,-1).every((v,i)=>v===y.rank[i]);
const counts=a=>[1,0,-1].map(k=>a.filter(x=>Math.sign(x)===k).length);
function summarize(rows,n){
  const list=rows.map(r=>r[n]),head=list.map(r=>r.top);
  const out={n:rows.length,full:head.filter(x=>x.success).length,first:avg(head.map(x=>x.initialCombos)),
    combos:avg(head.map(x=>x.combos)),steps:avg(head.map(x=>x.steps)),
    ms:avg(list.map(r=>r.wall??r.ms)),maxWall:Math.max(...list.map(r=>r.wall??r.ms))};
  if(n==="v4")return out;
  const pairs=[],sameTop=[];
  for(const r of rows){
    const y=r.v4.top;
    if(same(y,r[n].top))sameTop.push([r[n].top.steps,y.steps]);
    for(const v of r.v4.list){
      const p=r[n].list.find(x=>same(v,x));
      if(p)pairs.push([p.steps,v.steps]);
    }
  }
  const paired=a=>({count:a.length,mean:[0,1].map(i=>avg(a.map(p=>p[i]))),shorter:counts(a.map(([x,y])=>x-y))});
  return {...out,wld:counts(rows.map(r=>compare(r[n].top,r.v4.top))),
    comboDelta:counts(rows.map(r=>r.v4.top.combos-r[n].top.combos)),
    paired:paired(pairs),sameTop:paired(sameTop),
    gain:rows.filter(r=>r.v4.top.success&&!r[n].top.success).map(r=>r.key),
    loss:rows.filter(r=>!r.v4.top.success&&r[n].top.success).map(r=>r.key)};
}
const stats={},common={};
const lines=["# V4 同盤 3 秒測試","",
  "35 張盤面、38 組設定，各跑 30 步和 80 步。共 "+logs.length+" 次，重播 "+paths+" 條入榜路徑。舊版在整理候選時另排除 "+logs.reduce((a,r)=>a+r.invalid,0)+" 條不合法路徑。","",
  "每次搜尋限 3 秒，含推論，不含載入模型、啟動 Worker 和事後重播。V3 與 V4 固定使用上一輪第 48 輪模型。到期後不再接收新解，已開始的工作收尾、舊版整理候選可能使回傳晚於 3 秒，表中列出實際平均耗時。","",
  "每個引擎先暖機，再用 5 萬節點起跑。若仍有時間，輪換較寬與短步搜尋並更換種子，保留各組最佳解。V4 另在輪間嘗試縮短與替換路徑，交替使用模型與無模型探索。兩個程序分攤盤面，輪換測試順序。背景負載會影響每次能搜尋的工作量。","",
  "消除優先，按指定符石需求、盾、首消目標、總 Combo、步數比較。另列上一輪固定節點 V4，與三秒實驗分開。5 組先天衝突的設定保留部分解。各模式每組只測一次，沒有開啟額外最短驗證。",""];
for(const cap of [30,80]){
  const rows=cases.filter(r=>r.cap===cap);
  const s=stats[cap]=Object.fromEntries([...engines,"base"].map(n=>[n,summarize(rows,n)]));
  lines.push("## 上限 "+cap+" 步","","| 引擎 | 全達成 | 平均首消 | 平均總 Combo | 首位平均步數 | 平均回傳毫秒 |","|---|---:|---:|---:|---:|---:|");
  for(const n of [...engines,"base"]){
    const v=s[n];
    lines.push("| "+[names[n],v.full+"/"+v.n,...[v.first,v.combos,v.steps,v.ms].map(fmt)].join(" | ")+" |");
  }
  lines.push("","下表以 V4 為主。配對只比較雙方 Top 10 都有、首消與疊消一致且較高優先排名相同的組。每列樣本不同，步數只能在該列內比較。","",
    "| 對手 | 勝／平／負 | 總 Combo 增／平／減 | 共同組數 | 對手 → V4 平均步數 | 步數縮短／相同／增加 |",
    "|---|---:|---:|---:|---:|---:|");
  for(const n of ["pure","classic","v3","base"]){
    const v=s[n];
    lines.push("| "+[names[n],v.wld.join("/"),v.comboDelta.join("/"),v.paired.count,v.paired.mean.map(fmt).join(" → "),v.paired.shorter.join("/")].join(" | ")+" |");
  }
  const all=[];
  for(const r of rows)for(const y of r.v4.list){
    const group=engines.map(n=>r[n].list.find(x=>same(x,y)));
    if(group.every(Boolean))all.push(group.map(x=>x.steps));
  }
  const complete=rows.filter(r=>r.v4.first);
  const sameHead=complete.filter(r=>same(r.v4.first,r.v4.top));
  common[cap]={
    count:all.length,steps:engines.map((_,i)=>avg(all.map(g=>g[i]))),
    complete:complete.length,improve:counts(complete.map(r=>compare(r.v4.first,r.v4.top))),
    sameHeadSteps:counts(sameHead.map(r=>r.v4.first.steps-r.v4.top.steps)),
    extraCombos:counts(complete.map(r=>r.v4.top.combos-r.v4.first.combos))
  };
  const c=common[cap];
  lines.push("","四引擎都有的 "+all.length+" 組可直接比較。平均步數依序為 "+
    engines.map((n,i)=>names[n]+" "+fmt(c.steps[i])).join("、")+"。",
    "","V4 有 "+c.complete+" 次跑完第一輪。在這些案例中，延續搜尋使 "+c.improve[0]+
    " 次排名提升，"+c.extraCombos[0]+" 次總 Combo 增加，"+c.sameHeadSteps[0]+" 次在相同首位分組與高優先條件下縮短路徑。");
  lines.push("","✓ 表示全達成。數字為首消＋疊消 · 步數。","",
    "| 案例 | 純演算 | 舊版 | V3 | V4 | 原 V4 |","|---|---|---|---|---|---|");
  for(const r of rows)lines.push("| "+[r.key.split("/")[0],...[...engines,"base"].map(n=>{
    const y=r[n].top;
    return y.signature.replace("|","+")+" · "+y.steps+(y.success?" ✓":"");
  })].join(" | ")+" |");
  lines.push("");
}
const cards=cases.map(r=>({id:r.key.split("/")[0],cap:r.cap,reason:r.reason,values:engines.map(n=>{
  const x=r[n],y=x.top;
  return {ms:x.wall,hit:y.success,c:y.signature.replace("|","+"),steps:y.steps,path:y.path,win:Math.sign(compare(y,r.v4.top))};
})}));
write("comparison.md",lines.join("\n"));
write("comparison.csv","\ufeff"+csv.map(r=>r.join(",")).join("\r\n"));
write("summary.json",JSON.stringify({stats,common,paths},null,2));
const template=read("../viewer.html");
write("comparison.html",template.replace("/*DATA*/",JSON.stringify({cards,stats,timed:true}).replaceAll("<","\\u003c")));
console.log("Verified",logs.length,"trials",paths,"solutions");
