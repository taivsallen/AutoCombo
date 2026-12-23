import test from "node:test";
import assert from "node:assert/strict";
import {schedule,names} from "./trial.mjs";
import {report} from "./performance-report.mjs";

test("eight matched boards at both caps, with balanced engine order",()=>{
  const jobs=schedule();
  assert.equal(jobs.length,64);
  const byId=new Map();
  for(let i=0;i<jobs.length;i+=4){
    const group=jobs.slice(i,i+4);
    assert.deepEqual(group.map(j=>j.name).sort(),[...names].sort());
    const {maxSteps,...board}=group[0].options;
    for(const job of group)assert.deepEqual(job.options,group[0].options);
    if(maxSteps===30)byId.set(board.id,board);
    else {assert.equal(maxSteps,80);assert.deepEqual(board,byId.get(board.id));}
  }
  assert.equal(byId.size,8);
  for(const name of names)for(let i=0;i<4;i++)
    assert.equal(jobs.filter((j,index)=>index%4===i&&j.name===name).length,4);
});

test("report scores fewer combos as a loss and counts steps on matched solves only",()=>{
  const jobs=schedule(true);
  const boards=jobs.filter(j=>j.name==="plain").map(j=>j.options);
  const results=jobs.map(({name,options:o})=>{
    const combos=name==="v4"?8:7,steps=name==="v51"?10:15;
    return {id:o.id,cap:o.maxSteps,name,verified:name==="v5"?0:1,success:name!=="v5",
      combos,steps,rank:[1,combos,-steps],elapsed:20};
  });
  const text=report({boards,results});
  assert.ok(text.includes("|無模型 V4|1／0／0|0／1／0|1／0／0|5|"));
  assert.ok(text.includes("|有模型 V4|0／0／1|0／0／1|0／0／0|—|"));
  assert.ok(text.includes("|V5|1／0／0|0／0／0|0／0／0|—|"));
});
