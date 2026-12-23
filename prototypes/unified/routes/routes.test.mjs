import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { evaluateReference, replayPath } from "../../../tools/solver_reference.mjs";
import { analyze } from "../bounds.mjs";
import { simulator } from "../events.mjs";
import { makePlan } from "../plan.mjs";
import { compare, evaluator } from "../solver.mjs";
import { boardKey, grid, pathOf, space } from "./moves.mjs";
import { certify, routeTargets } from "./shortest.mjs";
import { search } from "./search.mjs";
import { reverseProof } from "./reverse.mjs";
import { deepen } from "./deepen.mjs";
import { fixtures, local, verified } from "./fixtures.mjs";

const read = name => JSON.parse(readFileSync(local(name + ".json"), "utf8"));
const example = read("../example");
const sample = id => fixtures.find(f => f.key === id + "/30").options;

function enumerate(o, select = () => true) {
  let best = null;
  const result = evaluator(makePlan(o.board,o)).enumerate(s => {
    if (s.success && select(s) && (!best || s.steps < best.steps)) best = s;
  });
  assert.ok(result.complete);
  return best;
}

test("incremental moves agree with all legal paths, including row 0, X1, X2, END and diagonal ratios", () => {
  for (const [start, end] of [[1,14],[7,2],[7,15],[7,null]]) {
    const flat = example.board.flat();
    flat[8] += 10;
    flat[14] += 20;
    flat[13] += 2000;
    flat[start] += 100;
    if (end !== null) flat[end] += 200;
    const board = grid(flat), o = { maxSteps:4, diagonalPercent:50, useRow0:true };
    const plan = makePlan(board,o), graph = space(plan), all = new Set();
    const result = evaluator(plan).enumerate(s => all.add(JSON.stringify(s.path)));
    assert.ok(result.complete && all.size > 0);
    function walk(s) {
      if (graph.releasable(s)) {
        const path = pathOf(s), check = replayPath(board,path,o);
        assert.ok(all.delete(JSON.stringify(path)));
        assert.ok(check.legal);
        assert.deepEqual(check.board.flat(),s.cells);
      }
      for (const to of graph.neighbors[s.at]) {
        const next = graph.step(s,to);
        if (next) walk(next);
      }
    }
    graph.roots.forEach(walk);
    assert.equal(all.size,0);
  }
});

test("A* finds the minimum over the given goal set, including copy-on-entry and exit", () => {
  for (const prefix of [[[0,2],[1,2]], [[1,1],[1,2]], [[2,3],[3,3]]]) {
    const board = structuredClone(example.board);
    board[1][2] = 5;
    const [r,c] = prefix[0];
    board[r][c] += 100;
    const o = { board, maxSteps:3, diagonal:true }, plan = makePlan(board,o);
    const graph = space(plan), sim = simulator(plan), check = evaluator(plan);
    const destinations = r === 0 ? [[2,1],[2,3]] : r === 1 ? [[0,2],[0,3]] : [[3,4],[4,4]];
    const targets = destinations.map(end => {
      const cells = sim.move([...prefix,end]).cells;
      return {cells,key:boardKey(cells)};
    });
    const accept = s => check.verify(pathOf(s));
    const expected = enumerate(o,s => targets.some(t=>boardKey(sim.move(s.path).cells)===t.key));
    const actual = routeTargets(plan,graph,targets,10000,accept);
    assert.equal(actual.status,"shortest-to-set");
    assert.equal(actual.reached.steps,expected.steps);
    assert.equal(routeTargets(plan,graph,targets,0,accept).status,"budget");
  }
});

test("repeated visits survive duplicate elimination when a DSL predicate reads the trace", () => {
  const board = Array.from({length:6},()=>Array(6).fill(0));
  board[1][1] = 100;
  const o = { maxSteps:3, useRow0:false, diagonal:false,
    goals:{target:["=",["count","visit",{id:7}],2], hard:[["=",["count","visit",{}],4]]} };
  const plan = makePlan(board,o), graph = space(plan), engine = evaluator(plan);
  assert.ok(graph.history);
  let shortest = null;
  const proof = certify(plan,graph,1000,s => {
    const checked = engine.verify(pathOf(s));
    if (checked.success) shortest = checked;
    return checked;
  },()=>shortest);
  assert.equal(proof.status,"shortest");
  assert.equal(shortest.steps,3);
  assert.equal(deepen(board,o,null).witness.steps,3);
  assert.throws(()=>reverseProof(board,o,null),RangeError);
});

