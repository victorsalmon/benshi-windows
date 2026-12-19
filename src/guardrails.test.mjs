import test from 'node:test';
import assert from 'node:assert/strict';
import {assess,patterns,filmBible,regions,compareAudio,fidelity,preferNeutral,preferFaithful} from './guardrails.mjs';
import {clarify,retrySpeech} from './passage-review.mjs';
import {review,feedbackLink} from './restoration.mjs';

const cue=(ja,extra={})=>({ja,start:1000,end:3000,...extra});
const unit={unit:async(key,data,action)=>action()};
const noop=()=>{};

test('every pattern has a distinct trigger and check with a bounded priority',()=>{
  assert.ok(patterns.length>=250);
  assert.equal(patterns.length,new Set(patterns.map(p=>p.term)).size);
  for(const p of patterns){
    assert.ok(p.category && p.check.length>3 && p.weight>0);
    assert.ok(assess(cue(p.term)).hits.includes(p),p.term);
  }
});
test('idioms, historical terms and double negatives raise questions without rewriting',()=>{
  for(const [line,category] of [['顔を立ててください','idiom'],['拙者が参る','period'],
    ['行けないことはない','polarity'],['この橋を渡る','homophone'],['ほんまか','dialect']]){
    const r=cue(line);
    assert.ok(assess(r).hits.some(h=>h.category===category),line);
    assert.equal(r.ja,line);
  }
  assert.deepEqual(assess(cue('新聞紙を読む')).hits,[]);
  assert.equal(assess(cue('おはよう')).score,0);
});
test('bounded audio windows never cross a cut or exceed the retry budget',()=>{
  const rows=[1,2,21,53,88,117].map(i=>cue('五両じゃない',{start:i*1000,end:(i+1)*1000,uncertain:true,alternative:"五両"}));
  const work=regions(rows,0,120000);
  assert.equal(work.length,2);
  for(const windows of work)assert.deepEqual(windows.map(w=>w.end-w.start),[15000,30000,60000]);
  assert.deepEqual(regions(rows,117000,120000),[[{start:117000,end:120000}]]);
  assert.equal(regions([cue('おはよう')],0,120000).length,0);
});
test('multiple aligned retries need independent support to replace text',()=>{
  const r=cue('選択なさい',{alternative:'洗濯なさい'});
  const tracks=[[cue('洗濯なさい')],[cue('洗濯なさい')]];
  compareAudio([r],tracks.slice(0,1));
  assert.equal(r.ja,'選択なさい');
  compareAudio([r],tracks);
  assert.equal(r.ja,'洗濯なさい');
  assert.equal(r.whisper,'選択なさい');
  const other=cue('選択なさい');
  compareAudio([other],tracks);
  assert.equal(other.ja,'選択なさい');
  assert.equal(other.retryReading,'洗濯なさい');
  assert.equal(other.alternative,undefined);
  const hidden=cue('[unclear]',{possibleLoop:true});
  compareAudio([hidden],tracks);
  assert.equal(hidden.ja,'[unclear]');
});
test('short agreement stops the third pass and rejects inserted credits',async()=>{
  let n=0;
  await retrySpeech([cue('洗濯なさい',{uncertain:true,alternative:'選択なさい'})],[{start:0,end:120000}],
    ()=>{n++;return [cue('洗濯なさい'),cue('ご視聴ありがとうございました')];},unit,noop,noop);
  assert.equal(n,2);
});
test('evidence retains relationship phrases and separates conflicts from confirmed spellings',()=>{
  const a=cue('田中さんの息子',{names:{田中:'Tanaka'}}),b=cue('田中先生',{names:{田中:'Tanaka'}});
  const [p]=filmBible([a,b]).characters;
  assert.equal(p.confidence,'recurring');
  assert.equal(p.evidence[0].relation,'息子');
  assert.deepEqual(p.titles,['さん','先生']);
  const c=cue('田中さん',{names:{田中:'Tanaka'}}),d=cue('田中殿',{names:{田中:'Tanaka2'}});
  assert.equal(filmBible([c,d]).characters[0].confidence,'conflict');
  assert.deepEqual(c.names,{});
});
test('interpretations cannot change figures, shift lines or overwrite source',async()=>{
  const group=[cue('5両です',{uncertain:true,alternative:'五両'}),cue('はい')];
  let count=0;
  await clarify(group,[{group,prior:[],next:[]}],{},(t,i,k,n)=>{count=n;return [{modern:'25両です'}];},unit,noop,noop);
  assert.equal(count,1);
  assert.equal(group[0].modern,undefined);
  assert.equal(group[0].ja,'5両です');
});
test('fidelity alerts for inserted facts, negative, gender, amount and omitted name',()=>{
  const r=cue('山田先生は五両も払えません',{names:{山田:'Yamada'}});
  const alerts=fidelity(r,'He paid $50 with a credit card.');
  for(const flag of ['Unsupported currency conversion','Check lost negative','Gender inferred','Possible anachronism','Check name Yamada'])assert.ok(alerts.includes(flag));
  assert.deepEqual(fidelity(r,"Yamada can't pay five ryo."),[]);
});
test('review selects a safer currency translation and records both candidate checks',()=>{
  const files={};
  review([cue('五両だ',{raw:'五両だ',alternative:'',qwen:'Five dollars.',english:'Five ryo.'})],(k,v)=>files[k]=v);
  assert.match(files['film.en.srt'],/Five ryo/);
  assert.ok(files['fidelity.json'][0].checks.Qwen.length);
});

