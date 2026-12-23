import {names as legacy,labels,ablations} from "./trial.mjs";
import {compare} from "../unified/solver.mjs";

const sum=xs=>xs.reduce((a,b)=>a+b,0);
const mean=xs=>xs.length?(sum(xs)/xs.length).toFixed(3):"—";
const tally=xs=>[1,0,-1].map(n=>xs.filter(x=>Math.sign(x)===n).length).join("／");
function duel(a,b){
  if(!a.verified||!b.verified)return Number(a.verified>0)-Number(b.verified>0);
  return compare(b,a);
}

export function report(run){
  const names=run.v61?ablations:run.v6?["v51","v6"]:legacy,subject=names.at(-1);
  const text=[
    "# "+(run.smoke?"短測，僅驗證流程":run.v61?"V6.1 六組消融實驗":run.v6?"V6 與 V5.1 同盤效能測試":"四引擎同盤效能測試"),
    `冠軍 R${run.round}，每次限 ${run.ms} 毫秒，種子從 ${run.seed} 起每輪加一，首輪 50,000 節點。關閉首消目標，保留符石需求和盾。每個組合測 ${run.repeats??1} 次，依序輪換先後。計入推論、搜尋及縮步，排除模型載入、暖機、額外證明與獨立重播。`,
    run.v6?`V5.1 固定使用 R${run.round}。V6 使用第 ${run.v6.round} 輪已驗收候選，${run.v6.promoted?"已晉升":"未晉升"}。兩者皆使用開跑時的快照。`:
      "無模型 V4 使用相同 V4 核心並停用提示。三種模型模式共用同一份 ONNX，V5.1 另使用配對價值模型。",
    "星號代表部分達成，無解表示限時內沒有合法候選。平均 Combo 及步數只計有合法候選的盤面。",
    `起始時間 ${run.started}，完成時間 ${run.finished}。共重播驗證 ${sum(run.results.map(r=>r.verified))} 條入榜路徑。`
  ];
  if(run.v61)text.push(`V6.1 使用 R${run.v61.round} 候選（${run.v61.promoted?"已":"未"}晉升）。中間四組共用 V6 權重。每列按盤面與重複序號配對，重複測量不代表獨立盤面。`);
  for(const cap of [30,80]){
    const rows=run.results.filter(r=>r.cap===cap);
    const cases=run.boards.filter(o=>o.maxSteps===cap).flatMap(o=>Array.from({length:run.repeats??1},(_,i)=>{
      const board=Object.fromEntries(rows.filter(r=>r.id===o.id&&(r.rep??1)===i+1).map(r=>[r.name,r]));
      if(names.some(k=>!board[k]))throw Error("Incomplete comparison for "+o.id);
      return {id:o.id+(run.v61?" #"+(i+1):""),...board};
    }));
    text.push("## 上限 "+cap+" 步");
    const summary=["|引擎|全達成|無解|平均 Combo|平均步數|平均回傳毫秒|","|---|---:|---:|---:|---:|---:|"];
    for(const k of names){
      const group=cases.map(r=>r[k]),valid=group.filter(r=>r.verified);
      summary.push(`|${labels[k]}|${valid.filter(r=>r.success).length}/${group.length}|${group.length-valid.length}|${mean(valid.map(r=>r.combos))}|${mean(valid.map(r=>r.steps))}|${mean(group.map(r=>r.elapsed))}|`);
    }
    text.push(summary.join("\n"));
    const table=["|盤面|"+names.map(k=>labels[k]).join("|")+"|","|---|"+"---:|".repeat(names.length)];
    for(const r of cases)table.push("|"+r.id+"|"+names.map(k=>{
      const y=r[k];
      return y.verified?y.combos+"／"+y.steps+(y.success?"":"*"):"無解";
    }).join("|")+"|");
    text.push("每格為總 Combo／步數。",table.join("\n"));
    const pairs=[`|${labels[subject]} 對手|勝／平／負|Combo 增／同／減|同 Combo 更短／同長／更長|同 Combo 合計省步|`,"|---|---:|---:|---:|---:|"];
    for(const k of names.slice(0,-1)){
      const both=cases.filter(r=>r[subject].success&&r[k].success);
      const same=both.filter(r=>r[subject].combos===r[k].combos).map(r=>r[k].steps-r[subject].steps);
      const wins=tally(cases.map(r=>duel(r[subject],r[k])));
      pairs.push(`|${labels[k]}|${wins}|${tally(both.map(r=>r[subject].combos-r[k].combos))}|${tally(same)}|${same.length?sum(same):"—"}|`);
    }
    text.push("勝負依原始需求優先序、總 Combo、步數比較。Combo 和省步統計只計雙方全達成的盤面，負數表示多走。",pairs.join("\n"));
    if(run.v61){
      const effects=["|比較|勝／平／負|全達成 Combo 淨增|同 Combo 合計省步|","|---|---:|---:|---:|"];
      for(const [a,b] of [["swap","v51"],["v6","noTree"],["v6","fixed"],["v61","v6"]]){
        const both=cases.filter(r=>r[a].success&&r[b].success);
        const equal=both.filter(r=>r[a].combos===r[b].combos);
        effects.push(`|${labels[a]} 對 ${labels[b]}|${tally(cases.map(r=>duel(r[a],r[b])))}|${both.length?sum(both.map(r=>r[a].combos-r[b].combos)):"—"}|${equal.length?sum(equal.map(r=>r[b].steps-r[a].steps)):"—"}|`);
      }
      text.push(effects.join("\n"));
      const stages=cases.flatMap(r=>r.v61.stages??[]);
      const trace=["|V6.1 階段|執行次數|改善次數|合計毫秒|","|---|---:|---:|---:|"];
      for(const arm of new Set(stages.map(s=>s.arm))){
        const group=stages.filter(s=>s.arm===arm);
        trace.push(`|${arm}|${group.length}|${group.filter(s=>s.improved).length}|${sum(group.map(s=>s.ms)).toFixed(1)}|`);
      }
      text.push("改善指該階段取得首個合法解或提高最佳解排名。",trace.join("\n"));
    }
  }
  return text.join("\n\n")+"\n";
}
