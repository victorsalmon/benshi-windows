import assert from 'node:assert/strict';
import test from 'node:test';
import {artifact,reconcile} from './speech.mjs';
import {writeSrt} from './subtitles.mjs';

const cue=(start,end,ja)=>({start,end,ja});
const block=(start,end,text)=>({start,end,text});

test('replace a sparse VAD bridge with independent timed speech and leave silence empty',()=>{
  const raw=[cue(0,81000,'何だよ。'),cue(81000,83000,'おい')];
  const blocks=[block(0,8000,''),block(12000,20000,'language Japanese<asr_text>ここです。'),
    block(70000,78000,'お元気ですか'),block(78000,83000,'おい')];
  const result=reconcile(raw,blocks);
  assert.deepEqual(result.map(r=>r.ja),['ここです。','お元気ですか','おい']);
  assert.equal(result[0].start,12000);
  assert.ok(result[0].recovered);
  assert.equal(raw[0].ja,'何だよ。');
  assert.ok(writeSrt(result,'ja'));
});

test('no credits, music or stutter recovered as independent speech',()=>{
  for(const text of ['あ'.repeat(60),'はい。'.repeat(10),'ご視聴ありがとうございました','♪～']){
    assert.ok(artifact(text));
    assert.deepEqual(reconcile([],[block(0,7000,text)]),[]);
  }
  assert.equal(artifact('おい、おい、聞いてくれ。'),'');
  assert.equal(reconcile([cue(0,30000,'ご視聴ありがとうございました')],[])[0].ja,'[unclear]');
});

test('fill only wholly uncovered speech and keep a distant alternative unavailable',()=>{
  const result=reconcile([cue(0,1000,'どうした')],[block(5000,9000,'どうしたの')]);
  assert.equal(result[0].selectable,false);
  assert.equal(result[1].start,5000);
  assert.ok(!reconcile([cue(0,2000,'はい')],[block(1000,4000,'いいえ')])[1]);
});

test('long short-phrase loops need local support',()=>{
  const raw=Array.from({length:9},(_,i)=>cue(i*1000,(i+1)*1000,'お客様'));
  assert.equal(reconcile(raw,[])[0].ja,'[unclear]');
  assert.equal(reconcile(raw,[block(0,9000,'お客様。'.repeat(5))]).length,9);
});

test('unconfirmed language switches stay in raw evidence only',()=>{
  const blocks=[block(0,7000,'你有你，看你表哥在哪儿哟？'),block(7000,12000,'ありがとう')];
  assert.deepEqual(reconcile([],blocks).map(r=>r.ja),['ありがとう']);
});
test('short corroborated phrase survives a long quiet VAD bridge',()=>{
  const result=reconcile([cue(0,24000,'今度は本当に言われました')],[block(20700,28000,'今度は本当に言われました。それから')]);
  assert.equal(result[0].start,20700);
  assert.equal(result[0].ja,'今度は本当に言われました');
});
import {additions,hasGap} from './speech.mjs';
test('gap suggestions cannot touch the locked translation or repeat adjacent dialogue',()=>{
  const a=cue(0,2000,'明日の朝'), b=cue(5000,6000,'また会おう');
  const base=Object.freeze([Object.freeze(a),Object.freeze(b)]);
  assert.ok(hasGap(base,{start:0,end:6000}));
  const extra=cue(2100,4000,'どうしますか');
  const heard=block(2000,5000,'明日の朝どうしますか');
  assert.deepEqual(additions(base,[extra],[]),[]);
  assert.deepEqual(additions(base,[extra],[block(0,1000,extra.ja)]),[]);
  assert.deepEqual(additions(base,[{...extra,start:1999},{...extra,end:5001}],[heard]),[]);
  assert.deepEqual(additions(base,[{...extra,ja:a.ja}],[heard]),[]);
  assert.deepEqual(additions(base,[extra,extra],[heard]),[{...extra,recovered:true}]);
  assert.deepEqual(additions(base,[{...extra,ja:'ご視聴ありがとうございました'}],[block(2000,4000,'ご視聴ありがとうございました')]),[]);
});
test('an independent kana phrase can confirm kanji only in the same gap',()=>{
  const dict={tokens:text=>[{reading:text==='影が'?'カゲガ':text}]};
  const r=cue(1000,2000,'影が？');
  assert.equal(additions([], [r],[block(500,3000,'カゲが、何だ。')],dict).length,1);
  assert.equal(additions([], [r],[block(500,3000,'カゲがあった。')],dict).length,0);
});
