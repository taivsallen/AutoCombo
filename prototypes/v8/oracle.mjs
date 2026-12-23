// Offline only. Fixed-width replay of V7's heuristic beam, one pass without
// periodic ONNX policy batches, repair or reverse. Never imported by a solver.
import {rotating} from "../v63/boards.mjs";
import {read,base} from "./models.mjs";
import {makePlan} from "../unified/plan.mjs";
import {space,pathOf,boardKey} from "../unified/routes/moves.mjs";
import {compare,evaluator} from "../unified/solver.mjs";
import {verified} from "../unified/routes/fixtures.mjs";
import {guide} from "../v7/goals.mjs";
import {evaluations,dominance} from "../v7/states.mjs";
import {masks,update} from "../v4/bits.mjs";
import {estimate} from "../v51/search.mjs";
import {features} from "../v51/features.mjs";
import {shortlist} from "../v5/search.mjs";
import {writeFileSync,mkdirSync} from "node:fs";
const weights=base().value;
function probe(o,route,delay,instant=22){
  const plan=makePlan(o.board,o),g=space(plan),cache=evaluations(plan);
  const check=evaluator(plan),goal=guide(plan,17),seen=dominance(g,plan.limits.percent);
  const key=String.fromCharCode(...route.map(([r,c])=>6*r+c)),width=80;
  let layer=g.roots,best,first=null,hit=false,expanded=0;
  for(const s of layer)s.bits=masks(s.cells);
  for(let d=1;d<=o.maxSteps&&layer.length;d++){
    const next=[],active=new Set();
    for(const s of layer)for(const to of g.neighbors[s.at]){
      expanded++;
      const t=g.step(s,to);
      if(!t)continue;
      t.key=boardKey(t.cells);
      const id=t.key+String.fromCharCode(t.at,+t.top,+t.stop,plan.limits.percent<100?t.diag:0);
      if(active.has(id)||seen.dominated(t,t.key))continue;
      active.add(id);
      t.bits=update(s.bits,s,t);
      const {ev,affinity,groups}=cache.lookup(t,t.key);
      if(g.releasable(t)){
        if(t.path===key)hit=true;
        const rank=ev.rank.slice();rank[rank.length-1]=-d;
        if(!best||compare({rank},best)<0)best=check.verify(pathOf(t));
      }
      if(t.stop||d===o.maxSteps)continue;
      const [combo,h,m]=estimate(features(plan,t,ev,affinity),weights);
      const gap=goal.gap(groups);
      t.signature=ev.signature;
      t.score=ev.combos*instant+affinity*2-12*ev.error+35*Number(ev.success)
        -10*Math.max(0,t.diag-d*plan.limits.percent/100)+15*(combo-ev.combos)+24*h-m-8*gap;
      t.goalScore=.35*t.score-7*goal.distance(t.bits)-12*gap-5*ev.error;
      next.push(t);
    }
    const direct=goal.targets.length?next.slice().sort((a,b)=>b.goalScore-a.goalScore).slice(0,18):[];
    const wanted=next.find(t=>key.startsWith(t.path));
    const chosen=[...new Set([...direct,...shortlist(next,width)])].slice(0,width);
    if(!first&&!hit&&!chosen.includes(wanted))first={depth:d,why:wanted?"width":"merged",rank:wanted?next.indexOf(wanted)+1:null};
    if(wanted&&d>delay&&!chosen.includes(wanted))chosen[chosen.length-1]=wanted;
    layer=chosen;
    for(const s of layer)seen.remember(s,s.key);
  }
  if(best)verified(o,[best],true);
  return {first,hit,expanded,rank:best?.rank};
}
const rows=[];
for(const r of read("prototypes/v8/frozen/witnesses.json")){
  const o={...rotating.find(x=>x.id===r.id),maxSteps:r.cap,initTargetCombo:null,priority:"combo"};
  const ref=r.candidate;
  const replay=evaluator(makePlan(o.board,o)).verify(ref.path.map(([r,c])=>({r,c})));
  if(!replay.legal||!replay.success||compare(replay,ref))throw Error(o.id);
  const plain=probe(o,ref.path,Infinity),early=probe(o,ref.path,0);
  const late=plain.first?.depth<=4?plain:probe(o,ref.path,4);
  // Cancel the -15*ev.combos in the value correction as well.
  const ablate=probe(o,ref.path,Infinity,15);
  rows.push({id:o.id,cap:r.cap,plain,early,late,ablate});
  console.log(o.id,r.cap,plain.first,plain.hit,late.hit,early.hit,compare(early,plain));
}
for(const cap of [30,80]){
  const batch=rows.filter(r=>r.cap===cap);
  for(const key of ["plain","ablate","late","early"]){
    const tally=[0,0,0];
    for(const r of batch)tally[1+Math.sign(compare(r[key],r.plain))]++;
    console.log(cap,key,"exact",batch.filter(r=>r[key].hit).length,"win/tie/loss",tally.join("/"));
  }
}
mkdirSync("reports/performance/v8",{recursive:true});
writeFileSync("reports/performance/v8/oracle.json",JSON.stringify(rows,null,2));
