import {schedule} from "../v10/suite.mjs";
import {blocked,reverseBoard,diagnostics} from "../v10/boards.mjs";
import {identity} from "../v62/boards.mjs";
import {scenario} from "../unified/learning/scenarios.mjs";
import {makePlan} from "../unified/plan.mjs";
import {analyze} from "../unified/bounds.mjs";
import {distance} from "./core.mjs";
export function fixtures(){
  const used=new Set(blocked);
  const boards=schedule().filter(j=>j.name==="r132"&&j.options.maxSteps===30)
    .map(j=>({set:"history",o:j.options,cohort:j.group}));
  const add=(set,n,families,start)=>{
    for(let i=0;i<n;i++){
      for(let retry=0;;retry++){
        if(retry>500)throw Error("Fixture generation "+set+i);
        const {options:o}=scenario(start+i*20+families[i%families.length]+retry*20020);
        o.priority="combo";o.id=set+"-"+i;
        if(set==="tiny"){
          o.maxSteps=4+i%3;o.diagonal=false;o.diagonalPercent=0;
          o.useRow0=false;o.initTargetCombo=null;
        }else if(i%3===0)o.initTargetCombo=null;
        if(set==="hard"){
          o.diagonal=false;o.diagonalPercent=0;
          if(!o.board.flat().some(v=>[1,2].includes(Math.floor(v/100)%10))){
            o.board[1][0]+=100;o.board[5][5]+=200;
          }
        }
        if(used.has(identity(o))||analyze(makePlan(o.board,{...o,maxSteps:30})).impossible)continue;
        used.add(identity(o));boards.push({set,o});break;
      }
    }
  };
  add("general",100,[0,1,2,3,4,14,15,17,19,0],2120000000);
  add("compound",100,[5,6,7,8,9,10,11,12,13,18],2140000000);
  add("hard",50,[12,13,16,18,11],2160000000);
  add("tiny",50,[0,14,15,19,0],2180000000);
  for(const e of diagnostics)boards.push({set:"known",...e});
  for(let i=0,seed=1140071;i<70;seed++){
    const e=reverseBoard(seed,[10,20,30,50,80][i%5]);
    if(used.has(identity(e.o)))continue;
    used.add(identity(e.o));boards.push({set:"known",...e});i++;
  }
  add("sealed",100,Array.from({length:20},(_,i)=>i),2200000000);
  if(boards.length!==580||new Set(boards.map(b=>identity(b.o))).size!==580||
     new Set(boards.map(b=>b.o.id)).size!==580)throw Error("Fixture collision");
  return boards;
}
export function stepFloor(plan){
  const {starts,ends,percent}=plan.limits;
  return starts.length&&ends.length?Math.max(1,distance(starts[0],ends[0],percent>0)):1;
}
