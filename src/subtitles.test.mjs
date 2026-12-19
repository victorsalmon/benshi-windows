import test from 'node:test';
import assert from 'node:assert/strict';
import {scenes,readSrt,writeSrt,sceneNames} from './subtitles.mjs';
const sample = [{start:0,end:500,ja:'お願い'}, {start:500,end:1000,ja:'はい'}, {start:3600000,end:3600521,ja:'そうか'}];
test('SRT round trip including hour rollover and CRLF',()=>{
  const srt=writeSrt(sample,'ja');
  assert.match(srt,/01:00:00,521/);
  assert.deepEqual(readSrt(srt.replaceAll('\n','\r\n')),sample);
});
test('manual cuts and silence isolate scenes',()=>{
  assert.deepEqual(scenes(sample,[500]).map(x=>x.length),[1,1,1]);
  assert.deepEqual(scenes(sample).map(x=>x.length),[2,1]);
});
test('bad times or missing translations cannot silently pass',()=>{
  assert.throws(()=>writeSrt(sample,'english'));
  assert.throws(()=>writeSrt([sample[1],sample[0]],'ja'));
  assert.throws(()=>writeSrt([],'ja'));
});
test('placeholder-only cues cannot be exported',()=>{
  assert.throws(()=>writeSrt([{start:0,end:10,english:'-'}],'english'));
});

test('names from unrelated scenes cannot enter the local glossary',()=>{
  assert.deepEqual(sceneNames({'新座':'Shinza','毛利様':'Mori'},[{ja:'おい、新座'}]), {'新座':'Shinza'});
  assert.deepEqual(sceneNames({'新座':'Shinza'},[{ja:'誰か'}]), {});
});
