import test from "node:test";
import assert from "node:assert/strict";
import {summarize} from "./node_plot.mjs";

const cfg={nodes:[1000,5000],times:[100,300],fixedMs:300,fixedNodes:5000};
const row=(i,n,combos,steps,ms=300)=>({i,n,ms,mode:"steps",rep:0,
  rank:[1,1,1,combos,-steps],target:null,legal:true,success:true,conditions:true,
  initialCombos:combos,combos,steps,elapsed:ms,passes:1});

test("incomplete pairs cannot change the curve during resume",()=>{
  const a=row(0,1000,5,8),b=row(0,5000,5,6),c=row(1,1000,8,3);
  const before=summarize([a,b],cfg,"n");
  assert.deepEqual(summarize([a,b,c],cfg,"n"),before);
  assert.deepEqual(before.map(x=>x.score),[0,100]);
  assert.equal(before[1].saved,2);
  assert.equal(before[1].same,1);
  const after=summarize([a,b,c,row(1,5000,8,3)],cfg,"n");
  assert.deepEqual(after.map(x=>x.score),[25,75]);
  assert.equal(after[1].saved,1);
});
test("the time axis holds node budget fixed and respects mode",()=>{
  const rows=[row(0,5000,4,1,100),row(0,5000,7,9),row(0,1000,9,1)];
  const steps=summarize(rows,cfg,"ms"),combo=summarize(rows.map(r=>({...r,mode:"combo"})),cfg,"ms");
  assert.equal(steps[1].loss,1);
  assert.equal(combo[1].wins,1);
  assert.equal(combo[1].delta,3);
  assert.equal(combo[1].saved,null);
});
test("missing paths count against quality",()=>{
  const result=summarize([{...row(0,1000,0,0),legal:false,success:false,conditions:false},row(0,5000,4,6)],cfg,"n");
  assert.equal(result[0].legal,0);
  assert.equal(result[0].steps,null);
  assert.equal(result[1].wins,1);
});
