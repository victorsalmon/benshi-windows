// Policy and evidence only. Any recognizer can supply timed rows and any
// translator can supply candidate strings. No reference track or model API.
import fs from 'node:fs';
export const patterns=JSON.parse(fs.readFileSync(new URL('./patterns.json',import.meta.url),'utf8').replace(/^\uFEFF/,''));
const norm=s=>(s??'').normalize('NFKC').replace(/[\p{P}\s]/gu,'');
const strongNegative=/ません|なかった|できない|するな[。！!]|じゃない|しない|知らない|いけない|ないで/;
const englishNegative=/\b(no|never|nothing|not|nobody|cannot|without|neither|nor)\b|n['’]t\b/i;
const units={両:/\bry[oō]s?\b/i,銭:/\bsen\b/i,円:/\byen\b/i,文:/\bmon\b/i};
const cash=/([零一二三四五六七八九十百千万\d]+)(両|円|銭|文)(?!親|字|章|化|手|目|側)/;
const modern=/スマホ|インターネット|パソコン|メールアドレス|クレジットカード/;
function matches(text){
  const s=norm(text);
  // Also match common inflections. Avoid single-kanji hits inside compounds.
  return patterns.filter(({term})=>{
    if(term.length===1 && term!=='様' && term!=='殿')return new RegExp('(?<![一-龠])'+term+'(?![一-龠])').test(s);
    if(s.includes(term))return true;
    if(term.length<4)return false;
    const ending={'る':'[らりるれろっ]', 'す':'[さしすせそ]', 'く':'[かきくけこい]', 'つ':'[たちつてとっ]', 'う':'[わいうえおっ]'}[term.at(-1)];
    if(!ending)return false;
    const stem=term.slice(0,-1).replace(/[をが]/,'$&?');
    return new RegExp(stem+ending).test(s) || (term.endsWith('る') && s.includes(term.slice(0,-1)+'て'));
  });
}
export function assess(r){
  const issues=[],hits=matches(r.ja);
  function add(reason,weight){issues.push({reason,weight});}
  if(r.possibleLoop)add('Withheld speech',55);
  if(r.recovered||r.reason)add('Uncertain timing or recovery',25);
  if(r.end-r.start>8500)add('Long cue',20);
  if(r.uncertain && !r.possibleLoop)add(r.alternative?'Speech readings differ':'No second reading',r.alternative?25:15);
  if(modern.test(r.ja))add('Check for anachronism',25);
  if(cash.test(r.ja))add('Historic amount',20);
  if(r.corrections?.length)add('Changed Japanese',20);
  if(/(?:た|て|し|い|き|り)ます|ました|てくれ|なさい|てもら|された/.test(r.ja)&&
    !/私|俺|僕|わし|あなた|彼|お前|[はが]/.test(r.ja))add('Check implied subject',15);
  if(r.nameRisk)add(r.nameRisk,20);
  for(const cat of new Set(hits.map(h=>h.category))){
    const hit=hits.find(h=>h.category===cat);
    add(cat+' · '+hit.term,hit.weight);
  }
  return {score:Math.min(100,issues.reduce((s,x)=>s+x.weight,0)),issues,hits};
}

export function filmBible(rows,glossary={}){
  const people=new Map(),terms=new Map();
  for(const r of rows){
    const evidence={start:r.start,end:r.end,text:r.ja};
    for(const [name,reading] of Object.entries(r.names??{})){
      if(!people.has(name))people.set(name,{name,evidence:[],readings:new Set(),titles:new Set()});
      const p=people.get(name);
      const title=r.ja.split(name)[1]?.match(/^(先生|さん|ちゃん|殿|様|親分|君|師匠|旦那)/)?.[0];
      if(title)p.titles.add(title);
      p.readings.add(reading);
      // A speaker calling someone "father" is not proof of biological kinship.
      const relation=r.ja.split(name)[1]?.match(/^(?:さん|先生|様|君|ちゃん)?の(母親|父親|父|母|兄|姉|弟|妹|夫|妻|娘|息子|子供|弟子|先生|主人|家来|親分)/)?.[1];
      p.evidence.push({...evidence,reading,title,relation});
    }
    for(const {term,category,check} of matches(r.ja)){
      if(!terms.has(term))terms.set(term,{term,category,check,times:[]});
      terms.get(term).times.push(r.start);
    }
  }
  for(const p of people.values()){
    p.titles=[...p.titles];p.readings=[...p.readings];
    p.confidence=Object.hasOwn(glossary,p.name)?'user':p.readings.length>1?'conflict':p.evidence.length>=2?'recurring':'tentative';
  }
  for(const r of rows){
    const local=[];
    for(const name of Object.keys(r.names??{})){
      const p=people.get(name);
      if(['tentative','conflict'].includes(p.confidence))r.nameRisk='Check '+p.confidence+' name';
      if(p.confidence==='conflict')delete r.names[name];
      if(p.confidence==='recurring' || p.confidence==='user'){
        local.push({name,reading:glossary[name]??p.readings[0],titles:p.titles});
      }
    }
    if(local.length)r.known=local;
    r.risk=assess(r);
  }
  return {characters:[...people.values()],terms:[...terms.values()]};
}

// Spend audio retries on the most suspect regions of each bounded passage.
export function regions(rows,start,end){
  const ranked=rows.filter(r=>r.start>=start && r.start<end).map(r=>({r,score:assess(r).score}))
    .filter(x=>x.score>=40).sort((a,b)=>b.score-a.score);
  const centers=[];
  for(const {r} of ranked){
    const center=Math.floor((r.start+r.end)/2);
    if(centers.every(x=>Math.abs(center-x)>=15000))centers.push(center);
    if(centers.length===2)break;
  }
  return centers.map(center=>[15000,30000,60000].map(width=>{
    const from=Math.max(start,Math.min(center-width/2,end-width));
    return {start:from,end:Math.min(end,from+width)};
  }).filter((w,i,a)=>!i||w.start!==a[i-1].start||w.end!==a[i-1].end));
}
const overlap=(a,b)=>Math.max(0,Math.min(a.end,b.end)-Math.max(a.start,b.start));
function aligned(r,track){
  const candidates=track.filter(t=>overlap(t,r)>=.6*(r.end-r.start) && overlap(t,r)>=.6*(t.end-t.start));
  return candidates.length===1?candidates[0]:null;
}
export function compareAudio(rows,tracks){
  for(const r of rows){
    const options=tracks.map(t=>aligned(r,t)).filter(Boolean);
    if(!options.length || r.audioSelected)continue;
    r.retries=options;
    const agreed=options.find(a=>options.some(b=>a!==b&&norm(a.ja)===norm(b.ja)));
    if(!agreed||norm(agreed.ja)===norm(r.ja)||norm(agreed.ja).length<3)continue;
    const text=norm(agreed.ja);
    const shared=Array.from(text).some((_,i)=>i>=1 && norm(r.ja).includes(text.slice(i-1,i+1)));
    const independent=norm(r.alternative).includes(text);
    if(r.possibleLoop||(!independent&&!shared))continue;
    r.retryReading=agreed.ja;
    if(independent && !r.audioSelected){
      r.audioSelected=true;
      r.whisper??=r.ja;r.ja=agreed.ja;r.selectable=false;
      r.reason='Two shorter decodes and independent speech agree';
    }else if(!r.selectable && !r.audioSelected){
      r.reason='Two shorter decodes agree. Check alternative';
    }
  }
}

// Compare whole name tokens. A long vowel may be doubled or carry a macron.
function containsName(text,name){
  const fold=s=>s.normalize('NFKC').toLowerCase().replace(/ō|oo|ou/g,'ō').replace(/ū|uu/g,'ū');
  if(!name || !/\p{L}/u.test(name))return false;
  return (' '+fold(text).replace(/[^\p{L}]+/gu,' ')+' ').includes(' '+fold(name).replace(/[^\p{L}]+/gu,' ').trim()+' ');
}

export function fidelity(row,en){
  const flags=[];
  const s=row.ja.normalize('NFKC');
  const amount=s.match(cash);
  if(amount && !units[amount[2]].test(en))flags.push('Check currency');
  if(amount && /dollar|pound|euro|\$|£|€/i.test(en))flags.push('Unsupported currency conversion');
  if(strongNegative.test(s)&&!englishNegative.test(en))flags.push('Check lost negative');
  if(/\b(he|she|her|him|his|hers|mr|mrs|ms|miss)\b/i.test(en)&&!/(彼|男|女|父|母|兄|姉|弟|妹|夫|妻|娘|息子)/.test(s))flags.push('Gender inferred');
  if(/\b(father|dad|daddy|mother|mom|brother|sister)\b/i.test(en)&&/おやじ|親父|兄さん|姉さん|おじさん/.test(s))flags.push('Check kinship');
  if(/\b(internet|smartphone|email|laptop|credit card)\b/i.test(en)&&!modern.test(s))flags.push('Possible anachronism');
  if(row.modern && strongNegative.test(row.modern)!==strongNegative.test(s))flags.push('Interpretation polarity differs');
  for(const [word,name] of Object.entries(row.names??{})){
    if(s.includes(word)&&!containsName(en,name))flags.push('Check name '+name);
  }
  if(s.match(/\d+/g)?.some(n=>!(en.match(/\d+/g)??[]).includes(n)))flags.push('Check source number');
  if((en.match(/\d+/g)??[]).some(n=>!s.includes(n))&&!/[一二三四五六七八九十百千万]/.test(s))flags.push('Unsupported digits');
  if(!en.trim()||en.includes('[unclear]')||(norm(s).length>=16&&en.trim().split(/\s+/).length<3))flags.push('Possible omission');
  if(norm(s).length<=5 && en.split(/\s+/).length>15)flags.push('Possible expansion');
  if(row.possibleLoop&&!en.includes('[unclear]'))flags.push('Withheld speech translated');
  return flags;
}

// Prefer a neutral rendering only when both candidates agree on a name
// and substantially the same content. Inferred pronouns alone are weak evidence.
export function preferNeutral(row,first,second){
  const names=Object.values(row.names??{});
  if(names.length!==1 || !names[0] || !/先生|さん|様|殿/.test(row.ja))return false;
  const key=names[0].toLowerCase();
  if(![first,second].every(x=>x.toLowerCase().includes(key)))return false;
  if(!fidelity(row,first).includes('Gender inferred')||fidelity(row,second).length)return false;
  if(englishNegative.test(first)!==englishNegative.test(second))return false;
  const digits=x=>(x.match(/\d+/g)??[]).join(',');
  if(digits(first)!==digits(second))return false;
  const words=x=>new Set((x.toLowerCase().match(/[a-z]+/g)??[]).filter(w=>w.length>2 &&
    !['mrs','miss','him','his','she','her','the','and','but','for','since','has','are','was'].includes(w)));
  const a=words(first),b=words(second);
  return a.size>=3 && [...a].filter(w=>b.has(w)).length>=.8*Math.max(a.size,b.size);
}

// Choose between intact drafts only. Neither a single risk flag nor a tentative
// modern reading is enough to rewrite dialogue.
export function preferFaithful(row,previous=[]){
  const {ja,qwen:a,english:b}=row;
  if(row.possibleLoop || !b.trim() || /\[unclear\]|[\p{Script=Han}\p{Script=Kana}\p{Script=Hira}]/u.test(b))return;
  const first=fidelity(row,a),second=fidelity(row,b);
  if(second.some(f=>!first.includes(f) || !['Check kinship','Gender inferred'].includes(f)))return;
  if(englishNegative.test(a)!==englishNegative.test(b) || a.includes('?')&&!b.includes('?'))return;
  if((a.match(/\d+/g)??[]).join()!==(b.match(/\d+/g)??[]).join())return;
  if(first.some(f=>f.startsWith('Check name ')) && /先生|さん|様|殿|君/.test(ja))
    return 'Preserved the Japanese name reading';

  // A common expansion changes a short given name ending in -ta to -taro.
  // Require the two models to agree on the stem and the source to end in 太.
  const short=b.match(/^([A-Z][a-z]{1,12}ta)\b/)?.[1];
  if(short && /^[一-龠]{1,3}太[はがもをに、]/.test(ja) && !row.names &&
     new RegExp('^'+short+'r[oō]u?(?!\\p{L})','u').test(a) && /\bwill\b/i.test(a) && /\bwill\b/i.test(b))
    return 'Avoided expanding a given name';

  if(/(?:誰|どなた)(?:のもの|の)?ですか[。？?]/.test(ja) && !a.includes('?') &&
     /\bsome(?:one|body)\b/i.test(a) && /^who(?:se)?\b[^?]*\?/i.test(b))
    return 'Preserved a question about identity or ownership';
  if(/(?:なさい|なさ|ください)[。！!]*$/.test(ja) && !/ないで|ません|なくて|たら|なら/.test(ja) &&
     /^you(?: are|['’]re) \w+ing\b/i.test(a) && /^(?:please |go ahead and )/i.test(b))
    return 'Preserved a request or instruction';

  // A subordinate condition can hide a subject switch. Require a continuous
  // reference to another person and a matching action in both translations.
  const [lead,prior]=previous.slice(-2);
  if(lead && prior && /あの人が[、\s]*$/.test(lead.ja) && !/私|僕|俺|わたし|自分/.test(ja) &&
     /なければ.+人ではない/.test(ja) && /^if my .+, I (?:would|could)/i.test(a) &&
     /^without my .+, (he|she) (?:would|could)/i.test(b)){
    const who=b.match(/, (he|she) /i)[1].toLowerCase();
    const subject=new RegExp('\\b'+who+'\\b','i');
    const action=s=>s.match(/able to (\w+)/i)?.[1]?.toLowerCase();
    const owner=s=>s.match(/\bmy (\w+)/i)?.[1]?.toLowerCase();
    if(owner(a) && owner(a)===owner(b) && subject.test(prior.qwen) && subject.test(lead.english) && action(a) && action(a)===action(b))
      return 'Kept the acting person across the conditional';
  }
}
