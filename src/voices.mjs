import {artifact} from './speech.mjs';

const norm=s=>s.normalize('NFKC').replace(/[\p{P}\s]/gu,'');
const overlaps=(a,b)=>a.start<b.end&&a.end>b.start;

// Candidate-only track. The two voice indices are local to a window and
// cannot identify a recurring character. Require a second observation.
export function voiceCandidates(readings,original,ears){
  const observations=readings.concat(ears).filter(r=>r.text&&!artifact(r.text))
    .map(r=>({...r,key:norm(r.text)}));
  const keep=[];
  for(const r of observations){
    if(!r.source || r.end-r.start<350)continue;
    for(const text of r.text.split(/[。！？!?]+|\s+/u)){
      const key=norm(text);
      if(key.length<3||key.length>(r.end-r.start)*.018||!/[ぁ-んァ-ン]/u.test(key)||
         /[a-z]|字幕|チャンネル登録|ご視聴|(.{2,})\1\1/iu.test(key)||artifact(text))continue;
      const support=observations.find(b=>overlaps(b,r)&&b.key.includes(key)&&
        (b.start!==r.start||b.end!==r.end||!b.source||
         (b.source!==r.source&&(r.source==='vocal'||b.source==='vocal'))));
      if(!support)continue;
      const nearby=original.filter(b=>overlaps(b,r)).map(b=>norm(b.ja)).join('');
      if(nearby.includes(key))continue;
      const candidate={start:r.start,end:r.end,ja:text,source:r.source,
        support:support.source||'mix',overlap:!!nearby};
      const duplicate=keep.find(b=>overlaps(b,r)&&(norm(b.ja).includes(key)||key.includes(norm(b.ja))));
      if(!duplicate)keep.push(candidate);
      else if(norm(duplicate.ja).length<key.length)Object.assign(duplicate,candidate);
    }
  }
  return keep.sort((a,b)=>a.start-b.start||a.end-b.end);
}

// Flatten overlapping candidates into multi-line cues for SRT players.
export function voiceTrack(rows){
  const points=[...new Set(rows.flatMap(r=>[r.start,r.end]))].sort((a,b)=>a-b);
  const track=[];
  for(let i=1;i<points.length;i++){
    const start=points[i-1],end=points[i];
    const active=rows.filter(r=>overlaps(r,{start,end}));
    if(!active.length)continue;
    const lines=k=>active.map(r=>r[k]).join('\n');
    track.push({start,end,ja:lines('ja'),selected:lines('english')});
  }
  return track;
}
