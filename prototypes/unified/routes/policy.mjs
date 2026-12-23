// Budgets and guidance affect exploration only. Feasibility belongs to the plan.
export function searchPolicy({priority="combo", level=1, beamWidth=440}={}) {
  if (!Number.isInteger(level) || level<1 || level>5 ||
      !["combo","steps"].includes(priority) || !Number.isInteger(beamWidth) || beamWidth<1)
    throw new RangeError("Invalid search settings");
  const short = priority==="steps", more = level-1;
  return {
    short, width:beamWidth, proposals:1600+more*800,
    near:(short?8:6)+more, high:(short?2:4)+more,
    route:(short?0.20:0.15)+more*0.01, breadth:short?0.32:0.21,
    repair:(short?2000:1200)+more*700, repairShare:short?0.045:0.025,
    focusNodes:75000+more*25000, depthNodes:2500000+more*500000,
    reverseNodes:50000000+more*5000000,
  };
}
