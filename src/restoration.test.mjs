import {readSrt} from './subtitles.mjs';
import {compareRatings} from './score.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcile} from './speech.mjs';
import {align,romanized,flags,interpret,review} from './restoration.mjs';
import {promptFor,translateBlock} from './specialists.mjs';

test('split readings preserve cue timing and a second reading cannot invent alignment',()=>{
  const rows=[{start:0,end:1000,ja:'おはよう。'},{start:1000,end:2000,ja:'元気ですか'}];
  const result=align(rows,[{text:'おはよう 元気ですか？'}]);
  assert.deepEqual(result.map(r=>r.uncertain),[false,false]);
  assert.equal(result[1].start,1000);
  assert.ok(align(rows,[]).every(r=>!r.selectable));
  assert.equal(align(rows,[{text:'おはよう元気ですな'}])[1].selectable,true);
});

test('unsupported loops are flagged without suppressing corroborated repetitions',()=>{
  const rows=Array.from({length:5},()=>({ja:'おはようございます'}));
  assert.ok(align(rows,[{text:'別の話'}]).every(r=>r.possibleLoop));
  assert.ok(!align(rows,[{text:rows[0].ja}]).some(r=>r.possibleLoop));
  assert.ok(!align(rows.slice(0,2),[{text:'違う'}]).some(r=>r.possibleLoop));
});

test('preserve source, validate choices, flag changed numbers and polarity, escape report',async()=>{
  const rows=[{ja:'おはよう',start:1,end:99,alternative:'こんにちは',uncertain:true,selectable:false}];
  const files={};
  const save=(k,v)=>files[k]=v;
  await interpret([{group:rows,prior:[],next:[]}],()=>[{pick:'B',english:'I have 2.'}],{unit:(k,input,fn)=>fn()},save,()=>{});
  assert.equal(rows[0].ja,'おはよう');
  rows[0].english='No 3 <script>';
  assert.ok(flags(rows[0]).includes('Numbers'));
  assert.ok(flags(rows[0]).includes('Possible negation'));
  review(rows,save);
  assert.ok(!files['review.html'].includes('<script>'));
  assert.ok(files['hy.en.srt'].includes('No 3'));
  assert.equal(files['film.en.srt'],files['qwen.en.srt']);
  assert.ok(files['qwen.en.srt'].includes('I have 2'));
});

test('30B template uses its own dialogue markers and keeps subtitle separators',async()=>{
  assert.equal(promptFor('HY30','例')[3],'<｜hy_Assistant｜>');
  assert.deepEqual(await translateBlock(['私','あなた'],'HY30',async source=>{
    assert.equal(source,'私 ||| あなた');
    return '<think></think>| me ||| you |';
  }),['me','you']);
});

test('paired severity ratings count holdouts independently and penalize inventions',()=>{
  const pair={id:'1',heldOut:true,ratings:{a:'awkward',b:'invention'}};
  const scores=compareRatings([pair,{id:'2',ratings:{a:'role',b:'length'}}]);
  assert.equal(scores.b.heldOutPenalty,10);
  assert.equal(scores.a.penalty,6);
  assert.equal(scores.a.severe,1);
  assert.throws(()=>compareRatings([pair,pair]));
  assert.throws(()=>compareRatings([pair,{id:'2',ratings:{b:'length'}}]));
  assert.throws(()=>compareRatings([{id:'3',ratings:{b:'missing'}}]));
});

test('only whole independent blocks replace long unsupported loops',()=>{
  const rows=Array.from({length:10},(_,i)=>({start:i*1000,end:(i+1)*1000,ja:'繰り返しです',possibleLoop:true}));
  const out=reconcile(rows,[{start:1000,end:9000,text:'別の話です'},{start:9000,end:12000,text:'次の話です'}]);
  assert.deepEqual(out.map(r=>r.ja),['別の話です']);
  assert.equal(out[0].end,9000);
  assert.equal(rows.length,10);
});

test('instantaneous Whisper duplicate no longer aborts a whole passage',()=>{
  const text='1\n00:00:00,000 --> 00:00:00,500\nはい\n\n2\n00:00:00,500 --> 00:00:00,500\nはい\n\n3\n00:00:00,490 --> 00:00:01,000\nいいえ';
  assert.throws(()=>readSrt(text),/Invalid subtitle/);
  assert.deepEqual(readSrt(text,true),[{start:0,end:500,ja:'はい'},{start:500,end:1000,ja:'いいえ'}]);
});

test('review flags possible unconverted Japanese in Latin script',()=>{
  assert.ok(romanized('ittai nani wo kamozume'));
  assert.ok(!romanized('I cannot do that.'));
});

test('short phrase loops and romanized drafts keep an audit trail',()=>{
  const rows=Array.from({length:10},(_,i)=>({start:i*1000,end:i*1000+1000,ja:'お客様'}));
  assert.ok(align(rows,[{text:'何年生ですか'}]).every(r=>r.possibleLoop));
  const out={};
  review([{...rows[0],raw:'お客様',qwen:'ittai nani wo',english:'What?'}],(k,v)=>out[k]=v);
  assert.equal(out['film.en.srt'],out['hy.en.srt']);
  assert.equal(out['disagreements.json'][0].source,'Hy-MT2');
});
