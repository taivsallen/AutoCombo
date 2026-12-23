import test from "node:test";
import assert from "node:assert/strict";
import {fixtures,verified} from "../unified/routes/fixtures.mjs";
import {compare} from "../unified/solver.mjs";
import {compareBySteps} from "../../src/solver/unifiedSearch.js";
import {searchV5} from "./search.mjs";

function request(id,priority,maxSteps){
  const base=fixtures.find(f=>f.options.id===id).options;
  const options={...base,maxSteps,priority,initTargetCombo:priority==="combo"?null:base.initTargetCombo};
  return {options,board:base.board,priority,seed:42,maxNodes:1500};
}

test("intermediate inference and repair preserve replayability, ranking and incumbent",async()=>{
  let count=0;
  const session={async run({state_features:x}){
    const [n,dim]=x.dims;
    assert.equal(dim,882);
    assert.ok(x.data.every(Number.isFinite));
    count+=n;
    return {policy_logits:{data:new Float32Array(n*8)},value_vector:{data:new Float32Array(n*4)}};
  }};
  for(const [id,priority,cap] of [["ordinary-1","combo",30],["shape_shields-1","steps",80],
    ["row0_start-1","combo",30],["start_end_markers-1","steps",80]]){
    const q=request(id,priority,cap);
    let t=0;
    const result=await searchV5(q,session,{ms:600,now:()=>++t,width:12});
    const list=result.candidates;
    const order=priority==="combo"?compare:(a,b)=>compareBySteps(a,b,q.options.initTargetCombo);
    assert.ok(list.length&&list.length<=10);
    assert.equal(new Set(list.map(y=>y.signature)).size,list.length);
    assert.ok(list.every((y,i)=>y.steps<=cap&&(!i||order(list[i-1],y)<=0)));
    if(result.first)assert.ok(order(list[0],result.first)<=0);
    verified(q.options,list,true);
  }
  assert.ok(count>0);
});

test("blocked starts do not produce fabricated routes",async()=>{
  const q=request("ordinary-1","combo",30);
  q.board=q.options.board=q.board.map(row=>row.map(v=>10+v%10));
  let t=0;
  const r=await searchV5(q,null,{ms:100,now:()=>++t});
  assert.deepEqual(r.candidates,[]);
});
