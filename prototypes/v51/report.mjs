import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {metrics} from "./weights.mjs";

const [meta,...rows]=readFileSync(process.argv[2]??"prototypes/v51/round132.jsonl","utf8")
  .replace(/^\uFEFF/,"").trim().split(/\r?\n/).map(line=>JSON.parse(line));
const engines={plain:"無模型 V4",v4:"有模型 V4",v5:"V5",v51:"V5.1"};
const sum=values=>values.reduce((a,b)=>a+b,0);
const mean=values=>sum(values)/values.length;
const keys=Object.keys(engines);
const ids=new Set(rows.map(r=>r.id));
assert.equal(ids.size,8);
assert.equal(rows.length,16);
for(const id of ids)for(const cap of [30,80]){
  const matches=rows.filter(r=>r.id===id&&r.maxSteps===cap);
  assert.equal(matches.length,1);
  for(const k of keys){
    const y=matches[0][k];
    assert.ok(y.verified>=1&&y.verified<=10&&y.steps<=cap);
    // Only compare Combo and step differences when the goals are all satisfied.
    assert.equal(y.success,true,`Partial solve in ${id}/${cap}/${k}, inspect constraint ranks before reporting`);
  }
}
const print=console.log;
print("# V5.1 同盤限時對照\n");
print(`每次限 ${meta.ms} 毫秒，起始種子 20261217，首輪 50,000 節點。四種引擎各暖機 600 毫秒，輪換執行順序。計入模型推論、搜尋與縮步，排除模型載入、額外最短證明和獨立驗證。\n`);
print("沿用 V5 的 8 組盤面，各跑 30 和 80 步。關閉首消目標，保留原符石、盾與移動限制。全部首位解均達成條件。勝負先比較總 Combo，同 Combo 再比較步數。每項只測一次，限時結果受背景負載影響。\n");
print("無模型 V4 使用 V4 核心關閉提示。Web 的純演算採用另一套搜尋。V4 有模型版、V5、V5.1 共用第 132 輪 ONNX，V5.1 另外使用下列小型模型。\n");
print(`- ONNX SHA-256 \`${meta.model}\`\n- 價值模型檔案 SHA-256 \`${meta.value}\`\n`);
for(const cap of [30,80]){
  const group=rows.filter(r=>r.maxSteps===cap);
  print(`## 上限 ${cap} 步\n`);
  print("|引擎|平均總 Combo|平均步數|平均回傳毫秒|");
  print("|---|---:|---:|---:|");
  for(const k of keys){
    const avg=f=>mean(group.map(r=>r[k][f])).toFixed(3);
    print(`|${engines[k]}|${avg("combos")}|${avg("steps")}|${avg("elapsed")}|`);
  }
  print("\n下表每格為總 Combo／步數。\n");
  print("|盤面|無模型 V4|有模型 V4|V5|V5.1|");
  print("|---|---:|---:|---:|---:|");
  for(const r of group)print(`|${r.id}|${keys.map(k=>r[k].combos+"/"+r[k].steps).join("|")}|`);
  print("\n|V5.1 對手|勝／平／負|Combo 更高／相同／更低|同 Combo 更短／同長／更長|同 Combo 合計省下步數|");
  print("|---|---:|---:|---:|---:|");
  for(const k of keys.slice(0,3)){
    const combos=group.map(r=>r.v51.combos-r[k].combos);
    const steps=group.map(r=>r[k].steps-r.v51.steps);
    const same=steps.filter((_,i)=>combos[i]===0);
    const tally=a=>[1,0,-1].map(n=>a.filter(v=>Math.sign(v)===n).length).join("／");
    print(`|${engines[k]}|${tally(combos.map((v,i)=>v||steps[i]))}|${tally(combos)}|${tally(same)}|${sum(same)}|`);
  }
  print("");
}
print(`合計重播 ${sum(rows.flatMap(r=>keys.map(k=>r[k].verified)))} 條入榜路徑。負的省步數表示同 Combo 合計走得更長。\n`);
print("## 中間盤面價值模型\n");
print(`訓練 ${metrics.train_boards} 盤共 ${metrics.train} 筆，驗證 ${metrics.valid_boards} 盤共 ${metrics.valid} 筆。標籤是繼續搜尋最多 6 步、每層保留 4 個狀態所找到的合法延伸，不代表理論最優值。\n`);
print("|驗證平均絕對誤差|固定猜訓練均值|價值模型|\n|---|---:|---:|");
["總 Combo","是否達成（0 至 1）","延伸步數"].forEach((name,i)=>{
  const scale=[10,1,6][i];
  print(`|${name}|${(metrics.mean_baseline[i]*scale).toFixed(3)}|${(metrics.mae[i]*scale).toFixed(3)}|`);
});
