import {reserved} from "../v63/boards.mjs";
import {fresh} from "../v62/boards.mjs";
import {scenario} from "../unified/learning/scenarios.mjs";
import {fixtures} from "../unified/routes/fixtures.mjs";
import {makePlan} from "../unified/plan.mjs";
import {space,pathOf} from "../unified/routes/moves.mjs";
import {projection} from "../unified/routes/targets.mjs";
import {compare,evaluator} from "../unified/solver.mjs";
import {compareBySteps} from "../../src/solver/unifiedSearch.js";
import {engine,masks,update} from "../v4/bits.mjs";
import {features} from "./features.mjs";
import {writeFileSync} from "node:fs";

const key=b=>b.flat().map(v=>v%10).join("");
const seen=new Set(fixtures.map(f=>key(f.options.board))),rows=[];
if(["v63","v64"].includes(process.env.COMBO_ENGINE))for(const o of reserved)seen.add(key(o.board));
if(["v62","v63","v64"].includes(process.env.COMBO_ENGINE))for(const o of fresh)seen.add(key(o.board));
const generation=Number(process.argv[3]??0);
let seed=519+generation;
const pick=n=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)%n);
const count=generation?200:800;
for(let i=0;i<count;i++){
  if(generation && i%20===0)console.log("STEP",i,count);
  const o=scenario((generation?5000000+generation*200:730000)+i).options;
  if(seen.has(key(o.board)))continue;
  seen.add(key(o.board));
  if(Math.floor(i/20)%2===0)o.initTargetCombo=null;
  const plan=makePlan(o.board,o),g=space(plan),fast=engine(plan),project=projection(plan),verify=evaluator(plan);
  const order=o.initTargetCombo==null?compare:(a,b)=>compareBySteps(a,b,o.initTargetCombo);
  function children(layer){
    const list=[],used=new Set();
    for(const s of layer)for(const a of g.neighbors[s.at]){
      const t=g.step(s,a);
      if(!t||used.has(g.key(t)))continue;
      used.add(g.key(t));t.bits=update(s.bits,s,t);
      const {groups,affinity}=fast.settle(t.cells,t.bits);
      t.ev=project.evaluate(groups);t.affinity=affinity;
      t.score=t.ev.combos*12+affinity-10*t.ev.error+30*Number(t.ev.success)+pick(10);
      list.push(t);
    }
    return list.sort((a,b)=>b.score-a.score);
  }
  for(const s of g.roots)s.bits=masks(s.cells);
  let layer=g.roots;
  for(let depth=1;depth<=Math.min(32,o.maxSteps-1)&&layer.length;depth++){
    layer=children(layer).filter(t=>!t.stop).slice(0,8);
    if(depth%3!==1||!layer.length)continue;
    for(const s of new Set([layer[0],layer[pick(layer.length)]])){
      let beam=[s],best;
      for(let j=0;j<6&&beam.length;j++){
        const next=children(beam);
        for(const t of next){
          if(!g.releasable(t))continue;
          const rank=t.ev.rank.slice();rank[rank.length-1]=-t.depth;
          const y={...t.ev,rank,steps:t.depth,initialCombos:t.ev.first,target:!!rank.at(-3)};
          if(!best||order(y,best)<0){
            const candidate=verify.verify(pathOf(t));
            if(candidate.legal)best=candidate;
          }
        }
        beam=next.filter(t=>!t.stop).slice(0,4);
      }
      if(best)rows.push([i,...features(plan,s,s.ev,s.affinity),best.combos/10,+best.success,(best.steps-s.depth)/6]);
    }
  }
}
writeFileSync(process.argv[2],JSON.stringify(rows));
if(generation)console.log("STEP",count,count);
else console.log(rows.length,"verified continuations");
