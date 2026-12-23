import {samples} from "./samples.mjs";
import {mkdirSync,readFileSync,writeFileSync} from "node:fs";
import assert from "node:assert/strict";
import {fixtures} from "../routes/fixtures.mjs";
const dir="training_runs/unified_v2/";
mkdirSync(dir,{recursive:true});
const rows=[0,1,2].flatMap(i=>JSON.parse(readFileSync(dir+"part"+i+".json")));
const key=b=>b.flat().map(v=>v%10).join(",");
const seen=new Set(fixtures.map(f=>key(f.options.board)));
const meta={};
for(const split of ["train","valid","test"]){
  const vectors=[], families=new Set(),levels=new Set(), configs=new Set();
  let dim,boards=0,success=0;
  for(const {options:o,solution:y,family} of rows.filter(x=>x.split===split)){
    const k=key(o.board);assert.ok(!seen.has(k));seen.add(k);
    boards++;success+=+y.success;
    families.add(family);levels.add(o.diagonalPercent);
    for(const rule of o.ruleProfile.orbRules)configs.add(rule.clearMode+rule.minClear);
    dim=882; vectors.push(samples(o,y));
  }
  assert.equal(families.size,20);assert.equal(configs.size,10);assert.equal(levels.size,8);
  meta[split]={boards,success,states:Buffer.concat(vectors).length/(4*(dim+65)),dim,levels:[...levels].sort((a,b)=>a-b)};
  writeFileSync(dir+split+".bin",Buffer.concat(vectors));
}
writeFileSync(dir+"data.json",JSON.stringify(meta,null,2));
console.log(meta);
