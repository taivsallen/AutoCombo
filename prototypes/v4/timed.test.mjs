import test from "node:test";
import assert from "node:assert/strict";
import {createBudget,timedSearch} from "./timed.mjs";
import {finishV4} from "./finish.mjs";
import {fixtures,verified} from "../unified/routes/fixtures.mjs";
import {compare,evaluator} from "../unified/solver.mjs";
import {makePlan} from "../unified/plan.mjs";
import {compareBySteps} from "../../src/solver/unifiedSearch.js";
import {v4BudgetMs} from "../../src/solver/unifiedClient.js";

test("the deadline excludes a late winner and keeps an earlier legal result",()=>{
  let t=41;
  const control=createBudget(40,10,()=>t);
  const first={legal:true,rank:[1,1,-8],signature:"1|0"};
  control.offer(first);
  control.offer({...first,legal:false,rank:[1,2,-5]});
  t=50;
  assert.throws(()=>control.offer({...first,rank:[1,2,-1]}),e=>e===control.stop);
  assert.equal(control.latest,1);
  assert.equal(control.pool.get("1|0"),first);
  assert.deepEqual([1,2,3,4,5].map(v4BudgetMs),[3000,5000,8000,13000,20000]);
});

test("timed passes preserve legal candidates and the first incumbent",()=>{
  for(const name of ["pure","v3","v4"])for(const priority of ["steps","combo"]){
    const options={...fixtures[0].options,priority};
    const request={options,board:options.board,maxNodes:1200,seed:485,priority};
    let t=0,progress=-1,calls=0;
    const control=createBudget(0,600,()=>t+=.25,({current})=>{
      assert.ok(current>=progress&&current<600);progress=current;
    });
    const result=timedSearch(request,name,name==="pure"?undefined:()=>{calls++;return 0;},control);
    assert.ok(result.passes>0&&result.first);
    if(name!=="pure")assert.ok(calls>0);
    const list=verified(options,result.candidates,true);
    assert.ok(list.length&&list.length<=10);
    assert.equal(new Set(list.map(x=>x.signature)).size,list.length);
    const rank=priority==="combo"?compare:(a,b)=>compareBySteps(a,b,options.initTargetCombo);
    assert.ok(rank(list[0],result.first)<=0);
    assert.ok(list.every((y,i)=>!i||rank(list[i-1],y)<=0));
    if(name==="v4")assert.ok(result.repairs>0);
  }
});

test("Optional proof improves an existing three-move rectangle route",()=>{
  const options={...fixtures.find(r=>r.options.id==="shape-rect").options,maxSteps:3,priority:"steps"};
  const board=options.board;
  const detour=evaluator(makePlan(board,options)).verify([0,1,2,3].map(c=>({r:1,c})));
  assert.ok(detour.success);
  const raw={candidates:[detour],outcome:"witness"};
  const control={pool:new Map([[detour.signature,detour]])};
  const q={board,options,priority:"steps"};
  assert.equal(finishV4(q,raw,control).candidates[0].steps,3);
  const best=finishV4({...q,prove:true},raw,control).candidates[0];
  assert.equal(best.steps,1);
  assert.ok(best.shortestProven);
  verified(options,[best],true);
});

test("V4 optional proof preserves the shortest one-move solution",()=>{
  const options={...fixtures.find(r=>r.options.id==="shape-rect").options,maxSteps:2,priority:"combo"};
  const q={board:options.board,options,priority:"combo",maxNodes:1000,seed:42,prove:true,proofTargets:[]};
  let t=0;
  const c=createBudget(0,380,()=>++t);
  const raw=timedSearch(q,"v4",null,c);
  const result=finishV4(q,raw,c);
  assert.ok(result.candidates.some(y=>y.shortestProven&&y.steps===1));
  verified(options,result.candidates,true);
});

test("V4 stays within the deadline even with no eligible root",()=>{
  const options={...fixtures[0].options,priority:"combo",useRow0:false};
  const board=options.board.map(row=>row.map(v=>v%10+10));
  options.board=board;
  const q={board,options,priority:"combo",maxNodes:500,seed:1};
  let time=0;
  const c=createBudget(0,50,()=>++time);
  assert.deepEqual(timedSearch(q,"v4",null,c).candidates,[]);
});
