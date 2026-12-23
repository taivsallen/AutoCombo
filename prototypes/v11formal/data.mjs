import {join} from "node:path";
import {read} from "./models.mjs";
import {restore} from "../v11/run.mjs";
import {identity} from "../v62/boards.mjs";
import {rotating} from "../v63/boards.mjs";
import {context,compare,ids} from "../v11/core.mjs";
import {context as neural} from "../unified/learning/features.mjs";
import {input} from "./models.mjs";
import {layouts} from "./structure.mjs";
import {digest} from "../v7/models.mjs";
export const dir="reports/performance/v11/2026-12-20T02-41-10-756Z";
const run=read(join(dir,"progress.json"));
if(!run.finished||run.signature!=="af63f64d3a4cced784c3b4d01fe181df77bd7b9a5192818b748f0f9afc984d63")throw Error("V11 Research mismatch");
export const boards=read(join(dir,"boards.json")),jobs=read(join(dir,"jobs.json"));
const testSet=new Set(jobs.filter(j=>j.stage===2).map(j=>j.index));
export const testBoards=boards.filter((_,i)=>testSet.has(i));
export const sources=jobs.filter(j=>j.stage===6&&!testSet.has(j.index)&&j.set!=="known");
export const reserved=new Set([...boards.map(b=>identity(b.o)),...rotating.map(identity)]);
export const validation=o=>parseInt(digest(identity(o)).slice(0,6),16)%6===0;
export function load(j){
  return restore(join(dir,"stage-"+j.stage,j.key+".json"),j,run.signature);
}
export function examples(o,data,valid){
  const c=context(o),ctx=neural(c.plan,o),layout=layouts(c.plan),rows=[];
  function group(s,choices,kind){
    const options=choices.filter(x=>x.best).sort((x,y)=>compare(x.best,y.best));
    if(options.length<2||!compare(options[0].best,options.at(-1).best))return;
    const candidates=[];
    for(const choice of options){
      const t=s?c.g.step(s,choice.to):c.g.roots.find(x=>x.at===choice.at);
      if(!t||choice.cells&&choice.cells.some((v,i)=>v!==t.cells[i]))throw Error("Mismatch in "+o.id);
      const {ev,affinity}=c.evaluate(t),x=input(ctx,c.plan,t,ev,affinity,layout(t));
      if(!x.every(Number.isFinite))throw Error("Nonfinite input "+o.id);
      const y=choice.best;
      candidates.push({x:Buffer.from(Int8Array.from(x,v=>Math.round(v*32)).buffer).toString("base64"),
        target:[+!compare(y,options[0].best),+y.success,y.combos/10,y.steps/80]});
    }
    rows.push({board:identity(o),cap:o.maxSteps,valid,kind,candidates});
  }
  group(null,data.starts,"root");
  for(const p of data.points){
    const s=c.trace(ids(p)).at(-1);
    group(s,p.choices,p.firstLossParent?"loss":p.depth<5?"early":"late");
  }
  return rows;
}
if(testBoards.length!==130||sources.length!==400||testBoards.some(b=>rotating.some(o=>identity(b.o)===identity(o))))
  throw Error("Unexpected research partition");
