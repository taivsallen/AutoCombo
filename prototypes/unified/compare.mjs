// Run at the repository root. Imports the Web implementation read-only.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { loadWebSolver } from "../../tools/load_web_solver.mjs";
import { verifySolution } from "../../tools/solver_reference.mjs";
import { makePlan } from "./plan.mjs";
import { solve, compare, archive, evaluator } from "./solver.mjs";

const local = name => new URL(name, import.meta.url);
const read = path => JSON.parse(readFileSync(path, "utf8"));
const hash = x => createHash("sha256").update(x).digest("hex");
const web = await loadWebSolver();
const example = read(local("example.json"));
const old = read("reports/solver-update-20260909/oracle-comparison.json");
const fixed = read("fixed_test_suite.json");
const scenarios = old.cases.map(({ id, board, maxSteps, useRow0, skyfall, diagonal,
  ruleProfile, specials, initTargetCombo, searchSeed }) => ({ id, board, maxSteps, useRow0,
    skyfall, diagonal, ruleProfile, specials, initTargetCombo, searchSeed }));
for (const [n, target] of [[23,7],[20,6],[21,7],[23,6]]) {
  const item = structuredClone(example);
  item.specials[0].clearCount = n;
  scenarios.push({ ...item, id: "triple-" + n + "-" + target, initTargetCombo: target });
}
const standard = { diagonal: true, skyfall: true, useRow0: false, maxSteps: 2, initTargetCombo: 2,
  specials: [], ruleProfile: { requirements: [] } };
for (let i = 0; i < 12; i++) {
  const index = i * 317;
  scenarios.push({ ...standard, board: fixed[index], id: "fixed-" + index,
    diagonal: i % 3 !== 0, skyfall: i % 4 !== 0, useRow0: i % 2 === 0,
    initTargetCombo: 2 + i % 3 });
}
const marked = Array.from({ length: 6 }, (_, r) => Array(6).fill(r));
marked[0][0] = 101;
marked[1][0] = 2002;
scenarios.push({ ...standard, board: marked, id: "row0-N2", useRow0: true, maxSteps: 4, initTargetCombo: 5 });
for (const [type, rows] of [["l", ["100","100","111"]], ["t", ["111","010","010"]],
  ["rect", ["1111","1111","1111"]]]) {
  const board = Array.from({ length: 6 }, (_, r) => Array.from({ length: 6 }, (_, c) => 1 + (r+c) % 5));
  rows.forEach((line, r) => [...line].forEach((ch, c) => { if (ch === "1") board[r+1][c] = 0; }));
  const sp = type === "rect" ? { type, rectOrb: 0, rectM: 3, rectN: 4 } : { type, orb: 0 };
  scenarios.push({ ...standard, id: "shape-" + type, board, specials: [sp], initTargetCombo: 1 });
}

// Match App.jsx refreshTarget (its legacy bonus adds one bead). This is the
// Web search hint, distinct from the exact first-wave goal used by both.
function webHint(o) {
  const stock = Array(6).fill(0);
  const eligible = v => v >= 0 && Math.floor(v / 1000) !== 1;
  for (const v of o.board.slice(1).flat().filter(eligible)) stock[v % 10]++;
  const sources = o.useRow0 ? o.board[0].filter(eligible).map(v => v % 10) : [];
  return Math.max(...[-1, ...sources].map(bonus => stock.reduce((n, value, orb) => n +
    Math.floor((value + Number(orb === bonus)) / (o.ruleProfile.orbRules?.[orb]?.minClear ?? 3)), 0)));
}
const config = { ...old.config, hardStepLimitEnabled: true, timeBudgetMs: 0 };
function runWeb(o) {
  return web.beamSolve(structuredClone(o.board), { ...config, maxSteps: o.maxSteps,
    hardStepLimit: o.maxSteps, searchSeed: o.searchSeed ?? 20261217 }, webHint(o), "free", "combo",
    o.skyfall, o.diagonal, structuredClone(o.specials), o.initTargetCombo, o.useRow0,
    structuredClone(o.ruleProfile));
}

