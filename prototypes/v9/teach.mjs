import {existsSync,writeFileSync,renameSync} from "node:fs";
import {scenario} from "../unified/learning/scenarios.mjs";
import {identity} from "../v62/boards.mjs";
import {blocked,reverseBoard} from "./boards.mjs";
import {base,open,read,validate} from "./models.mjs";
import {solve} from "../v4/solve.mjs";
import {searchV9} from "./search.mjs";
import {guidance} from "../unified/learning/guide.mjs";
import {verified} from "../unified/routes/fixtures.mjs";
import {order} from "../unified/learning/explore.mjs";
import {makePlan} from "../unified/plan.mjs";
import {evaluator} from "../unified/solver.mjs";
import {analyze} from "../unified/bounds.mjs";
import {extend} from "../v7/examples.mjs";
import {samples,mine} from "./samples.mjs";

const [round,nodes]=process.argv.slice(2).map(Number),root="training_runs/v9/";
const p=await open(base()),learner=validate(read(root+"learner.json"));
if(learner.round!==round-1)throw Error("Mismatched learner");
const file=r=>root+"batch-"+(r%6)+".json";
const prior=existsSync(file(round-1))?read(file(round-1)).archive:[];
const queue=[],archive=[],rows=[],pairs=[],counts={};
for(let i=0;i<40;i++){
  const {options:o}=scenario(1330000000+round*60+i);
  if(blocked.has(identity(o)))continue;
  o.maxSteps=(i+round+Math.floor(i/20)*2+Math.floor(round/2))%4<2?30:80;
  o.priority="combo";
  if((i+round)%3)o.initTargetCombo=null;
  const plan=makePlan(o.board,o);
  if(analyze(plan).impossible)continue;
  queue.push({o,valid:(i+round*3)%5===0});
}
for(const [i,n] of [10,20,30,50,80].entries()){
  const example=reverseBoard(541000+round*11+i,n);
  if(!blocked.has(identity(example.o)))queue.push({...example,valid:(round+i)%5===0});
}
for(const kind of ["pure","failed","long","ceiling","strong"]){
  const pool=prior.filter(e=>e.kind===kind&&!blocked.has(identity(e.o)));
  if(pool.length)queue.push(pool.at(-1));
  if(pool.length>1)queue.push(pool[round%(pool.length-1)]);
}
for(const [i,{o,valid=false,path}] of queue.entries()){
  const seed=round*1009+i,q={board:o.board,options:o,priority:o.priority,seed,maxNodes:nodes};
  const cmp=(a,b)=>order(o,a,b);
  const run=results=>verified(o,results,true).sort(cmp);
  const pure=run(solve(q).candidates),baseRoutes=run(solve(q,await guidance(o,p.session)).candidates);
  const guided=await searchV9(q,p.session,{ms:220,valueModel:p.value,model:learner});
  const plan=makePlan(o.board,o);
  const old=path?run([evaluator(plan).verify(path.map(([r,c])=>({r,c}))) ]):[];
  const candidates=[...old,...pure,...baseRoutes,...run(guided.candidates)].sort(cmp);
  if(candidates.length){
    const ref=baseRoutes[0]??candidates[0];
    const kind=pure.length&&cmp(pure[0],ref)<0?"pure":!ref.success?"failed":
      ref.combos>=analyze(plan).goalTotalUpper?"ceiling":ref.steps>=o.maxSteps*.65?"long":"strong";
    counts[kind]=(counts[kind]??0)+1;
    const branches=run(extend(o,candidates[0],seed+83));
    let best=[...candidates,...branches].sort(cmp)[0];
    if(best.success&&best.steps>2){
      const cut={...o,maxSteps:best.steps-1};
      const shorter=solve({...q,seed:seed+71,options:cut,maxNodes:Math.ceil(nodes*.6)});
      const check=evaluator(plan);
      branches.push(...run(shorter.candidates.map(y=>check.verify(y.path)).filter(y=>y.legal)));
      best=[best,...branches].sort(cmp)[0];
    }
    if(cmp(best,ref)<0)counts.improved=(counts.improved??0)+1;
    if(!valid)archive.push({o,path:best.path,kind});
    const routes=[ref,best,...branches,...old,...candidates.slice(0,6),...candidates.slice(-4)];
    const unique=[...new Map(routes.map(r=>[JSON.stringify(r.path),r])).values()];
    const probe=await mine(o,best,seed,valid,learner,p.value);
    counts[probe.reason]=(counts[probe.reason]??0)+1;
    pairs.push(...probe.pairs);
    for(const row of samples(o,unique,seed,valid))rows.push(row);
  }
  console.log("STEP",i+1,queue.length);
}
if(!rows.length)throw Error("No comparable releases");
writeFileSync(file(round)+".tmp",JSON.stringify({round,rows,pairs,archive,counts}));
renameSync(file(round)+".tmp",file(round));
