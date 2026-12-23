import test from "node:test";
import assert from "node:assert/strict";
import {allocation,estimate,searchV51} from "./search.mjs";
import {fixtures,verified} from "../unified/routes/fixtures.mjs";
import {compare} from "../unified/solver.mjs";
import {compareBySteps} from "../../src/solver/unifiedSearch.js";
import {finishV4} from "../v4/finish.mjs";
import {metrics,weights} from "./weights.mjs";
import {decodePair} from "../../src/solver/modelPair.js";

test("paired weight loader preserves the ONNX and isolates each value model",()=>{
  const pair={version:1,round:164,value:structuredClone(weights),onnx:"AAEC"};
  pair.value[3][0]+=1;
  const {round,bytes,valueModel}=decodePair(pair),x=Array(20).fill(0);
  assert.deepEqual([...bytes],[0,1,2]);
  assert.equal(round,164);
  assert.ok(estimate(x,valueModel)[0]>estimate(x)[0]);
  assert.throws(()=>decodePair({...pair,value:[]}));
  assert.throws(()=>decodePair({...pair,onnx:""}));
  pair.value[0][1][2]=Infinity;
  assert.throws(()=>decodePair(pair));
});

function request(id,priority,maxSteps) {
  const base=fixtures.find(f=>f.options.id===id).options;
  const options={...base,maxSteps,priority,initTargetCombo:priority==="combo"?null:base.initTargetCombo};
  return {options,board:base.board,priority,seed:42,maxNodes:1500};
}

const session={async run({state_features:x}){
  const [n,dim]=x.dims;
  assert.equal(dim,882);
  assert.ok(x.data.every(Number.isFinite));
  const zeros=size=>({data:new Float32Array(n*size)});
  return {policy_logits:zeros(8),value_vector:zeros(4),target_board_logits:zeros(180),target_clear_logits:zeros(30)};
}};

test("V5.1 changes allocation after observing cost, completion and length",()=>{
  const o=request("shape_shields-1","steps",80).options;
  const slow=allocation(o,null,0),normal=allocation(o,null,1);
  assert.ok(slow.width<normal.width&&slow.interval>normal.interval);
  assert.ok(allocation(o,{success:true,steps:70},1).repair>normal.repair);
  assert.ok(allocation(o,{success:true,steps:2},1).repair<normal.repair);
});

test("V5.1 model is finite and beats the constant baseline on separate boards",()=>{
  assert.ok(metrics.valid_boards>0&&metrics.train_boards>0);
  assert.ok(metrics.mae.every((e,i)=>e<metrics.mean_baseline[i]));
  const a=estimate(new Array(20).fill(0)),b=estimate(new Array(20).fill(1));
  assert.ok([...a,...b].every(Number.isFinite));
  assert.notDeepEqual(a,b);
});

test("V5.1 replays legal ranked groups across both objectives and preserves the seed incumbent",async()=>{
  for(const [id,priority,maxSteps] of [["ordinary-1","combo",30],["row0_start-1","combo",80],
    ["shape_shields-1","steps",30],["start_end_markers-1","steps",80]]){
    const q=request(id,priority,maxSteps);
    let t=0,last=0;
    const r=await searchV51(q,session,{ms:750,now:()=>++t,progress:({current,max})=>{
      assert.equal(max,750);assert.ok(current>=last);last=current;
    }});
    assert.ok(r.stats.valued>0&&last>0);
    const list=r.candidates;
    const order=priority==="combo"?compare:(a,b)=>compareBySteps(a,b,q.options.initTargetCombo);
    assert.ok(list.length&&list.length<=10);
    assert.equal(new Set(list.map(y=>y.signature)).size,list.length);
    assert.ok(list.every((y,i)=>y.steps<=maxSteps&&(!i||order(list[i-1],y)<=0)));
    if(r.first)assert.ok(order(list[0],r.first)<=0);
    verified(q.options,list,true);
  }
});

test("V5.1 remains compatible with the optional shortest proof",async()=>{
  const q={...request("shape-rect","steps",2),proofTargets:[],prove:true};
  let t=0;
  const raw=await searchV51(q,session,{ms:1000,now:()=>++t});
  const r=finishV4(q,raw,raw.control);
  assert.ok(r.candidates[0].shortestProven);
  verified(q.options,r.candidates,true);
});
