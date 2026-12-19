import {align} from './restoration.mjs';

const clean=text=>text.replace(/^(?:language [^<]+)?<asr_text>/i,'').trim();
const norm=text=>clean(text).normalize('NFKC').replace(/[\p{P}\s]/gu,'');
// Han characters alone are ambiguous in automatic multilingual decoding.
// Keep these readings in the audit file, but require kana for automatic use.
const japanese=/[ぁ-んァ-ン]/u;
function corroborates(text,other){
  for(let i=0;i+3<=text.length;i++)if(other.includes(text.slice(i,i+3)))return true;
  return false;
}
const outro=/^(?:ご?視聴(?:していただき|いただき)?ありがとうございました|チャンネル登録(?:を)?お願いします|ご清聴ありがとうございました|字幕(?:作成|提供).{0,20})$/u;

export function artifact(text){
  const s=norm(text);
  if(outro.test(s))return 'Possible inserted credits';
  if(/(.{1,16})\1{6,}/u.test(s))return 'Repeated fragment';
  if(/^(?:[♪♫♬〜~ー]+|\[?音楽\]?)$/u.test(s))return 'Non-dialogue';
  return '';
}

// A VAD time map can bridge a long gap with one short cue. Use only
// independent speech wholly inside uncovered time. Never borrow across cuts.
export function reconcile(rows,readings){
  const blocks=readings.map(b=>({...b,text:clean(b.text)})).filter(b=>
    b.end>b.start && japanese.test(b.text) && !artifact(b.text) &&
    norm(b.text).length<=Math.max(12,(b.end-b.start)*.022));
  const aligned=align(rows,blocks);
  for(const r of aligned){
    const nearby=blocks.filter(b=>b.start<r.end && b.end>r.start).map(b=>norm(b.text)).join('');
    const text=norm(r.ja);
    // Character alignment alone can match two distant turns in a quiet scene.
    if(r.selectable && !nearby.includes(norm(r.alternative)))r.selectable=false;
    const issue=artifact(r.ja);
    if(issue && (!nearby.includes(text)||issue==='Repeated fragment')){
      r.possibleLoop=true;
      r.reason=issue;
    }
    if(!r.possibleLoop && r.end-r.start>12000 && text.length<(r.end-r.start)*.0015){
      const matching=blocks.filter(b=>b.start<r.end && b.end>r.start && corroborates(text,norm(b.text)));
      r.uncertain=true;
      if(matching.length){
        const first=matching[0],last=matching.at(-1);
        const start=Math.max(r.start,first.start),end=Math.min(r.end,last.end);
        r.reason='Long cue anchored to corroborating speech. Check timing';
        if(end-start>=750){r.start=start;r.end=end;}
      }else{
        r.reason='Sparse speech over a long interval';
        r.possibleLoop=true;
      }
    }
    if(!r.possibleLoop && text.length>16 && text.length>(r.end-r.start)*.025){
      r.reason='High character rate';
      r.uncertain=true;
    }
  }
  // Preserve short repeated calls. Mark long runs even when the second
  // recognizer was silent, or confirmed the phrase only once.
  for(let i=0;i<aligned.length;){
    let j=i+1;
    const t=norm(aligned[i].ja);
    while(j<aligned.length && norm(aligned[j].ja)===t && aligned[j].start-aligned[j-1].end<1500)j++;
    if(t.length>=2 && j-i>=6){
      const nearby=blocks.filter(b=>b.end>aligned[i].start && b.start<aligned[j-1].end);
      const hits=nearby.reduce((n,b)=>n+norm(b.text).split(t).length-1,0);
      if(hits<(j-i)/2)for(let k=i;k<j;k++){
        aligned[k].possibleLoop=true;
        aligned[k].reason='Uncorroborated repetition';
      }
    }
    i=j;
  }
  const result=[];
  function fill(start,end,source){
    for(const b of blocks){
      if(b.start<start || b.end>end || b.start<(result.at(-1)?.end??0))continue;
      if(!source && norm(b.text).length<2)continue;
      result.push({start:b.start,end:b.end,ja:b.text,whisper:source?.ja??'',alternative:b.text,
        uncertain:true,recovered:true,reason:source?.reason??(source?'Repeated Whisper cue':'Missing Whisper cue')});
    }
  }
  let t=0;
  for(let i=0;i<aligned.length;){
    const r=aligned[i];
    fill(t,r.start);
    if(!r.possibleLoop){
      result.push(r);
      t=r.end;
      i++;
      continue;
    }
    let j=i+1;
    while(j<aligned.length && aligned[j].possibleLoop && aligned[j].start-aligned[j-1].end<1500)j++;
    t=aligned[j-1].end;
    const before=result.length;
    fill(r.start,t,r);
    if(before===result.length && r.reason!=='Non-dialogue'){
      result.push({...r,whisper:r.ja,ja:'[unclear]',alternative:'',uncertain:true,selectable:false,
        end:Math.min(t,r.start+3000)});
    }
    i=j;
  }
  fill(t,Infinity);
  return result;
}

// Only propose lines supported by both recognizers in a completely empty span.
export function additions(rows,candidates,ears,dict){
  const sound=text=>dict.tokens(text).map(t=>t.reading||t.surface_form).join('')
    .replace(/[ぁ-ん]/gu,c=>String.fromCharCode(c.charCodeAt(0)+96));
  const out=[];
  for(const r of candidates){
    const s=norm(r.ja), duration=r.end-r.start;
    if(duration<350||duration>9500||s.length<2||s.length>duration*.021||!japanese.test(s)||
       artifact(s)||/次の動画|チャンネル登録|ご視聴|高評価よろしく|(.{2,})\1\1/u.test(s))continue;
    if(rows.some(t=>t.start<r.end&&t.end>r.start)||r.start<(out.at(-1)?.end??0))continue;
    const reading=dict?sound(s):'';
    if(!ears.some(b=>{
      if(b.start>=r.end||b.end<=r.start||artifact(b.text))return false;
      if(s.length>=3&&norm(b.text).includes(s))return true;
      return reading.length>=3&&/^[ァ-ンー]+$/u.test(reading)&&
        clean(b.text).split(/[、。？！!?，,\s]+/u).some(x=>x&&japanese.test(x)&&sound(norm(x))===reading);
    }))continue;
    if([...rows,...out].some(t=>Math.min(Math.abs(t.end-r.start),Math.abs(t.start-r.end))<1200&&
       norm(t.ja).includes(s)))continue;
    out.push({...r,recovered:true});
  }
  return out;
}
export function hasGap(rows,{start,end}){
  let cursor=start;
  for(const r of rows){
    if(r.start-cursor>=1500)return true;
    cursor=Math.max(cursor,r.end);
  }
  return end-cursor>=1500;
}
