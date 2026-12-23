import {gateBoards} from "../v63/boards.mjs";

// Screen once. Partition the eight boards between the two timed decisions
// so a second success on a single board cannot promote a candidate.
export function gateSelection(round,fixed,screen,repeat){
  const selection=gateBoards(round,fixed);
  if(screen)return selection;
  const offset=(round+Number(repeat))%2*2,fresh=repeat?6:4;
  return [selection[offset],selection[offset+1],selection[fresh],selection[fresh+1]];
}
