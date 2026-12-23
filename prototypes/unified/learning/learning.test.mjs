import test from "node:test";
import assert from "node:assert/strict";
import {scenario,types} from "./scenarios.mjs";
import {context,encode} from "./features.mjs";
import {makePlan} from "../plan.mjs";
import {space} from "../routes/moves.mjs";
import {solveUnified} from "../../../src/solver/unifiedSearch.js";
import {verified} from "../routes/fixtures.mjs";
import {guidance} from "./guide.mjs";
import {reverseCase,explore} from "./explore.mjs";

test("Six curriculum levels always carry legal, successful witnesses",()=>{
  const ranges=[[3,5],[6,10],[11,20],[21,30],[31,50],[51,80]];
  for(let i=0;i<120;i++){
    const level=i%6,[min,max]=ranges[level];
    const {witness:y}=reverseCase(scenario(2000+i*20),level+1);
    assert.ok(y.legal&&y.success&&y.steps>=min&&y.steps<=max);
  }
});
test("PUCT batches game states and emits normalized visits",async()=>{
  const batch=[0,1,2,3].map(i=>{
    const r=scenario(i);
    const o=r.options;
    const list=solveUnified({board:o.board,options:o,seed:r.seed,maxNodes:2500,priority:o.priority}).candidates;
    return {...r,baseline:verified(o,list,true)[0]};
  });
  const policies=[];
  let calls=0;
  const results=await explore(batch,xs=>{
    calls++;
    assert.equal(xs.length,batch.length);
    return new Float32Array(xs.length*12);
  },32,policies);
  assert.equal(calls,32);
  assert.ok(results.some(y=>y?.legal)&&policies.length);
  for(const p of policies){
    assert.equal(p.length,890);
    assert.ok(Math.abs(p.slice(882).reduce((a,b)=>a+b,0)-1)<1e-6);
  }
});

function vector(o){
  const plan=makePlan(o.board,o);
  const x=encode(context(plan,o),space(plan).roots[0],plan);
  assert.equal(x.length,882);
  assert.ok(x.every(Number.isFinite));
  return x;
}
test("All families and shape encodings",()=>{
  types.forEach((_,i)=>vector(scenario(i).options));
  const o=scenario(0).options;
  const shields=[[],...["l","cross","t"].map(type=>[{type,orb:1}]),
    [{type:"rect",rectM:3,rectN:4}],[{type:"rect",rectM:4,rectN:3}],
    [{type:"equalFirst",equalOrbs:[1,2]}],[{type:"equalFirst",equalOrbs:[1,3]}],
    [{type:"clearCount",clearCount:7}],[{type:"clearCount",clearCount:8}]];
  assert.equal(new Set(shields.map(specials=>vector({...o,specials}).join())).size,shields.length);
  const a=scenario(5).options;
  const before=vector(a);
  a.ruleProfile.requirements.reverse();
  assert.notDeepEqual(before,vector(a));
});
test("Optional guidance preserves deterministic unassisted search and replay",async()=>{
  const o=scenario(3).options;
  const q={board:o.board,options:o,seed:42,maxNodes:2500,priority:"combo"};
  assert.equal(await guidance(o,null),undefined);
  const original=solveUnified(q).candidates;
  let calls=0;
  const neutral=solveUnified(q,null,()=>{calls++;return 0}).candidates;
  assert.ok(calls>0);
  assert.deepEqual(original,neutral);
  assert.ok(verified(o,neutral,true).length>0);
});
