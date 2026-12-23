import {scenario} from "../unified/learning/scenarios.mjs";
import {fixtures} from "../unified/routes/fixtures.mjs";

export const identity=o=>o.board.flat().map(v=>v%10).join(",");
export const fresh=[0,19,1,3,5,8,14,7].map((family,i)=>{
  const {options:o}=scenario(1437100000+20*i+family);
  o.id="fresh-"+["normal","no-skyfall","row0","marks","ordered","cross","connected","equal"][i];
  o.priority="combo";o.initTargetCombo=null;
  if(i===0){o.diagonal=false;o.diagonalPercent=0;}
  if(i===1)o.skyfall=false;
  if(i===5){o.skyfall=true;o.specials.push({type:"clearCount",clearCount:5});}
  return o;
});
const used=new Set(fixtures.map(f=>identity(f.options)));
for(const o of fresh){
  if(used.has(identity(o)))throw Error("Duplicate holdout board");
  used.add(identity(o));
}
