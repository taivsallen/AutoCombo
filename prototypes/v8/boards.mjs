import {blocked as prior} from "../v7/boards.mjs";
import {identity} from "../v62/boards.mjs";
import {scenario} from "../unified/learning/scenarios.mjs";
import {makePlan} from "../unified/plan.mjs";
import {analyze} from "../unified/bounds.mjs";
import {evaluator} from "../unified/solver.mjs";
import {random} from "../unified/learning/explore.mjs";
import {verified} from "../unified/routes/fixtures.mjs";

export const blocked=new Set(prior);
export const added=[0,1,2,3,4,5,6,7,8,9,10,11,12,14,15,18].map((family,i)=>{
  for(let j=0;j<100;j++){
    const {options:o,family:name}=scenario(1980000000+i*20+family+j*1280);
    o.id="v8-"+name;o.priority="combo";
    if(i%2===0)o.initTargetCombo=null;
    if(blocked.has(identity(o))||analyze(makePlan(o.board,{...o,maxSteps:30})).impossible)continue;
    blocked.add(identity(o));return o;
  }
  throw Error("No admissible V8 fixture "+family);
});

// Start with ten horizontal triples. Scramble by a single reversible drag.
// No copy, diagonal or fixed marks. Validate the forward witness independently.
export function reverseBoard(seed,n){
  const rand=random(seed),colors=[0,1,2,3,4,5];
  for(let i=5;i;i--){const j=rand(i+1);[colors[i],colors[j]]=[colors[j],colors[i]];}
  const board=Array.from({length:6},(_,r)=>Array.from({length:6},(_,c)=>colors[(r*2+Math.floor(c/3))%6]));
  let r=1+rand(5),c=rand(6);
  const path=[[r,c]];
  for(let i=0;i<n;i++){
    const prev=path.at(-2);
    const choices=[[r+1,c],[r-1,c],[r,c+1],[r,c-1]].filter(([a,b])=>a>=1&&a<=5&&b>=0&&b<6&&
      (!prev||a!==prev[0]||b!==prev[1]));
    const [a,b]=choices[rand(choices.length)];
    [board[r][c],board[a][b]]=[board[a][b],board[r][c]];
    r=a;c=b;path.push([r,c]);
  }
  const o={...scenario(0).options,id:"reverse-"+seed,board,maxSteps:n<=30?30:80,
    useRow0:false,diagonal:false,diagonalPercent:0,priority:"combo",initTargetCombo:null,skyfall:false};
  const y=evaluator(makePlan(board,o)).verify(path.reverse().map(([r,c])=>({r,c})));
  const witness=verified(o,[y],true)[0];
  if(!witness.success||witness.combos!==10)throw Error("Bad reverse witness");
  return {o,path:witness.path};
}

export const diagnostics=Array.from({length:10},(_,i)=>{
  const e=reverseBoard(840071+i,[10,20,30,50,80][i%5]);
  if(blocked.has(identity(e.o)))throw Error("Duplicate reverse fixture");
  blocked.add(identity(e.o));
  return e;
});
