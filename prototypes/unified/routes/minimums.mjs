import assert from "node:assert/strict";
import { replayPath } from "../../../tools/solver_reference.mjs";
import { makePlan } from "../plan.mjs";
import { analyze } from "../bounds.mjs";
import { fixtures, verified } from "./fixtures.mjs";

// A proof through k-1 is reusable only when the two legal path languages
// agree at all lengths below k. The fixtures differ solely in the ceiling.
export function combineProofs(results, certificates) {
  const pairs = new Map(fixtures.map(f=>[f.key,f.options]));
  const runs = new Map(results.map(r=>[r.key,r]));
  const extra = new Map(certificates.map(c=>[c.id,c]));
  return fixtures.filter(f=>f.options.maxSteps===30).map(({options:o,digest,key}) => {
    const {id} = o, other = pairs.get(id+"/80");
    assert.deepEqual({...o,maxSteps:80},other);
    const a = runs.get(key), b = runs.get(id+"/80");
    const base = {id,digest,limits:[30,80]};
    if (a.bounds.impossible) {
      for (const options of [o,other]) {
        const bounds = analyze(makePlan(options.board,options));
        assert.ok(bounds.impossible);
        assert.equal(bounds.minimumFirstBeads,a.bounds.minimumFirstBeads);
      }
      assert.ok(!a.shortest && !b.shortest && b.bounds.impossible);
      return {...base,status:"impossible",minimumFirstBeads:a.bounds.minimumFirstBeads,
        requestedFirstBeads:o.specials.find(s=>s.type==="clearCount")?.clearCount,reasons:a.bounds.reasons};
    }
    const cert = extra.get(id);
    const proof = a.shortestProven ? a.proof : cert;
    const witness = a.shortestProven ? a.shortest : cert?.witness;
    if (!witness || (!a.shortestProven && !cert.shortestProven)) return {...base,status:"unknown"};
    assert.ok(proof.exhaustedThrough >= witness.steps-1);
    if (proof.method === "reverse") for (let d=1;d<witness.steps;d++) {
      const layer = proof.layers[d-1];
      assert.ok(layer.complete && layer.depth===d && !layer.shortestProven);
    }
    const [verifiedPath] = verified(o,[witness],true);
    assert.ok(verifiedPath.success && verified(other,[witness],true)[0].success);
    assert.equal(verifiedPath.steps,witness.steps);
    for (const run of [a,b]) {
      if (run.shortest) assert.ok(run.shortest.steps>=witness.steps);
      if (run.shortestProven) assert.equal(run.shortest.steps,witness.steps);
    }
    const goal = replayPath(o.board,witness.path,o).board;
    return {...base,status:"shortest",method:proof.method ?? "breadth",exhaustedThrough:proof.exhaustedThrough,
      steps:verifiedPath.steps,combos:verifiedPath.signature.replace("|","+"),path:verifiedPath.path,
      original:o.board,goal};
  });
}

export function proofSection(rows,certs) {
  const solved = rows.filter(r=>r.status==="shortest"), contradictions = rows.filter(r=>r.status==="impossible");
  const source = {breadth:"固定預算 BFS",depth:"額外正向逐層搜尋",reverse:"額外反向搜尋"};
  const hard = solved.find(r=>r.method==="reverse");
  const extra = certs.find(c=>c.id===hard?.id);
  const lines = [
    "## 額外驗證的最短路徑，未計入上表", "",
    "這一項只求完整達成所有要求的最少步數，允許總 Combo 不同。兩個上限的盤面與條件逐項相同，每條最短解都在 30 步以內，排除更短路徑的結果可共用。每條路徑均以兩個上限分別重播。", "",
    "共 " + solved.length + " 組已排除所有更短路徑，" + contradictions.length + " 組已證明條件矛盾，" +
    (rows.length-solved.length-contradictions.length) + " 組未知。另對 " + certs.length +
    " 組加做驗證，共花 " + certs.reduce((n,c)=>n+c.ms,0) + " 毫秒。額外搜尋不會回填主比較的成功率、Top 10 或時間。", "",
  ];
  if (hard) {
    const masks = extra.layers.at(-1).masks;
    lines.push("以 `" + hard.id + "` 為例，先由條件推得 " + masks +
      " 種局部盤面，未指定的格子可為任意顏色。由目標倒推、以原盤重播，得到 " + hard.steps +
      " 步、" + hard.combos + " Combo，已排除 1 到 " + hard.exhaustedThrough + " 步。這組另計 " +
      extra.nodes + " 個節點、" + extra.ms + " 毫秒。座標採從零起算的 (row, col)。","",
      hard.path.map(p=>"("+p.join(",")+")").join(" → "), "",
      "下圖左側是原盤，右側是放手時的盤面。第一列是 row0。", "",
      "```text", ...hard.original.map((row,i)=>row.join(" ")+"       "+hard.goal[i].join(" ")), "```", "",
      "水 3 + 3、火 3 + 5、木 4、光 5，首批共 23 顆、6 組。火五顆是十字，水火各兩組。落下後再消心三顆。", "");
  }
  lines.push("混合消除規則兩例中，一消符石必消，再加上連擊相等條件所需的其他顏色，超過了首消粒數。十字盾兩例中，五顆十字之外還需要其餘組。三盾矛盾案例要求七組，其中火五顆一組，另外六組至少各三顆。", "",
    "| 案例 | 最短步數 | 首消＋疊消 | 證明方式或矛盾原因 |",
    "|---|---:|---:|---|");
  for (const r of rows) {
    const reason = r.status==="impossible" ? "首消至少 " + r.minimumFirstBeads + " 顆，指定 " + r.requestedFirstBeads + " 顆" :
      source[r.method] ?? "證明未完成";
    lines.push("| "+[r.id,r.steps ?? "—",r.combos ?? "—",reason].join(" | ")+" |");
  }
  lines.push("", "[原盤、放手盤面與最短路徑](minimums.json)　[額外搜尋逐層紀錄](certificates.json)", "");
  return lines;
}
