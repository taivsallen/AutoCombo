import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { best, shortest, config, hash, fixtures, local } from "./fixtures.mjs";
import { compare } from "../solver.mjs";
import { combineProofs, proofSection } from "./minimums.mjs";

const read = name => JSON.parse(readFileSync(local(name),"utf8"));
const web = read("web-results.json"), prototype = read("prototype-results.json");
assert.equal(web.sha256, hash(readFileSync("src/App.jsx")));
assert.equal(web.config.maxNodes, prototype.config.maxNodes);
assert.equal(fixtures.length, web.results.length);
assert.equal(fixtures.length, prototype.results.length);
const round = v => Math.round(v*100)/100;
const quantile = (a,p) => a.length ? a.slice().sort((l,r) => l-r)[Math.ceil(a.length*p)-1] : null;
const mean = a => a.length ? round(a.reduce((s,n) => s+n,0)/a.length) : null;
const result = (a,b) => !a?.legal ? (b?.legal ? -1 : 0) : !b?.legal ? 1 : -Math.sign(compare(a,b));
const same = (a,b) => !!a && !!b && a.signature === b.signature && a.rank.slice(0,-1).every((v,i) => b.rank[i] === v);
const brief = sol => sol?.legal ? { key: sol.signature.replace("|","+"), steps: sol.steps, success: sol.success } : null;
const rows = fixtures.map(({key, options, digest},i) => {
  const w = web.results[i], p = prototype.results[i];
  for (const run of [w,p]) {
    assert.equal(run.key,key);
    assert.equal(run.digest,digest);
  }
  const baseline = best(w.native);
  const fast = shortest(w.native);
  const firstDiff = p.best && baseline ? p.best.rank.findIndex((n,i) => n !== baseline.rank[i]) : -1;
  const deciding = firstDiff<0 ? null : firstDiff===p.best.rank.length-1 ? "steps" :
    firstDiff===p.best.rank.length-2 ? "combos" : "goals";
  const sameGroups = [];
  for (const sol of p.top10) {
    const peer = best(w.native.filter(s => s.signature === sol.signature));
    if (same(sol,peer)) sameGroups.push({ key: sol.signature, web: peer.steps, prototype: sol.steps });
  }
  return {
    id: options.id, maxSteps: options.maxSteps, digest, web: brief(baseline), webNative: brief(w.native[0]),
    prototype: brief(p.best), ranked: result(p.best,baseline), native: result(p.best,w.native[0]),
    deciding, webShortestReturned: brief(fast), prototypeShortestReturned: brief(shortest(p.top10)),
    prototypeShortest: brief(p.shortest),
    shortestProven: p.shortestProven, optimalRankProven: p.optimalRankProven, sameGroups,
    matchedTop: same(p.best,baseline) ? baseline.steps-p.best.steps : null,
    shortestDelta: p.shortest && fast ? fast.steps - p.shortest.steps : null,
    generated: p.targets.qualified, selected: p.targets.boards.length,
    targetStatus: p.exact.status, targetSteps: p.exact.reached?.steps ?? null,
    outcome: p.outcome, webMs: w.ms, prototypeMs: p.ms, webNodes: w.nodes, prototypeNodes: p.nodes,
    beamDepth: p.beam.depth, illegalWeb: w.native.filter(s => !s.legal).length,
    mismatchWeb: w.native.filter(s => s.legal && s.errors.length).length,
  };
});
const counts = values => ({ better: values.filter(v=>v>0).length, tied: values.filter(v=>v===0).length, worse: values.filter(v=>v<0).length });
function summary(rows) {
  const n = fn => rows.filter(fn).length;
  const groups = rows.flatMap(r => r.sameGroups);
  const paired = rows.filter(r => r.shortestDelta != null);
  const times = field => ({ p50: quantile(rows.map(r=>r[field]),0.5), p95: quantile(rows.map(r=>r[field]),0.95) });
  return {
    cases: rows.length, native: counts(rows.map(r => r.native)), reranked: counts(rows.map(r => r.ranked)),
    decisions: Object.fromEntries(["goals","combos","steps"].map(field=>
      [field,counts(rows.filter(r=>r.deciding===field).map(r=>r.ranked))])),
    successWeb: n(r=>r.web?.success), successPrototype: n(r=>r.prototype?.success),
    impossible: n(r=>r.outcome==="impossible"), unknown: n(r=>r.outcome==="unknown"),
    generated: n(r=>r.selected>0), reached: n(r=>r.targetStatus==="shortest-to-set"),
    shortestProven: n(r=>r.shortestProven), rankProven: n(r=>r.optimalRankProven),
    matchedTop: counts(rows.filter(r=>r.matchedTop!=null).map(r=>r.matchedTop)),
    matchedGroups: { pairs: groups.length, ...counts(groups.map(g=>g.web-g.prototype)),
      webMean: mean(groups.map(g=>g.web)), prototypeMean: mean(groups.map(g=>g.prototype)) },
    shortestReturned: { pairs: paired.length, ...counts(paired.map(r=>r.shortestDelta)),
      webMean: mean(paired.map(r=>r.webShortestReturned.steps)), prototypeMean: mean(paired.map(r=>r.prototypeShortest.steps)) },
    illegalWeb: rows.reduce((n,r)=>n+r.illegalWeb,0), mismatchWeb: rows.reduce((n,r)=>n+r.mismatchWeb,0),
    webOverCap: n(r=>r.webNodes>config.maxNodes), webMaxNodes: Math.max(...rows.map(r=>r.webNodes)),
    reachedBeamDepth: n(r=>r.beamDepth >= r.maxSteps), webTime: times("webMs"), prototypeTime: times("prototypeMs"),
  };
}

