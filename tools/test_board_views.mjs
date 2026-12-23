import test from "node:test";
import assert from "node:assert/strict";
import {clusterOutlines} from "../src/solver/colorClusters.js";
import {makePlan} from "../prototypes/unified/plan.mjs";
import {evaluator,compare} from "../prototypes/unified/solver.mjs";
import {fixtures} from "../prototypes/unified/routes/fixtures.mjs";

test("Clusters ignore row zero, diagonal neighbors and empty cells, and preserve marks",()=>{
  const board=[[0,1,2],[0,12,2],[3,0,-1]];
  const out=clusterOutlines(board);
  assert.deepEqual(out[0],[null,null,null]);
  assert.equal(out[1][0],null);
  assert.equal(out[1][1].borderWidth,"3px 0 3px 3px");
  assert.equal(out[1][2].borderWidth,"3px 3px 3px 0");
  assert.deepEqual(out[2],[null,null,null]);
  assert.equal(board[1][1],12);
});

test("Turning off the first-wave target preserves shields and ranks combos before moves",()=>{
  const o=fixtures.find(r=>r.options.id==="shape-rect").options;
  const path=[{r:1,c:0},{r:1,c:1}];
  const check=initTargetCombo=>evaluator(makePlan(o.board,{...o,initTargetCombo}));
  assert.equal(check(0).verify(path).success,false);
  const free=check(null),one=free.verify(path);
  assert.ok(one.success);
  assert.equal(free.verify([{r:1,c:3},{r:1,c:4}]).success,false);
  assert.ok(compare(one,free.verify([...path,path[0]]))<0);
  const more=one.rank.slice();
  more[more.length-2]++;
  more[more.length-1]--;
  assert.ok(compare({rank:more},one)<0);
});