const compact = sol => sol ? { key: sol.signature.replace("|", "+"), steps: sol.steps, success: sol.success,
  rank: sol.rank, path: sol.path.map(({ r, c }) => [r, c]) } : null;
const quality = (a, b) => !a && !b ? "tie" : !b ? "missing" : !a ? "unexpected" :
  compare(a, b) < 0 ? "better" : compare(a, b) > 0 ? "worse" : "tie";

function audit(o, proto, current) {
  const impl = evaluator(makePlan(o.board, o));
  assert.ok(proto.complete, o.id);
  for (const sol of proto.top10) {
    const reference = verifySolution(o.board, sol, o);
    assert.ok(reference.legal && reference.success === sol.success, o.id);
  }
  const pool = archive();
  const native = current.topCombos.map(s => {
    const verified = verifySolution(o.board, s, o);
    const replay = impl.verify(s.path);
    assert.equal(replay.legal, verified.pathLegal && s.path.length > 1, o.id);
    if (replay.legal) {
      assert.equal(replay.combos, verified.evaluation.combos);
      assert.equal(replay.initialCombos, verified.evaluation.initialCombos);
      assert.equal(replay.success, verified.evaluation.success);
      pool.offer(replay);
    }
    return { reported: [s.initialCombos, s.combos - s.initialCombos], replay: compact(replay),
      pathLegal: replay.legal, errors: verified.errors };
  });
  const sorted = pool.groups();
  assert.ok(quality(proto.best, sorted[0]) !== "worse" && quality(proto.best, sorted[0]) !== "unexpected");
  const groups = proto.top10.map(sol => {
    const other = sorted.find(b => b.signature === sol.signature);
    return { key: sol.signature, result: quality(sol, other),
      stepsSaved: other && sol.rank.slice(0,-1).every((v, i) => v === other.rank[i]) ? other.steps - sol.steps : null };
  });
  const nativeFirst = native[0]?.pathLegal ? native[0].replay : null;
  return { native, nativeTop1: quality(proto.best, nativeFirst), reranked: sorted.map(compact),
    top1: quality(proto.best, sorted[0]), groups };
}

// Hold the entire candidate set and all event statistics fixed. Only the
// two ranking rules may differ. Keep this work outside the timed runs.
function samePool(o) {
  const impl = evaluator(makePlan(o.board, o)), all = [];
  const stats = impl.enumerate(sol => {
    const verified = verifySolution(o.board, sol, o);
    assert.ok(verified.legal && verified.success === sol.success, o.id);
    const e = verified.evaluation;
    all.push({ ...e, path: sol.path, canonical: sol });
  });
  assert.ok(stats.complete);
  const ranked = web.mergeTopSolutions([], all, "combo", o.specials, o.initTargetCombo, o.ruleProfile);
  return { count: all.length, head: ranked[0]?.canonical };
}

function priorityProbe() {
  const board = ["234523","234502","111101","452304","523452","500023"].map(row => Array.from(row, Number));
  const paths = [[[2,4],[2,5],[3,5],[4,5],[5,5],[5,4]], [[2,4],[1,4]]];
  return [false, true].map(reverse => {
    const ruleProfile = structuredClone(example.ruleProfile);
    if (reverse) ruleProfile.requirements.reverse();
    const o = { ...standard, board, maxSteps: 5, diagonal: false, skyfall: false, ruleProfile };
    const impl = evaluator(makePlan(board, o));
    const pair = paths.map(path => {
      const solution = impl.verify(path);
    const v = verifySolution(board, solution, o);
      assert.ok(v.legal);
    return { ...v.evaluation, path: solution.path, solution };
    });
    const legacy = web.mergeTopSolutions([], pair, "combo", [], 2, ruleProfile)[0].solution;
    const best = pair.map(s => s.solution).sort(compare)[0];
    return { first: reverse ? "water" : "fire", board, paths, web: compact(legacy), prototype: compact(best) };
  });
}

