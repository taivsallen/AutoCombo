import assert from "node:assert/strict";
import {readFileSync,writeFileSync,renameSync,existsSync} from "node:fs";
import {join} from "node:path";
import {createHash} from "node:crypto";

export const digest=s=>createHash("sha256").update(s).digest("hex");
export const widths=[50,100,150,200,250,350,500,750,1000,1500,2000,3000];
export const times=[3000,8000,20000];
export function plan(boards){
  const blocks=[];
  for(let rep=0;rep<2;rep++) for(const [i,{o,set}] of boards.entries()){
    const constrained=!!(o.specials?.some(s=>s.type!=="none")||o.ruleProfile?.requirements?.length||
      (o.initTargetCombo!=null&&o.initTargetCombo>=0));
    for(const cap of [30,80]) for(const mode of ["steps","combo"]){
      const shift=i*5+(cap===80?3:0)+(mode==="steps"?7:0);
      for(let t=0;t<times.length;t++){
        const ms=times[(shift+(rep?2-t:t))%3];
        // One paired block. Mirror width order for the second seed.
        blocks.push(widths.map((_,k)=>({
          i,id:o.id,set,seed:12000+i+rep*1000,rep,cap,mode,constrained,ms,
          beamWidth:widths[(shift+times.indexOf(ms)+(rep?widths.length-1-k:k))%widths.length],
          maxNodes:50000,level:1
        })));
      }
    }
  }
  return blocks;
}
export function save(file,content){
  const tmp=file+"."+process.pid+".tmp";
  writeFileSync(tmp,content,{flush:true});
  renameSync(tmp,file);
}
// Replace at most one small block on disk after each verified trial.
export function checkpoint(dir,index,rows,signature){
  const body=JSON.stringify(rows);
  save(join(dir,index+".json"),JSON.stringify({signature,checksum:digest(body),rows}));
}
export function restore(dir,blocks,signature){
  return blocks.map((jobs,i)=>{
    const file=join(dir,i+".json");
    if(!existsSync(file))return [];
    const {rows,checksum,signature:stored}=JSON.parse(readFileSync(file,"utf8"));
    assert(stored===signature&&Array.isArray(rows)&&rows.length<=jobs.length&&
      digest(JSON.stringify(rows))===checksum,"Invalid checkpoint "+file);
    rows.forEach((row,j)=>{
      for(const [k,v] of Object.entries(jobs[j]))assert.equal(row[k],v,file+" mismatched "+k);
      assert(Number.isFinite(row.elapsed)&&typeof row.legal==="boolean"&&
        (!row.legal||Array.isArray(row.rank)&&row.path?.length===row.steps+1),file);
    });
    return rows;
  });
}
