import {filmBible,compareAudio,regions} from './guardrails.mjs';
import {artifact} from './speech.mjs';

export async function retrySpeech(rows,ranges,decode,log,save,progress){
  const audit=[];
  const work=ranges.flatMap(({start,end})=>regions(rows,start,end));
  for(const [i,windows] of work.entries()){
    progress(28+7*i/work.length,'Rechecking audio '+(i+1)+'/'+work.length);
    const target=rows.filter(r=>r.start<windows[0].end && r.end>windows[0].start);
    const tracks=[];
    for(const w of windows){
      const track=await log.unit('retry-'+w.start+'-'+w.end,w,()=>decode(w));
      tracks.push(track.filter(t=>!artifact(t.ja) && /[ぁ-んァ-ン]/u.test(t.ja)));
      if(tracks.length===2){
        const compact=t=>t.map(x=>x.ja).join('').replace(/[\s\p{P}]/gu,'');
        const near=t=>compact(t.filter(x=>x.start<windows[0].end&&x.end>windows[0].start));
        if(near(tracks[0]) && near(tracks[0])===near(tracks[1]))break;
      }
    }
    compareAudio(target,tracks);
    audit.push({windows:windows.slice(0,tracks.length),tracks});
    save('audio-review.json',audit);
  }
  save('audio-review.json',audit);
}

export async function clarify(rows,windows,glossary,compute,log,save,progress,plan){
  save('film-bible.json',filmBible(rows,glossary));
  const task='Interpret ambiguous Japanese film dialogue in clear modern Japanese, not English. Each item gives a source and fallible checks. Use surrounding lines only for context. Preserve omissions, ambiguity, amounts, who did what, sarcasm and negation. Do not import facts, guess gender, supply missing names, or silently change speaker. Write one short Japanese paraphrase per source. When unsure, copy the source.';
  for(const [i,{group,prior,next}] of windows.entries()){
    const ids=group.map((r,j)=>j).filter(j=>!group[j].possibleLoop && group[j].risk.score>=40);
    if(!ids.length)continue;
    plan?.before(1);
    progress(43+8*i/windows.length,'Interpreting difficult Japanese '+(i+1)+'/'+windows.length);
    const input={context:[...prior.map(r=>r.ja),...group.map(r=>r.ja),...next],
      lines:ids.map((j,id)=>({id,source:group[j].ja,checks:group[j].risk.hits.slice(0,4).map(h=>[h.term,h.check]),
        names:group[j].known}))};
    const result=await log.unit('modern-'+i,{task,input},()=>compute(task,input,['modern'],ids.length));
    ids.forEach((j,k)=>{
      const r=group[j],text=result[k].modern.trim();
      const digits=s=>(s.normalize('NFKC').match(/\d+/g)??[]).join('/');
      if(text!==r.ja&&/[ぁ-んァ-ン]/.test(text)&&!artifact(text)&&text.length<=Math.max(26,r.ja.length*2)
        && digits(text)===digits(r.ja)&&!/[A-Za-z]{3,}/.test(text))r.modern=text;
    });
  }
  save('passage-checks.json',rows);
}
