import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {cached,check,estimate,remember,occupied,storagePlan} from './storage.mjs';

function fixture(t) {
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'benshi-storage-'));
  t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
  return folder;
}
test('scratch estimate includes stereo isolation',()=>{
  assert.throws(()=>estimate(5400,[200,100]),/Invalid/);
  assert.throws(()=>estimate(NaN),/Invalid/);
  assert.equal(estimate(10).wav,10*176400+4096);
  assert.equal(estimate(5400).wav,29.5*176400+4096);
  assert.equal(estimate(118,[17000,29000,81000,96000]).wav,29.5*176400+4096);
  assert.equal(estimate(120,[90000,135000]).wav,29.5*176400+4096);
});
test('free space includes a reserve and a stage can fail after the initial check',()=>{
  const {required,peak}=estimate(3600);
  assert.equal(required,128*1024**2+Math.ceil(1.25*peak));
  check('out',required,'Start',required);
  assert.throws(()=>check('out',required,'Transcribe',required-10),/Transcribe needs .*Free at least/);
});
test('saved estimates survive restart and explicit recalibration replaces the measurements',t=>{
  const profile=path.join(fixture(t),'cache.json');
  const measured=[1000,2200,3400,4900,6400];
  assert.equal(cached(profile),null);
  assert.equal(remember(90,measured,80,'Q6_K',profile),false);
  assert.equal(remember(118,measured,80,'Q6_K',profile),true);
  assert.equal(estimate(236,[],cached(profile)).stages[4],12800+5*4096);
  assert.equal(remember(120,measured,120,'Q8_0',profile),true);
  assert.equal(cached(profile).quant,'Q8_0');
  assert.equal(remember(8,measured,50,'Q5_K_M',profile),false);
  assert.equal(cached(profile).elapsed,120);
  fs.writeFileSync(profile,'{');
  assert.equal(cached(profile),null);
});
test('scratch WAV is excluded from retained output and large text can dominate the peak',t=>{
  const folder=fixture(t);
  fs.writeFileSync(path.join(folder,'audio.wav'),'temporary');
  fs.writeFileSync(path.join(folder,'film.en.srt'),'retained');
  assert.equal(occupied(folder),8);
  fs.mkdirSync(path.join(folder,'checkpoints'));
  fs.writeFileSync(path.join(folder,'checkpoints','pass-1.json'),'data');
  assert.equal(occupied(folder),12);
  const p=estimate(120,[],{bytes:[100,200,300,400,9000000],seconds:120});
  assert.equal(p.peak,p.stages[4]);
  const job=storagePlan(folder,120,[],'Q6_K');
  job.begin();
  for(let i=0;i<5;i++) job.before(i);
  assert.throws(()=>job.before(3,Number.MAX_SAFE_INTEGER),/Verify meaning/);
});