const runs = [];
// Warm up the two engines on a marked case and a full-board case.
for (const o of [scenarios[0], scenarios[18]]) {
  await runWeb(o);
  solve(o.board, o);
}
const repeats = 3;
for (const [index, o] of scenarios.entries()) {
  const times = { web: [], prototype: [] };
  let current, proto;
  for (let i = 0; i < repeats; i++) {
    for (const name of (i + index) % 2 ? ["web", "prototype"] : ["prototype", "web"]) {
      const start = performance.now();
      if (name === "web") current = await runWeb(o);
      else proto = solve(o.board, o, { maxNodes: config.maxNodes });
      times[name].push(Number((performance.now() - start).toFixed(3)));
    }
  }
  const checked = audit(o, proto, current);
  const common = samePool(o);
  assert.equal(common.count, proto.candidates);
  runs.push({ input: o, hash: hash(JSON.stringify(o.board)), webSearchHint: webHint(o), times,
    prototype: { top10: proto.top10.map(compact), status: proto.allGoals, bounds: proto.bounds,
      complete: proto.complete, nodes: proto.nodes, candidates: proto.candidates, simulations: proto.simulations },
    web: { ...checked, nodes: current.nodesExpanded },
    samePool: { web: compact(common.head), top1: quality(proto.best, common.head) } });
}
const count = f => runs.filter(f).length;
const native = runs.flatMap(row => row.web.native);
const groups = runs.flatMap(row => row.web.groups);
const paired = groups.filter(g => g.stepsSaved != null);
const quantile = (arr, p) => arr.slice().sort((a,b) => a-b)[Math.ceil(arr.length * p) - 1];
const median = arr => quantile(arr, 0.5);
const latency = name => {
  const data = runs.map(r => median(r.times[name]));
  return { p50: median(data), p95: quantile(data, 0.95) };
};
const summary = { cases: runs.length, paths: runs.reduce((n,r) => n + r.prototype.candidates, 0),
  nativeBetter: count(r => r.web.nativeTop1 === "better"),
  nativeTied: count(r => r.web.nativeTop1 === "tie"),
  nativeWorse: count(r => r.web.nativeTop1 === "worse"),
  successPrototype: count(r => r.prototype.top10.some(s => s.success)),
  successWeb: count(r => r.web.reranked.some(s => s.success)),
  improved: count(r => r.web.top1 === "better"), tied: count(r => r.web.top1 === "tie"),
  missing: count(r => r.web.top1 === "missing"), samePoolChanged: count(r => r.samePool.top1 !== "tie"),
  preflightImpossible: count(r => r.prototype.bounds.impossible),
  nativeCount: native.length, illegal: native.filter(s => !s.pathLegal).length,
  wrongClaim: native.filter(s => s.pathLegal && s.errors.length).length,
  prototypeGroups: groups.length, matched: groups.filter(g => g.result !== "missing").length,
  equivalent: groups.filter(g => g.result === "tie").length, paired: paired.length,
  shorter: paired.filter(g => g.stepsSaved > 0).length, longer: paired.filter(g => g.stepsSaved < 0).length,
  latencyMs: { web: latency("web"), prototype: latency("prototype") } };
