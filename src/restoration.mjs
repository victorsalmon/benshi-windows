import {fidelity,preferNeutral,preferFaithful} from './guardrails.mjs';
import {writeSrt,stamp} from './subtitles.mjs';
import {guidance} from './language.mjs';

const cleanSpeech=s=>s.replace(/^(?:language [^<]+)?<asr_text>/i,'').trim();
const normalize=s=>cleanSpeech(s).normalize('NFKC').replace(/[\s\p{P}]/gu,'');
const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');

// Partition the second reading by minimum edit distance. Keep the raw blocks for
// omissions and uncertain boundaries. A derived partition has no word timing.
export function align(rows,blocks){
  const a=rows.map(r=>normalize(r.ja)),b=normalize(blocks.map(x=>cleanSpeech(x.text)).join(''));
  const s=a.join(''),width=b.length+1;
  if((s.length+1)*width>16000000)throw Error('Unexpectedly long speech block');
  const cost=new Uint32Array((s.length+1)*width);
  for(let j=0;j<width;j++)cost[j]=j;
  for(let i=1;i<=s.length;i++){
    cost[i*width]=i;
    for(let j=1;j<width;j++){
      const k=i*width+j;
      cost[k]=Math.min(cost[k-1]+1,cost[k-width]+1,cost[k-width-1]+Number(s[i-1]!==b[j-1]));
    }
  }
  let i=s.length,j=b.length;
  const at=[];
  while(i){
    at[i]=j;
    const k=i*width+j;
    if(j && cost[k]===cost[k-width-1]+Number(s[i-1]!==b[j-1])){i--;j--;}
    else if(cost[k]===cost[k-width]+1)i--;
    else j--;
  }
  at[0]=0;
  let offset=0;
  const output=rows.map((row,n)=>{
    const start=at[offset];
    offset+=a[n].length;
    const alternative=b.slice(start,at[offset]);
    const difference=cost[offset*width+at[offset]]-cost[(offset-a[n].length)*width+start];
    return {...row,alternative,uncertain:a[n]!==alternative,
      selectable:!!alternative && difference<=Math.max(1,a[n].length*.45) &&
        /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u.test(alternative)};
  });
  for(let i=0;i+7<a.length;i++){
    if(a[i].length<5 || a[i+1].length<5 || b.includes(a[i]) || b.includes(a[i+1]) || !b)continue;
    if(a.slice(i,i+8).every((v,j)=>v===a[i+j%2]))for(let j=i;j<i+8;j++)output[j].possibleLoop=true;
  }
  for(let start=0;start<a.length;){
    let end=start+1;
    while(end<a.length && a[start]===a[end])end++;
    if(((end-start>=4 && a[start].length>=5)||(end-start>=6 && a[start].length>=3)) && b && !b.includes(a[start])){
      for(let k=start;k<end;k++)output[k].possibleLoop=true;
    }
    start=end;
  }
  return output;
}

export async function interpret(windows,compute,log,save,progress,plan){
  const rows=[];
  for(const [i,{group,prior,next}] of windows.entries()){
    plan?.before(1);
    progress(51+18*i/windows.length,'Comparing Japanese and translating '+(i+1)+'/'+windows.length);
    const input={previous:prior.map(r=>r.ja),next,usage:guidance(group),
      lines:group.map(({ja,alternative,selectable,uncertain},id)=>({id,A:ja,B:selectable&&uncertain?alternative:undefined}))};
    // Keep tentative paraphrases out of the primary translation prompt.
    // Feed them to fidelity checks and show them alongside the source.
    const names=Object.assign({},...group.map(r=>r.names));
    if(Object.keys(names).length)input.nameReadings=names;
    const task='Translate Japanese subtitles into ENGLISH ONLY. Every english field must contain an English translation in Latin script. Never repeat Japanese or translate into Chinese. Each line has a primary reading A and possibly a noisy second reading B. Use B only for a clearly better contextual reading, never to borrow words from adjacent lines. For pick output A or B. For english translate that reading faithfully into English. Preserve names, amounts, who acts on whom and negation. Consider figurative meanings, historical register and surrounding lines. Usage hints are fallible. Never invent details. Use [unclear] for unintelligible dialogue.'+
      (input.nameReadings?' Use nameReadings for personal names in the matching Japanese only. Do not infer gender from a title like sensei.':'');
    const result=await log.unit('interpret-'+i,{task,input},()=>compute(task,input,['pick','english'],group.length));
    group.forEach((r,j)=>{
      r.raw=r.whisper??r.ja;
      if(result[j].pick==='B' && r.selectable && r.uncertain)r.ja=r.alternative;
      r.qwen=r.possibleLoop || !/[a-z0-9]/i.test(result[j].english)?'[unclear]':result[j].english;
      rows.push(r);
    });
    save('master.ja.srt',writeSrt(rows,'ja'));
    save('qwen.en.srt',writeSrt(rows,'qwen'));
    save('interpretations.json',rows);
  }
}