test('feedback composes an opt-in message with no personal data or source lines',()=>{
  const url=new URL(feedbackLink(125000));
  assert.equal(url.protocol,'mailto:');
  assert.equal(url.pathname,'benshi@clocklobster.com');
  assert.match(url.searchParams.get('body'),/00:02:05/);
  assert.deepEqual([...url.searchParams.keys()],['subject','body']);
});

test('prefer a supported neutral title only for matching content',()=>{
  const row=cue('山本先生がお休みです',{names:{山本:'Yamamoto'}});
  const draft='English teacher Mr. Yamamoto is on leave.';
  assert.ok(preferNeutral(row,draft,'The English teacher Yamamoto is on leave.'));
  assert.ok(!preferNeutral(row,draft,'The English teacher Yamamoto is not on leave.'));
  assert.ok(!preferNeutral(row,draft,'Yamamoto paid for the trip.'));
  assert.ok(!preferNeutral(row,draft,'The English teacher is on leave.'));
});

test('names respect token boundaries and long vowels',()=>{
  const row={ja:'大島様です。',names:{大島:'Ooshima'},qwen:'Lord Ota.',english:'Lord Ōshima.'};
  assert.ok(preferFaithful(row));
  assert.ok(!preferFaithful({...row,english:'Lord Ōshimaya.'}));
  assert.ok(!preferFaithful({...row,english:'Lord Ōshima paid $300.'}));
  assert.ok(!preferFaithful({...row,english:'大島様です。'}));
  assert.ok(fidelity({ja:'優さん',names:{優:'Yu'}},'Yuri').includes('Check name Yu'));
});
test('short names are protected only for supported Japanese spellings',()=>{
  const row={ja:'健太が行きます。',qwen:'Kentaro will go.',english:'Kenta will go.'};
  assert.ok(preferFaithful(row));
  assert.ok(!preferFaithful({...row,ja:'健太郎が行きます。'}));
  assert.ok(!preferFaithful({...row,names:{健太:'Kentaro'}}));
  assert.ok(!preferFaithful({...row,english:'Kenta will not go.'}));
});
test('preserve direct questions and instructions, respecting negative and conditional forms',()=>{
  const row={ja:'誰のですか。',qwen:'It belongs to someone.',english:'Whose is it?'};
  assert.ok(preferFaithful(row));
  assert.ok(!preferFaithful({...row,ja:'誰かの物だ。'}));
  const command={ja:'帰りなさい。',qwen:'You are leaving.',english:'Please leave.'};
  assert.ok(preferFaithful(command));
  assert.ok(!preferFaithful({...command,ja:'帰らないでください。'}));
  assert.ok(!preferFaithful({...command,ja:'嫌なら帰りなさい。'}));
  assert.ok(!preferFaithful({...command,possibleLoop:true}));
});
test('acting person needs continuous evidence and matching predicate',()=>{
  const row={ja:'姉がいなければ成功できた人ではない',qwen:"If my sister hadn't helped, I wouldn't have been able to succeed.",
    english:'Without my sister, she would not have been able to succeed.'};
  const adjacent=[{ja:'あの人が',english:'She'},{qwen:'She succeeded.'}];
  assert.ok(preferFaithful(row,adjacent));
  assert.ok(!preferFaithful(row,adjacent.slice(1)));
  assert.ok(!preferFaithful({...row,ja:'私の'+row.ja},adjacent));
  assert.ok(!preferFaithful({...row,english:row.english.replace('succeed','leave')},adjacent));
  assert.ok(!preferFaithful({...row,english:row.english.replace('sister','teacher')},adjacent));
});
