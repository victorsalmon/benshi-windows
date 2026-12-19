import {scenes} from './subtitles.mjs';
import {retrieve} from './language.mjs';
export function groupDialogue(rows,cuts){
  const groups = scenes(rows,cuts);
  // Split dense conversations at inference boundaries, keeping actor labels and
  // the previous turns within the same scene only.
  const windows=[];
  for(const scene of groups) {
    const hints=retrieve(scene);
    scene.forEach((r,i)=>{ r.hints=hints[i]; });
    let start=0;
    while(start<scene.length) {
      let end=start,chars=0;
      while(end<scene.length && end-start<12) {
        const cost=scene[end].ja.length*3+JSON.stringify(scene[end].hints).length;
        if(end>start && chars+cost>2450) break;
        chars+=cost;
        end++;
      }
      windows.push({group:scene.slice(start,end),prior:scene.slice(Math.max(0,start-3),start),following:scene.slice(end,end+2),next:scene.slice(end,end+2).map(r=>r.ja)});
      start=end;
    }
  }
  return {groups,windows};
}