export function romanized(text){
  return /\b(?:desu|deshita|masu|mashita|kudasai|sorede|omae|watashi|nani|doushita|sou ka|da ne|da yo|ja nai|wo|tte|nanka|nara|natte|nanda|arigatou|gozaimasu|shita|dakedo|suru|konna|sonna|sugoi)\b/i.test(text)
    || (text.match(/\b(?:wa|ga|kara|san|dake|ka|ni|ne|mo|nda|yo|deshou|de|daro|koto|ore|ano|sono)\b/gi)??[]).length>=2;
}
export function flags(row){
  const a=row.qwen.toLowerCase(),b=row.english.toLowerCase();
  const issues=[];
  if(romanized(a))issues.push('Check Qwen for romanized Japanese');
  if(romanized(b))issues.push('Check Hy-MT2 for romanized Japanese');
  for(const edit of row.corrections??[])issues.push(edit.kind+' '+edit.from+' â†’ '+edit.to);
  if(row.names)issues.push('Name readings '+Object.values(row.names).join(', '));
  if(row.reason)issues.push(row.reason);
  if(row.recovered)issues.push('Qwen speech recovery. Check timing');
  if(row.possibleLoop)issues.push('Whisper reading withheld');
  if(row.uncertain)issues.push('Speech readings differ');
  if(row.raw!==row.ja)issues.push('Alternate reading selected');
  if(/\[unclear\]/.test(a+b))issues.push('Unclear');
  if((a.match(/\d+/g)||[]).join()!==(b.match(/\d+/g)||[]).join())issues.push('Numbers');
  const neg=/\b(no|never|nothing|not|without|cannot)\b|n['â€™]t\b/;
  if(neg.test(a)!==neg.test(b))issues.push('Possible negation');
  if(/\b(I|me|my|we|our)\b/i.test(a)!==/\b(I|me|my|we|our)\b/i.test(b))issues.push('Possible change of speaker or agent');
  if(normalize(a)!==normalize(b))issues.push('English wording differs');
  return issues;
}
export function feedbackLink(start){
  const message=['Benshi Windows Â· Restoration','Film and edition (optional)','Time '+stamp(start),
    'Issue type (hearing, name, idiom, role, timing, other)','Short Japanese phrase (optional)',
    'What the draft said','Intended meaning','Clue from the surrounding scene','When this correction would be wrong'].join('\r\n\r\n');
  return 'mailto:benshi@clocklobster.com?subject='+encodeURIComponent('[Benshi] Translation feedback')+'&body='+encodeURIComponent(message);
}
export function review(rows,save,groups=[rows]){
  const history=new Map();
  for(const group of groups)group.forEach((r,i)=>history.set(r,group.slice(Math.max(0,i-2),i)));
  const references=new Map();
  const data=rows.map(r=>{
    const issues=flags(r);
    const checks={Qwen:fidelity(r,r.qwen),'Hy-MT2':fidelity(r,r.english)};
    const fallback=romanized(r.qwen) && !romanized(r.english) && !r.english.includes('[unclear]');
    const decisive=checks.Qwen.some(f=>['Unsupported currency conversion','Unsupported digits','Possible anachronism'].includes(f));
    const neutral=preferNeutral(r,r.qwen,r.english);
    const evidence=!romanized(r.english) && preferFaithful(r,history.get(r));
    const switchDraft=evidence || fallback || ((neutral || decisive) && !checks['Hy-MT2'].length && !romanized(r.english));
    const source=switchDraft?'Hy-MT2':'Qwen';
    const selected=r.possibleLoop?'[unclear]':switchDraft?r.english:r.qwen;
    const flagsForDraft=[...issues,...checks[source]];
    if(evidence)flagsForDraft.push(evidence);
    if(neutral && switchDraft)flagsForDraft.push("Preferred gender-neutral reading");
    if(r.risk)flagsForDraft.push(...r.risk.issues.map(x=>x.reason));
    const names=Object.values(r.names??{});
    if(names.length===1 && selected.toLowerCase().includes(names[0].toLowerCase())){
      const masculine=/\b(mr|his|him|he)\b/i.test(selected);
      const feminine=/\b(ms|miss|mrs|her|she)\b/i.test(selected);
      if(masculine!==feminine){
        const seen=references.get(names[0]);
        if(seen && seen.masculine!==masculine)flagsForDraft.push('Check gender against '+stamp(seen.start));
        else references.set(names[0],{masculine,start:r.start});
      }
    }
    const priority=Math.min(100,(r.risk?.score??0)+checks[source].length*20+
      (flagsForDraft.some(x=>x.startsWith('Check gender against'))?25:0));
    return {...r,checks,priority,flags:[...new Set(flagsForDraft)],selected,source};
  });
  save('disagreements.json',data);
  save('fidelity.json',data.map(({start,end,priority,ja,modern,selected,checks,flags})=>
    ({start,end,priority,ja,modern,selected,checks,flags})).sort((a,b)=>b.priority-a.priority));
  save('review.html','<!doctype html><meta charset="utf-8"><title>Restoration review</title>'+
    '<style>body{font:16px/1.55 system-ui;margin:3vw;color:#163638}table{width:100%;border-collapse:collapse}td,th{padding:10px;vertical-align:top;border-bottom:1px solid #ccc;text-align:left}th{position:sticky;top:0;background:#163638;color:white}mark{background:#ffedb2}</style>'+
    '<h1>Restoration review</h1><p>The draft uses Qwen with Hy-MT2 as a fallback for possible romanized Japanese. Original Whisper timing may change for recovered loops. Qwen speech fragments are approximate. Compare the raw blocks in second-ear.json for missed speech. English differences may be paraphrases. Agreement cannot establish accuracy.</p>'+
    '<p>Full runs keep film.en.srt unchanged. Check gap-review.json for possible missed dialogue and the optional with-gaps.en.srt and with-gaps.ja.srt tracks. Listen before accepting additions.</p><p><a href="https://www.clocklobster.com/benshi/feedback.html">Upload a clip and corrected subtitles privately</a> or use email.</p><p>Spotted a misunderstanding? Use Report on a line to draft feedback to <strong>benshi@clocklobster.com</strong>. Only the timestamp and a blank form are included. Review and send it yourself. Please omit personal information, full subtitles and media. The team may use anonymized examples to improve future checks.</p>'+
    '<p>Priority is a review heuristic from 0 to 100. Modern Japanese is tentative. See <a href="film-bible.json">film evidence</a> and <a href="fidelity.json">candidate checks</a>.</p>'+
    '<button onclick="for(const r of document.querySelectorAll(&quot;tr[data-p]&quot;))r.hidden=+r.dataset.p&lt;40">Show priority 40+</button> <button onclick="for(const r of document.querySelectorAll(&quot;tr[data-p]&quot;))r.hidden=false">Show all</button>'+
    '<table><tr><th>Priority<th>Time<th>Whisper<th>Qwen speech<th>Short audio<th>Selected Japanese<th>Modern reading<th>Qwen translation<th>Hy-MT2<th>Draft source<th>Check</tr>'+
    data.map(r=>'<tr data-p="'+r.priority+'">'+[r.priority,stamp(r.start),r.raw,r.alternative,r.retryReading??'',r.ja,r.modern??'',r.qwen,r.english,r.source].map(x=>'<td>'+escape(x)+'</td>').join('')+
      '<td><mark>'+escape(r.flags.join(' Â· '))+'</mark><br><a href="'+escape(feedbackLink(r.start))+'">Report</a></td></tr>').join('')+'</table>');
  save('hy.en.srt',writeSrt(rows,'english'));
  save('film.en.srt',writeSrt(data,'selected'));
  return data;
}
