import {timings} from "./guide.mjs";
export const labels=["","References","Ablations","Oracle","Compression","Constraints","Counterfactuals","Clusters","Profiling"];
export const arms=["pure","policy","value","r132","noReverse","noRepair","wide","restarts",
  "allocation","jitter","rotation","random","firstK","learn","v10"];
export function schedule(boards){
  const stages=labels.map(()=>[]);
  const counts={};
  for(const [index,b] of boards.entries()){
    const {set,o}=b;
    if(set==="sealed")continue;
    const i=counts[set]??0;counts[set]=i+1;
    // Rotate within each stratum so e.g. every fifth board doesn't always
    // sample the same rule in a five-family fixture generator.
    const pick=n=>i%n===Math.floor(i/n)%n;
    const history=set==="history",hard=set==="hard",known=set==="known",tiny=set==="tiny";
    for(const cap of tiny||known?[o.maxSteps]:[30,80]){
      const base={index,id:o.id,set,cap};
      function add(stage,props={}){
        const j={...base,...props,stage};
        j.key=[stage,index,cap,stages[stage].length].join("-");
        stages[stage].push(j);
      }
      if(tiny){add(1,{exact:true});add(5,{exact:true});continue;}
      if(known){add(1,{witness:true});add(3);}
      else{
        // All budgets are independent runs. Long runs are confined to a stratified panel.
        for(const ms of [100,500,1000,3000,10000,30000,120000,600000]){
          if(ms>3000&&!(hard||pick(10)))continue;
          if(ms>30000&&!hard)continue;
          if(ms>120000&&!pick(5))continue;
          for(const arm of index%2?["r132","v10"]:["v10","r132"])for(const rep of ms===3000?[0,1,2]:[0])
            add(1,{arm,ms,rep,seed:9001+index+rep*1000});
        }
        if(history||pick(5)){
          for(const rep of [0,1])for(const mode of ["time","work"]){
            for(let k=0;k<arms.length;k++){
              const offset=(index+rep*7+cap/10)%arms.length;
              const arm=arms[(offset+k)%arms.length];
              add(2,{arm,rep,mode,seed:12000+index+rep*1000,...(mode==="time"?{ms:3000}:{nodes:60000})});
            }
          }
        }
        if(hard||pick(4))add(3);
      }
      add(4);
      if((set==="compound"&&pick(5))||(history&&pick(8))||(hard&&pick(5))||(known&&pick(10))){
        add(5,{level:0,when:"none"});
        for(let level=1;level<=7;level++)for(const when of timings)add(5,{level,when});
      }
      add(6);add(7);
      if(history&&pick(10))add(8,{profile:true});
    }
  }
  for(const concurrency of [1,2,4])stages[8].push({stage:8,key:"8-pool-"+concurrency,concurrency});
  return stages.flat();
}
