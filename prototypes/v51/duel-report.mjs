import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
import {order} from "../unified/learning/explore.mjs";
import {fixtures,verified} from "../unified/routes/fixtures.mjs";
import {makePlan} from "../unified/plan.mjs";
import {evaluator} from "../unified/solver.mjs";

const load=p=>JSON.parse(readFileSync(p,"utf8"));
const test=load(process.argv[2]), gate=load(process.argv[3]);
assert.equal(test.meta.mode,"compare");
assert.equal(gate.meta.mode,"gate");
assert.deepEqual(test.meta.models,gate.meta.models);
assert.equal(test.meta.ms,gate.meta.ms);
assert.ok(!test.meta.ids.some(id=>gate.meta.ids.includes(id)));
const {champion,candidate}=test.meta.models;
const sum=a=>a.reduce((x,y)=>x+y,0);
const mean=a=>(sum(a)/a.length).toFixed(3);
const tally=a=>[1,0,-1].map(v=>a.filter(x=>Math.sign(x)===v).length).join("／");
const print=console.log;
print(`# V5.1 第 ${champion.round} 輪冠軍與第 ${candidate.round} 輪候選\n`);
print(`兩組都使用 V5.1，同一盤使用相同優先序、步數上限和種子 20261217。每次 ${test.meta.ms} 毫秒，含模型推論、搜尋與縮步，排除載入、暖機、獨立重播和額外最短證明。各版本暖機 600 毫秒，逐盤輪換順序。每個組合跑一次，時間波動可能影響結果。\n`);
print("前後比較沿用前次八組盤面並關閉目標首消。另八組晉升盤保留指定首消與最大化 Combo 兩種模式。表中為總 Combo／步數，星號表示部分達成。\n");
for(const {meta,rows} of [test,gate]){
  const match=meta.mode==="compare";
  const names=match?["champion","candidate"]:["pure","champion","candidate"];
  const label={pure:"無模型 V4",champion:"訓練前",candidate:"訓練後"};
  assert.equal(rows.length,16);
  print(match?"## 獨立前後對照\n":"## 晉升對戰\n");
  for(const r of rows){
    const options={...fixtures.find(f=>f.options.id===r.id).options,maxSteps:r.cap,
      initTargetCombo:r.target,priority:r.target==null?"combo":"steps"};
    const check=evaluator(makePlan(options.board,options));
    for(const k of names){
      const y=r[k],replay=check.verify(y.path.map(([r,c])=>({r,c})));
      verified(options,[replay],true);
      for(const key of ["rank","combos","steps","success","target","initialCombos"])assert.deepEqual(y[key],replay[key]);
    }
  }
  for(const cap of [30,80]){
    const g=rows.filter(r=>r.cap===cap);
    assert.equal(new Set(g.map(r=>r.id)).size,8);
    print(`### 上限 ${cap} 步\n`);
    print("|盤面|首消目標|"+names.map(k=>label[k]).join("|")+"|");
    print("|---|---:|"+"---:|".repeat(names.length));
    for(const r of g)print(`|${r.id}|${r.target??"關"}|`+names.map(k=>r[k].combos+"/"+r[k].steps+(r[k].success?"":"*")).join("|")+"|");
    print("\n|版本|全達成|平均 Combo|平均步數|平均回傳毫秒|\n|---|---:|---:|---:|---:|");
    for(const k of names){
      const avg=f=>mean(g.map(r=>r[k][f]));
      print(`|${label[k]}|${g.filter(r=>r[k].success).length}/8|${avg("combos")}|${avg("steps")}|${avg("elapsed")}|`);
    }
    for(const k of names.slice(0,-1)){
      const diffs=g.map(r=>order({priority:r.target==null?"combo":"steps",initTargetCombo:r.target},r[k],r.candidate));
      const solved=g.filter(r=>r[k].success&&r.candidate.success);
      const combos=solved.filter(r=>r.target==null).map(r=>r.candidate.combos-r[k].combos);
      const same=solved.filter(r=>r[k].combos===r.candidate.combos).map(r=>r[k].steps-r.candidate.steps);
      print(`\n訓練後對${label[k]}勝／平／負為 ${tally(diffs)}。雙方全達成且關閉首消的 Combo 增／平／減為 ${tally(combos)}。全達成且同 Combo 的 ${same.length} 盤，步數縮短／持平／增加為 ${tally(same)}，合計${sum(same)>=0?"少":"多"}走 ${Math.abs(sum(same))} 步。\n`);
    }
  }
  print(`共驗證 ${sum(rows.flatMap(r=>names.map(k=>r[k].verified)))} 條入榜路徑。\n`);
}
