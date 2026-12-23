import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
const [meta,...rows]=readFileSync(process.argv[2]??"prototypes/v5/round132.jsonl","utf8")
  .replace(/^\uFEFF/,"").trim().split(/\r?\n/).map(line=>JSON.parse(line));
const methods=["plain","v4","v5"],sum=(a,fn)=>a.reduce((s,r)=>s+fn(r),0);
assert.equal(rows.length,16);
assert.equal(new Set(rows.map(r=>r.id+"/"+r.maxSteps)).size,16);
for(const r of rows)for(const name of methods){
  assert.ok(r[name].verified>0&&r[name].steps<=r.maxSteps);
}
console.log("# V5 與兩種 V4 的同盤限時對照\n");
console.log(`每次 ${meta.ms} 毫秒。第 132 輪模型 SHA-256 為 \`${meta.model}\`。V5 每輪間隔 ${meta.interval} 層推論。\n`);
console.log("關閉首消目標，保留符石與盾。各組優先比較全達成，再比較總 Combo，同分取步數少者。每組各跑一次，輪換順序。包含推論，排除載入、暖機與結果重播。此表只供診斷，單次結果受背景負載影響。\n");
console.log("表內為總 Combo / 步數，星號代表部分達成。\n");
console.log("|盤面|上限|無模型 V4|第 132 輪 V4|V5|V5 推論毫秒|");
console.log("|---|---:|---:|---:|---:|---:|");
for(const r of rows){
  const cells=methods.map(k=>r[k].combos+"/"+r[k].steps+(r[k].success?"":"*"));
  console.log(`|${r.id}|${r.maxSteps}|${cells.join("|")}|${Math.round(r.v5.inferenceMs)}|`);
}
for(const cap of [30,80]){
  const list=rows.filter(r=>r.maxSteps===cap);
  assert.equal(list.length,8);
  console.log(`\n## 上限 ${cap} 步\n`);
  console.log("|引擎|達成|平均總 Combo|平均步數|平均回傳毫秒|");
  console.log("|---|---:|---:|---:|---:|");
  for(const [i,k] of methods.entries()){
    const avg=field=>(sum(list,r=>r[k][field])/list.length).toFixed(3);
    console.log(`|${["無模型 V4","第 132 輪 V4","V5"][i]}|${sum(list,r=>+r[k].success)}/8|${avg("combos")}|${avg("steps")}|${avg("elapsed")}|`);
  }
  for(const k of ["plain","v4"]){
    const duel=list.map(r=>Number(r.v5.success)-Number(r[k].success)||r.v5.combos-r[k].combos||r[k].steps-r.v5.steps);
    const equal=list.filter(r=>r.v5.success===r[k].success&&r.v5.combos===r[k].combos);
    const count=n=>duel.filter(d=>Math.sign(d)===n).length;
    const saved=sum(equal,r=>r[k].steps-r.v5.steps);
    console.log(`\nV5 對${k==="plain"?"無模型 V4":"第 132 輪 V4"} 為 ${count(1)} 勝 ${count(0)} 平 ${count(-1)} 負。條件和 Combo 相同的 ${equal.length} 組合計${saved>=0?"少走":"多走"} ${Math.abs(saved)} 步。`);
  }
}
console.log(`\n合計重播驗證 ${sum(rows,r=>sum(methods,k=>r[k].verified))} 條路徑。\n`);
