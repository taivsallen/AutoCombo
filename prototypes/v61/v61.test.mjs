import test from "node:test";
import assert from "node:assert/strict";
import {repeated,ablations} from "../v51/trial.mjs";
import {report} from "../v51/performance-report.mjs";
import {searchV61,credit,chooseAction,shorter} from "./search.mjs";
import {searchV6} from "../v6/search.mjs";
import {labels,bonus} from "./horizon.mjs";
import {verified} from "../unified/routes/fixtures.mjs";
import {makePlan} from "../unified/plan.mjs";
import {space,pathOf} from "../unified/routes/moves.mjs";
import {evaluator} from "../unified/solver.mjs";
const options=repeated(true)[0].options;
const zero=n=>Array(n).fill(0);
const horizon=[Array.from({length:32},()=>zero(26)),zero(32),Array.from({length:30},()=>zero(32)),zero(30)];
const session={async run({state_features:x}){
  const out=d=>({data:new Float32Array(x.dims[0]*d)});
  return {policy_logits:out(8),value_vector:out(4),target_board_logits:out(180),target_clear_logits:out(30)};
}};
const q={board:options.board,options,seed:12,maxNodes:1000,priority:"combo"};

test("six-way paired order, repeated results never overwrite each other",()=>{
  const jobs=repeated();
  assert.equal(jobs.length,288);
  for(let i=0;i<jobs.length;i+=6){
    const group=jobs.slice(i,i+6);
    assert.deepEqual(group.map(j=>j.name).sort(),[...ablations].sort());
    for(const j of group){
      assert.equal(j.options,group[0].options);
      assert.equal(j.seed,group[0].seed);
    }
  }
  for(const name of ablations)for(let j=0;j<6;j++)
    assert.equal(jobs.filter((r,i)=>i%6===j&&r.name===name).length,8);
  const boards=jobs.filter(j=>j.name==="v51"&&j.rep===1).map(j=>j.options);
  const results=jobs.map(({name,rep,options:o})=>{
    const steps=name==="v61"?12-rep:12;
    return {id:o.id,cap:o.maxSteps,name,rep,verified:1,success:true,combos:7,steps,rank:[1,7,-steps],elapsed:3000};
  });
  const text=report({v6:{round:10},v61:{round:1},boards,results,repeats:3});
  assert.ok(text.includes("|V5.1|24／0／0|0／24／0|24／0／0|48|"));
  assert.ok(text.includes("shape_shields-1 #3"));
});

test("forced endpoint masks missing horizons and trains full trajectory",()=>{
  const o={...options,board:options.board.map(r=>r.map(v=>v%10)),useRow0:false,diagonal:"none"};
  o.board[1][0]+=100;o.board[1][5]+=200;
  const plan=makePlan(o.board,o);
  const g=space(plan);
  let s=g.roots[0];
  for(const to of [7,8,9,10,11])s=g.step(s,to);
  const y=evaluator(makePlan(o.board,o)).verify(pathOf(s));
  const route=verified(o,[y],true)[0];
  const rows=labels(o,[route]);
  assert.equal(rows.length,5);
  assert.deepEqual(rows[0].slice(26,32),Array(6).fill(-1));
  assert.equal(rows[0][35],5/80);
  assert.ok(rows.every(row=>row.length===56&&row.every(Number.isFinite)));
  assert.equal(bonus(rows[0].slice(0,26),horizon,5,true),0);
  assert.equal(rows.at(-1).at(-3),1/80);
});

test("learned allocation and shorter caps",()=>{
  const table={},y={success:true,steps:68};
  for(let i=0;i<10;i++)credit(table,"late","rebuild",1);
  assert.equal(chooseAction(table,"late",y,"guide",0,{}),"rebuild");
  assert.notEqual(chooseAction(table,"late",null,"guide",0,{}),"rebuild");
  for(let i=0;i<3;i++)assert.ok(shorter(68,i)<68);
});

test("virtual clock, guided search, retained incumbent, read-only evaluation and replay",async()=>{
  let ticks=0;
  const table={};
  const r=await searchV61(q,session,{ms:2200,now:()=>++ticks,horizon,table});
  assert.ok(r.candidates.length&&r.stats.valued>0);
  assert.deepEqual(table,{});
  verified(options,r.candidates,true);
  assert.ok(r.stats.stages.some(s=>s.arm==="rebuild"));
  for(const s of r.stats.stages){
    if(s.before?.success)assert.ok(s.after.success&&s.after.combos>=s.before.combos);
    if(s.arm==="rebuild")assert.ok(s.cap<s.before.steps);
  }
  ticks=0;
  await searchV61(q,session,{ms:900,now:()=>++ticks,horizon,table,learn:true});
  assert.ok(Object.keys(table).length);
});

test("PUCT ablation spends the full clock on base search",async()=>{
  let ticks=0;
  const r=await searchV6(q,session,{ms:900,now:()=>++ticks,noTree:true,arm:2});
  assert.equal(r.stats.treeLeaves,0);
  assert.equal(r.stats.arm,"shorten");
  assert.equal(r.stats.baseBest.steps,r.candidates[0].steps);
  verified(options,r.candidates,true);
});