const probe = priorityProbe();
const data = { webSHA256: web.sourceMetadata.sha256, node: process.version, config, repeats, summary, probe, runs };
writeFileSync(local("comparison.json"), JSON.stringify(data) + "\n");
console.log(JSON.stringify(summary, null, 2));
const show = s => s ? (s.key + " / " + s.steps + (s.success ? " ✓" : "")) : "—";
const md = [
  "# 共通條件原型與 Web 同盤比較", "",
  "測試取目前 src/App.jsx 的 beamSolve 與 mergeTopSolutions，僅透過既有讀取工具載入。來源 SHA256 為 " +
    data.webSHA256 + "。完整輸入、候選路徑及每輪計時見 [comparison.json](comparison.json)。", "",
  "## 方法", "",
  "取舊報告的 18 筆輸入、同盤四種三盾設定、固定盤面集每隔 317 筆取一盤共 12 盤、row0 配 N2 及三個形狀案例。全部重新執行。各案例限 1 至指定步數（上限 2～4），節點上限 " +
    config.maxNodes + "。Web 使用 free 和 combo、固定種子，沿用專案離線比較參數，無時間截止。兩方節點定義不同。", "",
  "原型完整枚舉所有合法路徑。Web 取原生 topCombos 交由獨立驗證器重播。原生首位保留 Web 的選擇。回傳池重排欄會剔除非法路徑，數字不符時採重播事實，再用相同順位重新分組。此欄衡量回傳候選覆蓋度。另將完全相同的合法路徑與獨立消除結果送入 Web 排序函式，量出純排序影響。", "",
  "## 結果", "",
  "- " + summary.cases + " 組設定共驗證 " + summary.paths + " 條合法路徑（同盤不同設定分計）。原型 Top 10 全需求達成 " +
    summary.successPrototype + " 例，Web 回傳池重播後 " + summary.successWeb + " 例。預檢證明 " + summary.preflightImpossible + " 例完整需求不可能。",
  "- 對照 Web 原生首位，原型較佳 " + summary.nativeBetter + " 例，同順位 " + summary.nativeTied + " 例，較差 " + summary.nativeWorse + " 例。",
  "- 對照 Web 回傳池重排後的最佳候選，原型較佳 " + summary.improved + " 例，同順位 " + summary.tied + " 例，Web 沒有可比較路徑 " + summary.missing + " 例。固定相同候選時，兩套排序的第一名品質在 " + summary.samePoolChanged + " 例不同。",
  "- Web 原生 " + summary.nativeCount + " 條中有 " + summary.illegal + " 條路徑非法，另有 " + summary.wrongClaim + " 條回報與重播不符。",
  "- 原型 Top 10 共 " + summary.prototypeGroups + " 組，Web 回傳池有 " + summary.matched + " 組相同分組，其中 " + summary.equivalent + " 組順位含步數相同。可比較同品質步數的 " + summary.paired + " 組中，原型較短 " + summary.shorter + " 組、較長 " + summary.longer + " 組。",
  "- 先以兩個案例暖機，每例交錯執行三次，取中位數再跨案例取 p50 / p95。Node 核心耗時（毫秒）原型 " +
    summary.latencyMs.prototype.p50 + " / " + summary.latencyMs.prototype.p95 + "，Web " +
    summary.latencyMs.web.p50 + " / " + summary.latencyMs.web.p95 + "。不含載入、額外驗證、同池排序與 CNF 匯出。", "",
  "另以相同盤面兩條合法路徑對調符石優先序。火優先時原型選 " + show(probe[0].prototype) + "，Web 選 " + show(probe[0].web) +
    "。水優先時原型選 " + show(probe[1].prototype) + "，Web 選 " + show(probe[1].web) + "。這次額外測試獨立於上方統計。", "",
  "## 逐例", "",
  "欄位顯示首消＋疊消 / 步數，✓ 表示達成全部需求。同池欄只換排序器。所有最佳性結論限表內步數和規則，結果不代表長路徑或瀏覽器實際延遲。", "",
  "|案例|步數上限|合法路徑|原型|Web 原生首位|Web 回傳池重排|同池 Web 排序|原型 ms|Web ms|",
  "|---|---:|---:|---|---|---|---|---:|---:|",
  ...runs.map(r => "|" + [r.input.id, r.input.maxSteps, r.prototype.candidates, show(r.prototype.top10[0]),
    show(r.web.native[0]?.replay), show(r.web.reranked[0]), show(r.samePool.web), median(r.times.prototype), median(r.times.web)].join("|") + "|"), "",
];
writeFileSync(local("comparison.md"), md.join("\n"));
