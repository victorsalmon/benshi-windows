import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {journal,passages,anchored,appendPassage,atomic,fingerprint} from './checkpoints.mjs';
import {translateBlock} from './specialists.mjs';

test('two-minute working units pad only within a scene and assign overlapping cues once',()=>{
  const [a,b,c]=passages(300000,[240000]);
  assert.deepEqual(a,{start:0,end:120000,from:0,to:122000});
  assert.equal(b.to,c.from);
  assert.equal(b.from,118000);
  assert.deepEqual(anchored([{start:119000,end:121000}],a),[]);
  assert.deepEqual(anchored([{start:1000,end:3000}],b),[{start:120000,end:121000}]);
  assert.throws(()=>passages(3000,[4000]));
});

test('resume after failure validates source, model, input and payload and skips completed passes',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'benshi-resume-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const source=path.join(dir,'source');
  atomic(source,'one');
  const identity={source:await fingerprint(source),translation:'v1'};
  const log=journal(dir,identity);
  await log.unit('pass-0',[],()=>['a']);
  await assert.rejects(log.unit('pass-1',[],()=>{throw Error('stop');}));
  const prior=path.join(dir,'checkpoints','pass-0.json');
  fs.writeFileSync(prior+'.writing','unfinished');
  const next=journal(dir,identity);
  assert.deepEqual(await next.unit('pass-0',[],assert.fail),['a']);
  assert.equal(await next.unit('pass-1',[],()=>2),2);
  assert.equal(await next.unit('pass-1',[1],()=>3),3);
  fs.writeFileSync(prior,'{');
  assert.equal(await next.unit('pass-0',[],()=>4),4);
  fs.writeFileSync(prior,fs.readFileSync(prior,'utf8').replace('"value":4','"value":5'));
  assert.equal(await next.unit('pass-0',[],()=>6),6);
  atomic(source,'two');
  const changed=await fingerprint(source);
  assert.throws(()=>journal(dir,{...identity,source:changed}),/changed/);
  assert.throws(()=>journal(dir,{...identity,translation:'v2'}),/changed/);
  next.finish();
  assert.ok(fs.existsSync(path.join(dir,'benshi-finished.json')));
});

test('specialists preserve line count or retry smaller groups',async()=>{
  for(const id of ['CAT7','HY7']){
    const result=await translateBlock(['a','b'],id,async x=>x.length>1?'combined':x.toUpperCase());
    assert.deepEqual(result,['A','B']);
    assert.deepEqual(await translateBlock(['a'],id,async()=>''),['[unclear]']);
  }
});

test('clipped repeated phrase is reconciled at padding only',()=>{
  for(const from of [0,2000]){
    const rows=[{start:0,end:2000,ja:'現在 あの世に出生したのは 元はといえば'}];
    const second='あの世に出生したのは 元はといえば 死んだ親父のおかげだからな';
    appendPassage(rows,[{start:2000,end:6000,ja:second}],{start:2000,from});
    assert.equal(rows[1].ja,from===0?'死んだ親父のおかげだからな':second);
  }
});
