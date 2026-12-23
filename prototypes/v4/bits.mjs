// Low bit is (row 1, col 0). Exclude row 0 and encode only first-wave eligible beads.
const ALL=0x3fffffff, LEFT=0x01041041, RIGHT=LEFT<<5;
export function pop(x){
  x-=(x>>>1)&0x55555555;
  x=(x&0x33333333)+((x>>>2)&0x33333333);
  return (((x+(x>>>4))&0x0f0f0f0f)*0x01010101)>>>24;
}
export function component(mask){
  let set=mask&-mask;
  for(;;){
    const next=set|((((set&~RIGHT)<<1)|((set&~LEFT)>>>1)|(set<<6)|(set>>>6))&mask);
    if(next===set)return set;
    set=next;
  }
}
export function clearMask(m,rule){
  const n=rule.min;
  if(n===1)return m;
  if(rule.mode==="connected"){
    let result=0;
    while(m){
      const g=component(m);
      if(pop(g)>=n)result|=g;
      m^=g;
    }
    return result;
  }
  // Mark the beginning of each run and expand to include overlapping lines.
  let h=m&(((1<<(7-n))-1)*LEFT),v=m;
  for(let k=1;k<n;k++){h&=m>>>k;v&=m>>>(6*k);}
  let result=h|v;
  for(let k=1;k<n;k++)result|=(h<<k)|(v<<(6*k));
  return result&ALL;
}
export function masks(cells,wave=0){
  const bits=[0,0,0,0,0,0];
  for(let j=6;j<36;j++){
    const v=cells[j];
    if(v>=0&&(v<1000||(wave&&v>=2000)))bits[v%10]|=1<<(j-6);
  }
  return bits;
}
export function update(bits,s,t){
  const a=t.at,b=s.at;
  if(s.cells[a]===t.cells[a]&&s.cells[b]===t.cells[b])return bits;
  const next=bits.slice();
  for(const j of [a,b]){
    if(j<6)continue;
    const bit=1<<(j-6),before=s.cells[j],after=t.cells[j];
    if(before>=0&&before<1000)next[before%10]&=~bit;
    if(after>=0&&after<1000)next[after%10]|=bit;
  }
  return next;
}
function metadata(mask,orb){
  const top=Math.floor((31-Math.clz32(mask&-mask))/6);
  const bottom=Math.floor((31-Math.clz32(mask))/6);
  const cols=(mask|(mask>>>6)|(mask>>>12)|(mask>>>18)|(mask>>>24))&63;
  const left=31-Math.clz32(cols&-cols);
  return {mask,orb,size:pop(mask),width:32-Math.clz32(cols)-left,height:bottom-top+1,
    pattern:mask>>>(top*6+left),wave:0,cascade:0};
}
export function engine({limits}){
  // Position of other colors does not affect this color's first-wave matches.
  const memo=Array.from({length:6},()=>new Map());
  function color(orb,m){
    const map=memo[orb];
    let entry=map.get(m);
    if(entry)return entry;
    const cleared=clearMask(m,limits.rules[orb]),groups=[];
    for(let left=cleared;left;){
      const part=component(left);
      groups.push(metadata(part,orb));
      left^=part;
    }
    const affinity=2*pop(m&(m>>>1)&~RIGHT)+pop(m&(m>>>2)&~(RIGHT|RIGHT>>>1))+
      2*pop(m&(m>>>6))+pop(m&(m>>>12));
    entry={groups,cleared,affinity};
    if(map.size>=16384)map.clear();
    map.set(m,entry);
    return entry;
  }
  function settle(cells,bits=masks(cells)){
    let board=cells,affinity=0;
    const groups=[];
    for(let wave=0;;wave++){
      let clear=0;
      for(let orb=0;orb<6;orb++){
        const m=bits[orb];
        if(!m)continue;
        const part=color(orb,m);
        if(!wave)affinity+=part.affinity;
        clear|=part.cleared;
        for(const g of part.groups)groups.push(wave?{...g,wave,cascade:1}:g);
      }
      if(!limits.skyfall||!clear)break;
      if(!wave)board=cells.slice();
      for(let c=0;c<6;c++){
        let w=30+c;
        for(let i=w;i>=6;i-=6){
          if(board[i]<0||(clear&(1<<(i-6))))continue;
          board[w]=board[i];w-=6;
        }
        for(;w>=6;w-=6)board[w]=-1;
      }
      bits=masks(board,wave+1);
    }
    return {groups,affinity};
  }
  return {settle};
}
