import {createRequire} from 'node:module';
import path from 'node:path';
import {writeSrt} from './subtitles.mjs';
import {retrieve} from './language.mjs';

const load=createRequire(new URL('./japanese/runtime.cjs',import.meta.url));
export function checkDictionary(){
  try{
    load.resolve('kuromoji');
    load.resolve('wanakana');
  }catch{throw Error('Reinstall Benshi to restore the Japanese dictionary.');}
}

export async function dictionary(){
  const dicPath=path.resolve(load.resolve('kuromoji'),'../../dict');
  const {toRomaji}=load('wanakana');
  const tokenizer=await new Promise((resolve,reject)=>load('kuromoji').builder({dicPath})
    .build((error,t)=>error?reject(error):resolve(t)));
  return {tokens:s=>tokenizer.tokenize(s),roman:s=>toRomaji(s).replace(/^./,c=>c.toUpperCase())};
}

// Independent of film titles, timestamps and translated dialogue. Restrict
// near-sound substitutions to specific constructions with local evidence.
const rules=[
  [/選択(?=なさ|し|を|す)/g,'洗濯',/汚れ|干す|靴下|下着|衣類|洗剤|洗い|洗濯/,/選択肢|選ぶ|選ん|授業|どちら|色を|二つ|自由/],
  [/洗濯(?=肢)/g,'選択',/肢/,/洗剤/],
  [/以外(?=にも|なことに)/g,'意外',/驚|びっくり|まさか/,/ほか|他に/],
  [/効果不効果/g,'幸か不幸か',/幸|運|事なき|無事|おかげ/,/薬|効き目/],
  [/岡戸違い|おかど違い|お門ちがい/g,'お門違い',/違い/,null],
  [/おかぼ(?=かも|だ|です)/g,'お株',/得意|縄張り|十八番|専門/,/畑|稲/],
  [/じゃ即(?=って|とい|かい|なの)/g,'じゃ不足',/[両銭円金]/,/直ちに|現金払い/],
  [/お屋さん|大屋さん|大谷さん/g,'大家さん',/店賃|家賃|長屋|借家|家主|家守|お屋さん.{0,10}(?:行|呼)/,/大谷家|大谷君|姓は|大谷氏/],
  [/卑怯(?=なんだ|だから|され)/g,'ひいき',/先生の(?:そば|側)|可愛が|特別扱い/,/逃げ|ずるい|卑劣/],
  [/あの世に出生/g,'あのように出世',/地位|昇進|役職|身分/,/生まれ変|輪廻/],
  [/真珠(?=だ|です|し)/g,'心中',/二人.{0,5}死|死体|遺書|無理心中/,/宝石|首飾|貝|指輪/],

];
const titles=/^(先生|さま|さん|様|君|くん|ちゃん|殿|氏|どの|親分|師匠|坊っちゃん|の奴|のやつ)/;
function replace(row,from,to,kind){
  if(!from||from===to||!row.ja.includes(from))return;
  row.whisper??=row.ja;
  row.ja=row.ja.replaceAll(from,to);
  row.selectable=false;
  (row.corrections??=[]).push({from,to,kind});
}
function protectedText(row,from,glossary){
  return Object.keys(glossary).some(k=>k && row.ja.includes(k) && (k.includes(from)||from.includes(k)));
}
export function prepare(groups,glossary,dict){
  const counts=new Map(),names=new Map();
  for(const group of groups){
    const originals=group.map(r=>r.ja);
    for(const [i,row] of group.entries()){
      if(row.possibleLoop)continue;
      const nearby=originals.slice(Math.max(0,i-4),i+5).join(' ');
      for(const [pattern,to,positive,negative] of rules){
        if(!positive.test(nearby)||negative?.test(nearby))continue;
        for(const match of row.ja.matchAll(pattern)){
          const from=match[0];
          if(!protectedText(row,from,glossary)&&row.ja.split(from).length===2)replace(row,from,to,'context');
        }
      }
      const list=[];
      for(const t of dict.tokens(row.ja)){
        const word=t.surface_form,reading=t.pronunciation;
        if(!reading || word.length<2||!/\p{Script=Han}/u.test(word))continue;
        const suffix=row.ja.slice(t.word_position-1+word.length);
        const call=/(?:おい|ねえ|やい|こら)[、， ]*$/.test(row.ja.slice(0,t.word_position-1)) && /^[、，！!]/.test(suffix);
        const person=t.pos_detail_2==='人名' && (titles.test(suffix)||call);
        if(!person && !(t.pos_detail_2==='地域' && /^(先生|君|殿|さん)/.test(suffix)))continue;
        if(!counts.has(reading))counts.set(reading,new Map());
        const words=counts.get(reading);
        words.set(word,(words.get(word)??0)+1);
        list.push({word,reading});
      }
      names.set(row,list);
    }
  }
  for(const group of groups)for(const row of group){
    for(const {word,reading} of names.get(row)??[]){
      if(protectedText(row,word,glossary))continue;
      const ranking=[...counts.get(reading)].sort((a,b)=>b[1]-a[1]);
      const [winner,hits]=ranking[0];
      const fix=row.ja.split(word).length===2 && winner!==word && hits>=3 && ranking[1][1]===1 && ranking.length===2 &&
        !protectedText(row,winner,glossary) && !Object.hasOwn(glossary,winner) && !row.ja.includes(winner);
      if(fix)replace(row,word,winner,'same pronunciation, dominant name');
      (row.names??={})[fix?winner:word]=dict.roman(reading);
    }
    for(const [word,name] of Object.entries(glossary)){
      if(word && row.ja.includes(word))(row.names??={})[word]=name;
    }
  }
}

