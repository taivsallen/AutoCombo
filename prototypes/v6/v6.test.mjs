import test from "node:test";
import assert from "node:assert/strict";
import {trees} from "./tree.mjs";
import {learn,choose,searchV6} from "./search.mjs";
import {hardCases} from "./curriculum.mjs";
import {schedule} from "../v51/trial.mjs";
import {report} from "../v51/performance-report.mjs";
import {evaluator} from "../unified/solver.mjs";
import {makePlan} from "../unified/plan.mjs";
import {verified} from "../unified/routes/fixtures.mjs";
import {space,pathOf} from "../unified/routes/moves.mjs";

const options=schedule(true,["v51","v6"])[0].options;
const zero=n=>new Float32Array(n);
test("single-player tree backs up verified branches and normalized visit counts",async()=>{
  const plan=makePlan(options.board,options),g=space(plan),s=g.roots[0];
  const baseline=evaluator(plan).verify(pathOf(g.step(s,g.end)));
  const policies=[],branches=[];
  const [best]=await trees([{options,seed:7,baseline}],xs=>zero(xs.length*12),
    {parallel:3,iterations:36,policies,branches});
  verified(options,[best],true);
  assert.ok(branches.length&&policies.length);
  assert.ok(branches.every(x=>x.length===23&&x.every(Number.isFinite)&&x[22]>0&&x[22]<=1));
  assert.ok(policies.every(x=>x.length===890&&Math.abs(x.slice(-8).reduce((a,b)=>a+b,0)-1)<1e-5));
});

test("allocation uses actual preference, respects separate cap contexts and ties",()=>{
  const table={},a={rank:[1,4,-3]},b={rank:[1,5,-8]},c={rank:[1,5,-4]};
  learn(table,options,[a,b,c]);
  assert.equal(choose(table,options),2);
  assert.equal(choose(table,{...options,maxSteps:80}),0);
  learn(table,options,[null,b,null]);
  assert.equal(choose(table,options),1);
});

test("curriculum targets past failures with fresh boards",()=>{
  const past=[{family:"rect",options,best:{success:false,steps:1}}];
  const a=hardCases(past,1),b=hardCases(past,2);
  assert.equal(a[0].family,"rect");
  assert.notDeepEqual(a[0].options.board,b[0].options.board);
  for(const r of a)makePlan(r.options.board,r.options);
});

test("V6 budget and verified archive with synthetic outputs and a virtual clock",async()=>{
  const session={async run({state_features:x}){
    const n=x.dims[0],out=d=>({data:zero(n*d)});
    return {policy_logits:out(8),value_vector:out(4),target_board_logits:out(180),target_clear_logits:out(30)};
  }};
  let ticks=0;
  const r=await searchV6({board:options.board,options,seed:9,maxNodes:1000,priority:"combo"},
    session,{ms:950,now:()=>++ticks,arm:1});
  assert.ok(r.candidates.length>0&&r.stats.treeBatches>0);
  verified(options,r.candidates,true);
  assert.equal(r.stats.arm,"explore");
});

test("two-engine schedule and matched-combo statistics",()=>{
  const jobs=schedule(false,["v51","v6"]);
  assert.equal(jobs.length,32);
  for(let i=0;i<32;i+=2){
    assert.deepEqual(jobs[i].options,jobs[i+1].options);
    assert.notEqual(jobs[i].name,jobs[i+1].name);
  }
  for(const cap of [30,80])assert.equal(jobs.filter((j,i)=>i%2===0&&j.options.maxSteps===cap&&j.name==="v6").length,4);
  const boards=jobs.filter(j=>j.name==="v51").map(j=>j.options);
  const results=jobs.map(({options:o,name})=>{
    const steps=name==="v6"?8:10,combos=name==="v6"&&o.maxSteps===30?4:5;
    return {name,id:o.id,cap:o.maxSteps,steps,combos,rank:[1,combos,-steps],verified:1,success:true,elapsed:3000};
  });
  const md=report({v6:{round:1,promoted:false},round:132,boards,results});
  assert.ok(md.includes("|V5.1|0／0／8|0／0／8|0／0／0|—|"));
  assert.ok(md.includes("|V5.1|8／0／0|0／8／0|8／0／0|16|"));
  assert.ok(!md.includes("|V6|0／8／0|"));
});
