import assert from 'node:assert/strict';
import test from 'node:test';
import {voiceCandidates,voiceTrack} from './voices.mjs';
import {writeSrt} from './subtitles.mjs';

const clip=(text,source='vocal',start=0)=>({text,source,start,end:start+5000});
test('separation cannot corroborate itself via channel bleed',()=>{
  const a=clip('まだですか','voice1');
  assert.deepEqual(voiceCandidates([a,{...a,source:'voice2'}],[],[]),[]);
  assert.equal(voiceCandidates([a,clip('まだですか')],[],[]).length,1);
});
test('overlapping windows can corroborate a second voice without clobbering the main line',()=>{
  const original=[{start:0,end:5000,ja:'音楽かけてもいい？'}];
  const readings=[clip('まだですか','voice1'),clip('まだですか','voice2',3500),
    clip('音楽かけてもいい？'),clip('音楽かけてもいい','voice1')];
  const result=voiceCandidates(readings,original,[]);
  assert.equal(result.length,1);
  assert.equal(result[0].ja,'まだですか');
  assert.equal(result[0].overlap,true);
  assert.equal(original[0].ja,'音楽かけてもいい？');
});
test('isolated noise, unsupported fragments and distant duplicates are excluded',()=>{
  const readings=[clip('やめてよ'),clip('やめてよ','vocal',5000)];
  for(const text of ['go go go','ああああああああ','ご視聴ありがとうございました','チャンネル登録','はい']){
    readings.push(clip(text),clip(text,'voice1'));
  }
  assert.deepEqual(voiceCandidates(readings,[],[]),[]);
});
test('two simultaneous readings render as valid nonoverlapping bilingual tracks',()=>{
  const r=voiceTrack([{start:10,end:2000,ja:'まだ',english:'Still'},
    {start:1500,end:4000,ja:'本当',english:'Really'}]);
  assert.equal(r.length,3);
  assert.equal(r[1].selected,'Still\nReally');
  assert.match(writeSrt(r,'ja'),/まだ\n本当/);
  assert.match(writeSrt(r,'selected'),/Still\nReally/);
});
