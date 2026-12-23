import {simulator} from "../events.mjs";
import {makePlan} from "../plan.mjs";
export const types=["free","row0-entry","row0-exit","marks","mixed","ordered","count","equal",
  "cross","l","t","rect","triple","shape-count","connected","threshold","long","end","double","random"];
export function scenario(i) {
  const family=types[i%types.length], k=Math.floor(i/types.length);
  let seed=(20261217+Math.imul(i,2654435761))>>>0;
  const rand=n=>Math.floor(((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32)*n);
  const a=rand(6), b=(a+1+rand(5))%6;
  const board=Array.from({length:6},()=>Array.from({length:6},()=>rand(6)));
  const percent=[0,10,20,25,30,50,60,100][(k+i)%8];
  const orbRules=Array.from({length:6},()=>({minClear:3,clearMode:"line"}));
  const requirements=[], specials=[];
  const o={id:"new-"+i,board,diagonal:percent>0,diagonalPercent:percent,
    maxSteps:k%4<2?30:80,skyfall:!!rand(2),useRow0:!!rand(2),priority:rand(2)?"steps":"combo",
    level:1+rand(5),ruleProfile:{orbRules,requirements},specials,initTargetCombo:1+rand(7)};
  const req=(orb,size,count=1)=>({orb,size,count,match:k%3?"exact":"atLeast"});
  const equal={type:"equalFirst",equalOrbs:[a,b]};
  if(family.startsWith("row0")){
    o.useRow0=true;
    board[0][2]+=family==="row0-entry"?100:200;
    board[3][3]+=family==="row0-entry"?200:100;
    board[1][1]+=2000;
  }
  if(family==="marks"||family==="end"){
    board[2][2]+=100; board[3][4]+=220; board[1][4]+=10;
    board[3][1]+=1000; board[5][2]+=2000; board[4][4]+=20;
  }
  if(["mixed","connected","threshold"].includes(family)){
    orbRules.forEach((r,j)=>{
      r.minClear=1+(j+k)%5;
      r.clearMode=family==="connected"||family==="mixed"&&(j+k)%2?"connected":"line";
    });
    if(family==="mixed")specials.push({type:"clearCount",clearCount:5+rand(16)},equal);
  }
  if(family==="ordered"||family==="long") {
    requirements.push(req(a,5),req(b,3,k%2+1));
    if(k%2)requirements.reverse();
    board[1]=[a,a,a,a,a,b]; board[4]=[b,b,b,a,a,a];
    board[2][0]=b;board[2][1]=b;board[2][2]=b;
  }
  if(family==="count")specials.push({type:"clearCount",clearCount:3+rand(28)});
  if(family==="equal")specials.push({...equal,equalOrbs:k%4?[a,b]:[0,1,2,3,4,5]});
  if(family==="double")specials.push(equal,{type:"clearCount",clearCount:6+3*rand(4)});
  const shape=["cross","l","t","rect"].includes(family)?family:
    family==="triple"?"cross":family==="shape-count"?["cross","l","t"][rand(3)]:null;
  if(shape){
    for(const row of board.slice(1))for(let c=0;c<6;c++)row[c]=(a+1+rand(5))%6;
    const h=3+k%3,w=3+Math.floor(k/3)%3;
    const mask={cross:["010","111","010"],l:["100","100","111"],t:["111","010","010"],
      rect:Array(h).fill("1".repeat(w))}[shape];
    const x=family==="triple"?0:rand(7-mask[0].length),y=family==="triple"?1:1+rand(6-mask.length);
    mask.forEach((line,r)=>[...line].forEach((v,c)=>{if(v==="1")board[y+r][x+c]=a;}));
    specials.push(shape==="rect"?{type:"rect",rectOrb:k%2?a:-1,rectM:h,rectN:w}:
      {type:shape,orb:k%2?a:-1,count:family==="shape-count"?2+k%2:1});
    if(family==="triple"){
      board[5]=[a,a,a,b,b,b];board[1].splice(3,3,b,b,b);
      requirements.push(req(a,5),req(b,3,2));specials.push(equal);
    }
    const initial=simulator(makePlan(board,o)).settle(board.flat()).filter(g=>!g.wave);
    o.initTargetCombo=initial.length;
    if(family==="triple")specials.push({type:"clearCount",clearCount:initial.reduce((n,g)=>n+g.size,0)});
    // Scramble with reversible adjacent swaps. No solution is handed to search.
    let r=y+rand(mask.length),c=x+rand(mask[0].length);
    for(let t=0;t<2+k%5;t++){
      const [u,v]=[[1,0],[-1,0],[0,1],[0,-1]].filter(([u,v])=>r+u>=1&&r+u<6&&c+v>=0&&c+v<6)[randNeighbor(r,c)];
      [board[r][c],board[r+u][c+v]]=[board[r+u][c+v],board[r][c]];r+=u;c+=v;
    }
  }
  function randNeighbor(r,c){return rand(4-Number(r===1||r===5)-Number(c===0||c===5));}
  return {family,options:o,split:k%10===8?"valid":k%10===9?"test":"train",seed};
}