// Accept at most one model-proposed substitution. Require the entire source
// token and a matching dictionary pronunciation. Never rewrite a sentence.
export function validate(row,from,to,dict,glossary){
  if(from===to||from==='-'||row.possibleLoop||row.corrections||!row.ja.includes(from))return false;
  if(/[一二三四五六七八九十百千万億零〇]/.test(from+to))return false;
  if(![from,to].every(x=>/^[\p{Script=Han}]{2,5}$/u.test(x))||row.ja.split(from).length!==2)return false;
  if(protectedText(row,from,glossary)||Object.hasOwn(glossary,to))return false;
  const original=dict.tokens(row.ja).find(t=>t.surface_form===from);
  const target=dict.tokens(to);
  const ordinary=t=>t?.pos==='名詞' && ['一般','サ変接続','形容動詞語幹'].includes(t.pos_detail_1);
  if(original && titles.test(row.ja.slice(original.word_position-1+from.length)))return false;
  if(!ordinary(original)||target.length!==1||!ordinary(target[0])||
    !original.pronunciation||original.pronunciation!==target[0].pronunciation)return false;
  replace(row,from,to,'dictionary-verified homophone');
  return true;
}

export async function correct(groups,windows,glossary,dict,compute,log,save,progress,plan){
  prepare(groups,glossary,dict);
  const rows=groups.flat();
  const task='Proofread a noisy Japanese period film transcript in Japanese. For each id, propose only a clearly wrong kanji noun with an identically pronounced replacement supported by surrounding dialogue. Put the exact source noun in from and the corrected noun in to. Keep dialect and historical usage. Do not change names, numbers, roles or grammar. If no clear error, use "-" in both fields. No sentences or explanations.';
  for(const [i,{group,prior,next}] of windows.entries()){
    plan?.before(1);
    progress(35+8*i/windows.length,'Checking Japanese context '+(i+1)+'/'+windows.length);
    const input={previous:prior.map(r=>r.ja),lines:group.map((r,id)=>({id,text:r.ja})),next};
    const edits=await log.unit('context-'+i,{task,input},()=>compute(task,input,['from','to'],group.length));
    group.forEach((row,j)=>{
      const {from,to}=edits[j];
      if(from!=='-' && from!==to)row.proposal={from,to,accepted:validate(row,from,to,dict,glossary)};
    });
  }
  for(const group of groups){
    const notes=retrieve(group);
    group.forEach((r,i)=>{r.hints=notes[i];});
  }
  for(const window of windows)if(window.following)window.next=window.following.map(r=>r.ja);
  save('context.ja.srt',writeSrt(rows,'ja'));
  save('context.json',rows.filter(r=>r.corrections||r.names||r.proposal));
}