const settings = [30,80];
const limits = Object.fromEntries(settings.map(d=>[d,summary(rows.filter(r=>r.maxSteps===d))]));
const change = settings.map(limit => prototype.results.filter(r=>r.key.endsWith("/"+limit)));
const stepChange = counts(change[1].map((item,i) => {
  assert.equal(item.digest,change[0][i].digest);
  return result(item.best,change[0][i].best);
}));
const certs = read("certificates.json");
const minimums = combineProofs(prototype.results,certs);
const coverage = settings.map(limit=>{
  const known = minimums.filter(m=>m.status==="shortest");
  const runs = known.map(m=>({m,r:rows.find(r=>r.id===m.id && r.maxSteps===limit)}));
  const hits = pick => runs.filter(({r,m}) => {
    const n = pick(r);
    if (n!=null) assert.ok(n>=m.steps,m.id);
    return n===m.steps;
  }).length;
  return {limit, proven:known.length, webPool:hits(r=>r.webShortestReturned?.steps),
    prototypePool:hits(r=>r.prototypeShortestReturned?.steps), targetOnly:hits(r=>r.targetSteps)};
});
writeFileSync(local("minimums.json"), JSON.stringify(minimums,null,2)+"\n");
const data = { limits, stepChange, coverage, rows };
writeFileSync(local("summary.json"),JSON.stringify(data,null,2)+"\n");
console.log(JSON.stringify(limits,null,2), "80 vs 30",stepChange);
const triplet = t => [t.better,t.tied,t.worse].join(" / ");
const show = s => s ? s.key + " · " + s.steps + (s.success ? " ✓" : "") : "—";
const timing = t => [t.p50,t.p95].join(" / ");
const split = d => [d.better,d.worse].join(" / ");
const lines = [
  "# 從共通條件反推目標盤面，再找拖曳路徑", "",
  "同一批 " + minimums.length + " 組盤面與需求（" + new Set(minimums.map(r=>r.digest)).size + " 張不同盤面）各跑 30、80 步上限。第一名按符石需求順序、解盾、首消目標、總 Combo、步數比較。✓ 表示所有需求皆通過。", "",
  "## 固定預算比較，每次設定 " + config.maxNodes + " 節點", "",
  "| 上限 | Web 全達成 | 原型全達成 | 原型對 Web 原生首位 勝 / 平 / 負 | 對 Web 重排後 勝 / 平 / 負 | 最短已證明 | 最高順位已證明 |",
  "|---|---:|---:|---:|---:|---:|---:|",
  ...settings.map(d=>{ const s=limits[d]; return `| ${d} | ${s.successWeb} | ${s.successPrototype} | ${triplet(s.native)} | ${triplet(s.reranked)} | ${s.shortestProven} | ${s.rankProven} |`; }),
  "", "80 步相對同盤的 30 步結果，原型依嚴格順位的勝 / 平 / 負為 " + triplet(stepChange) +
    "。兩次各有固定節點預算，較寬鬆的步數上限會改變每層保留的候選數，未必保留短版的每個解。", "",
  "將每次勝負歸給第一個分出高下的條件。只有前面條件都相同，才由步數決定勝負。", "",
  "| 上限 | 符石、盾或目標 勝 / 負 | 總 Combo 勝 / 負 | 步數 勝 / 負 |",
  "|---|---:|---:|---:|",
  ...settings.map(d=>{const s=limits[d].decisions;return "| " + [d,split(s.goals),split(s.combos),split(s.steps)].join(" | ") + " |";}),
  "", "80 步落後的案例為 " + rows.filter(r=>r.maxSteps===80 && r.ranked<0).map(r=>r.id).join("、") + "。", "",
  "## 反推與路徑驗證", "",
  "| 上限 | 全需求預檢矛盾 | 產生合格盤面 | A* 走到所選盤面 | 全需求仍未知 | Beam 達步數上限 | Web 非法 / 回報錯誤 |",
  "|---|---:|---:|---:|---:|---:|---:|",
  ...settings.map(d=>{const s=limits[d];return `| ${d} | ${s.impossible} | ${s.generated} | ${s.reached} | ${s.unknown} | ${s.reachedBeamDepth} | ${s.illegalWeb} / ${s.mismatchWeb} |`;}),
  "", "產生合格盤面指放手後能滿足消除條件，尚未證明可達。A* 證明的是所選盤面集合中最短的可行路徑。其餘路徑還可能由廣度優先搜尋或 Beam 找到。全需求最短證明另由廣度優先逐層排除更短路徑。只有同時達到 Combo 上界並證明步數最短時，這裡才標記最高順位已證明。", "",
  "## 步數怎麼比", "",
  "同品質配對只比較首消、疊消和高優先條件完全相同的 Top 10 分組。第二種比較取 Web 回傳池裡的最短全需求解與原型搜尋期間另存的最短全需求解，兩者總 Combo 可能不同。Web 沒有另行搜尋這個目標，不能從此推論 Web 全部內部候選的最短步數。", "",
  "| 上限 | 比較方式 | 配對數 | Web 平均步數 | 原型平均步數 | 原型較短 / 相同 / 較長 |",
  "|---|---|---:|---:|---:|---:|",
  ...settings.flatMap(d=>[["同品質分組",limits[d].matchedGroups],["只求全達成",limits[d].shortestReturned]].map(([name,g])=>
    `| ${d} | ${name} | ${g.pairs} | ${g.webMean} | ${g.prototypeMean} | ${triplet(g)} |`)),
  "", "## 執行成本", "",
  "| 上限 | Web p50 / p95 毫秒 | 原型 p50 / p95 毫秒 | Web 超出節點額度的案例 |",
  "|---|---:|---:|---:|",
  ...settings.map(d=>{ const s=limits[d];return `| ${d} | ${timing(s.webTime)} | ${timing(s.prototypeTime)} | ${s.webOverCap}，最高 ${s.webMaxNodes} |`; }),
  "", "採用上次 [短路徑輸入](../comparison.json)，只替換步數上限。以 Node " + web.node +
  " 獨立暖機後各跑一次，案例交替先跑 30 或 80 步。Web 透過原有載入工具讀取本機 src/App.jsx，SHA256 為 " + web.sha256 +
  "。模式 free / combo，beamWidth 440，沿用上次離線參數，未限時。兩邊設定節點上限 " + config.maxNodes +
  "。Web 以既有 nodesExpanded 計，停止判斷用大於上限。原型另計目標提案、搜尋轉移、終點補路及縮步嘗試。兩者單位不同，耗時也會受系統負載影響。計時含原型目標生成，不含外部重播、讀檔或瀏覽器畫面。", "",
  "對照採 Web 的 topCombos。原生首位保留其順序，重排欄採實際重播結果，捨棄不合法路徑，依共通條件重排。回報錯誤為路徑可走但聲稱的消除內容與重播不符。各條路徑與選定目標另以獨立驗證器檢查。", "",
  "[逐例指標](summary.json)　[Web 路徑](web-results.json)　[原型盤面與路徑](prototype-results.json)", "",
  ...proofSection(minimums,certs),
  "## 回頭檢查固定預算有沒有找到最短解", "",
  "只看已知最短步數的案例，檢查固定預算實際產出的合法全達成路徑。兩邊都只取 Top 10 池。找到最短解與當場證明最短是兩件事。", "",
  "| 上限 | 已知最短 | Web Top 10 包含最短 | 原型 Top 10 包含最短 | 只靠反推盤面 A* 即達最短 |",
  "|---|---:|---:|---:|---:|",
  ...coverage.map(s=>"| " + [s.limit,s.proven,s.webPool,s.prototypePool,s.targetOnly].join(" | ") + " |"),
  "", "例如 no_diagonal-2 到選定盤面至少要 17 步，換一個也符合條件的盤面只需 9 步。固定少數完整盤面可能漏掉更近的解。保留未指定的格子，能讓更多路徑滿足相同目標。", "",
];
for (const d of settings) {
  lines.push("## 固定預算，" + d + " 步上限", "", "品質欄為首消＋疊消 · 步數。全達成最短欄的 ★ 代表已證明。A* 欄列出到所選盤面集合的最短步數。", "",
    "| 案例 | Web 重排 | 原型 | 反推 A* | 全達成最短 | Web / 原型 ms |",
    "|---|---|---|---:|---:|---:|");
  for (const r of rows.filter(r=>r.maxSteps===d)) lines.push("| " + [r.id,show(r.web),show(r.prototype),
    r.targetSteps ?? "—", r.prototypeShortest ? r.prototypeShortest.steps + (r.shortestProven ? " ★" : "") : "—",
    Math.round(r.webMs) + " / " + Math.round(r.prototypeMs)].join(" | ") + " |");
  lines.push("");
}
writeFileSync(local("comparison.md"),lines.join("\n"));