test("reverse masks and forward deepening agree with exhaustive enumeration at short depths", () => {
  let state = 54321, hits = 0, misses = 0;
  const roll = () => ((state = (Math.imul(state,1664525)+1013904223)>>>0)>>>8)%6;
  const cases = Array.from({length:16},(_,i)=>({
    board:grid(Array.from({length:36},roll)), diagonal:!!(i&1), useRow0:!!(i&2),
    maxSteps:2, initTargetCombo:i%3===0 ? 2 : 1,
    specials:[{ type:"clearCount", clearCount:i%3===0 ? 6 : 3 }],
  }));
  for (const id of ["shape-t","shape-l"]) {
    const o = sample(id);
    cases.push({...o, maxSteps:2, specials:[...o.specials,{type:"clearCount",clearCount:5}]});
  }
  // Exactly two of color 0 initially, and a third is available only from row 0.
  const copy = sample("shape-t").board.map((row,r)=>row.map((_,c)=>1+(r+c)%5));
  copy[0][2] = copy[1][0] = copy[1][1] = 0;
  for (const useRow0 of [true,false]) cases.push({board:copy,useRow0,maxSteps:2,diagonal:false,
    initTargetCombo:1,specials:[{type:"clearCount",clearCount:3}],
    ruleProfile:{requirements:[{orb:0,size:3,count:1}]}});
  for (const o of cases) {
    const expected = enumerate(o);
    if (expected) hits++; else misses++;
    const backwards = reverseProof(o.board,o,null);
    const forwards = deepen(o.board,o,null);
    assert.ok(backwards.complete && !forwards.capped);
    for (const r of [backwards,forwards]) {
      assert.equal(r.witness?.steps,expected?.steps);
      assert.equal(r.shortestProven,!!expected);
      if (r.witness) verified(o,[r.witness],true);
    }
  }
  assert.ok(hits && misses);
});

test("incomplete searches and unsupported rules cannot claim an exact proof", () => {
  const o = {...sample("shape-t"),maxSteps:3,specials:[{type:"clearCount",clearCount:5}]};
  const capped = reverseProof(o.board,o,null,{maxNodes:0});
  assert.ok(!capped.complete && !capped.shortestProven);
  assert.throws(()=>reverseProof(o.board,o,null,{maxLayouts:2}),RangeError);
  assert.throws(()=>reverseProof(o.board,{...o,diagonalPercent:40},null),RangeError);
  const trial = search(example.board,{...example,maxSteps:80},{maxNodes:1});
  assert.equal(trial.outcome,"unknown");
  assert.ok(!trial.shortestProven && !trial.optimalRankProven && trial.nodes<=1);
  const failed = deepen(example.board,example,null,1);
  assert.ok(failed.capped && !failed.shortestProven);
});

test("threshold-one lower bounds respect N marks, row 0 and overlapping color demands", () => {
  for (const [id,n] of [["mixed_clear_rules-1",11],["mixed_clear_rules-2",9],
    ["shape_shields-1",8],["shape_shields-2",11],["triple-21-7",23]]) {
    const o = sample(id), result = analyze(makePlan(o.board,o));
    assert.equal(result.minimumFirstBeads,n);
    assert.ok(result.impossible);
  }
  const board = grid(Array(36).fill(2));
  board[1] = [0,0,0,0,1000,2000];
  const o = { ruleProfile:{orbRules:[{minClear:1}],requirements:[{orb:0,size:3,count:1}]} };
  const bound = analyze(makePlan(board,o));
  assert.equal(bound.minimumFirstBeads,3);
  assert.ok(!bound.impossible);
});

test("native and common-language requests produce identical targets and ranked outputs", () => {
  const a = search(example.board,example,{maxNodes:16000});
  const b = search(example.board,read("../example.dsl"),{maxNodes:16000});
  assert.deepEqual(a,b);
  assert.ok(a.targets.boards.length && a.shortestProven && a.shortest.steps===1);
  assert.equal(a.shortest.signature,"7|1");
  assert.ok(a.top10.some(s=>s.signature==="6|2" && s.steps===2));
  assert.ok(a.nodes<=16000);
});

test("replay both step caps, each top 10, A* endpoint, goal layout and supplementary proof", () => {
  const raw = read("prototype-results").results;
  const certs = read("certificates");
  assert.equal(raw.length,fixtures.length);
  for (const {options:o,key,digest} of fixtures) {
    const r = raw.find(item=>item.key===key);
    assert.equal(r.digest,digest);
    assert.ok(r.nodes<=50000 && r.top10.length<=10);
    assert.equal(r.top10.length,new Set(r.top10.map(s=>s.signature)).size);
    assert.ok(r.top10.every((s,i)=>s.steps<=o.maxSteps && (!i || compare(r.top10[i-1],s)<=0)));
    verified(o,r.top10,true);
    if (r.shortest) verified(o,[r.shortest],true);
    for (const t of r.targets.boards) {
      assert.ok(evaluateReference(t.board,o).success);
      assert.deepEqual(t.board[0],o.board[0]);
    }
    const goal = r.exact.reached;
    if (goal) assert.deepEqual(replayPath(o.board,goal.path,o).board,r.targets.boards[goal.index].board);
    if (r.bounds.impossible) {
      assert.ok(analyze(makePlan(o.board,o)).impossible && !r.shortest);
      continue;
    }
    const cert = certs.find(c=>c.id===o.id);
    const proof = r.shortestProven ? r.proof : cert;
    const path = r.shortestProven ? r.shortest : cert.witness;
    assert.equal(proof.exhaustedThrough,path.steps-1);
    assert.ok(verified(o,[path],true)[0].success);
    assert.ok(r.shortestProven || cert.shortestProven);
  }
});
