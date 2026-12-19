import test from 'node:test';
import assert from 'node:assert/strict';
import {prepare,validate,correct} from './context.mjs';

const cue=ja=>({start:0,end:1000,ja,selectable:true});
const dict={roman:()=> 'Kawamura',tokens:s=>{
  const name=/河村|川村/.exec(s);
  if(name)return [{surface_form:name[0],word_position:name.index+1,pronunciation:'カワムラ',pos_detail_2:'人名'}];
  return [...s.matchAll(/公演|講演|公園|廊下/g)].map(m=>({surface_form:m[0],word_position:m.index+1,
    pos:'名詞',pos_detail_1:'一般',pronunciation:m[0]==='廊下'?'ローカ':'コーエン'}));
}};
test('physical context supports washing, conflicting and distant evidence does not',()=>{
  const groups=[['靴下が汚れた','すぐ選択しろ'],['選択しろ'],['靴下の色を選ぶ','選択しろ']].map(g=>g.map(cue));
  prepare(groups,{},dict);
  assert.deepEqual(groups.map(g=>g.at(-1).ja),['すぐ洗濯しろ','選択しろ','選択しろ']);
  assert.equal(groups[0][1].whisper,'すぐ選択しろ');
  assert.equal(groups[0][1].selectable,false);
});
test('period language respects an explicit family name and contrary evidence',()=>{
  const group=['家賃だ','大谷さん','岡戸違いだ','真珠です','指輪と遺書'].map(cue);
  prepare([group],{'大谷':'Otani'},dict);
  assert.equal(group[1].ja,'大谷さん');
  assert.deepEqual(group[1].names,{'大谷':'Otani'});
  assert.equal(group[2].ja,'お門違いだ');
  assert.equal(group[3].ja,'真珠です');
});
test('a clear film-wide majority can link variant kanji, ties cannot',()=>{
  for(const n of [1,3]){
    const other=cue('河村先生');
    prepare([Array.from({length:n},()=>cue('川村先生')),[other]],{},dict);
    assert.equal(other.ja,n===3?'川村先生':'河村先生');
    assert.equal(Object.values(other.names)[0],'Kawamura');
  }
});
test('accept only one whole matching noun and protect titles, glossary and repeated tokens',()=>{
  for(const [line,to] of [['公演','廊下'],['公演','公園へ'],['公演先生','講演'],['公演と公演','講演'],['公演','一万円']]){
    assert.equal(validate(cue(line),'公演',to,dict,{}),false);
  }
  assert.equal(validate(cue('公演'),'公演','講演',dict,{公演:'reserved'}),false);
  const row=cue('明日の公演');
  assert.ok(validate(row,'公演','講演',dict,{}));
  assert.equal(row.ja,'明日の講演');
  assert.equal(row.whisper,'明日の公演');
});
test('a checkpointed correction reaches the translator with original times and audit',async()=>{
  const group=[cue('公演です')],saved={};
  await correct([group],[{group,prior:[],next:[]}],{},dict,()=>[{from:'公演',to:'講演'}],
    {unit:(k,v,fn)=>fn()},(k,v)=>saved[k]=v,()=>{});
  assert.match(saved['context.ja.srt'],/00:00:01,000\n講演です/);
  assert.equal(saved['context.json'][0].proposal.accepted,true);
  assert.equal(group[0].ja,'講演です');
});
