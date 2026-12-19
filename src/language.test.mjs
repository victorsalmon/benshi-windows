import assert from 'node:assert/strict';
import test from 'node:test';
import {retrieve,guidance,turns} from './language.mjs';
import {reviewPage,retainDraft,exportTracks} from './review.mjs';
const lookup=(...lines)=>retrieve(lines.map(ja=>({ja}))).map(list=>list.map(h=>h.term));
test('a reunion and a meal retrieve different senses',()=>{
  assert.deepEqual(lookup('久しぶりですね','おかわりなかったですか')[1],['お変わりない']);
  assert.deepEqual(lookup('みそ汁を','おかわりください')[1],['お替わり']);
});
test('retrieval respects negative evidence and independent scene calls',()=>{
  assert.deepEqual(lookup('宝石店で','真珠を選ぶ')[1],[]);
  assert.deepEqual(lookup('真珠だ')[0],['真珠・心中']);
  assert.deepEqual(lookup('今日はいい天気だ')[0],[]);
});
test('recognizes different surface forms, amounts and honorifics',()=>{
  assert.deepEqual(lookup('首を括った','首 でも くくる'),[['首を括る'],['首を括る']]);
  assert.ok(lookup('百二十両を受け取る')[0].includes('両'));
  assert.ok(lookup('御奉行所に伺います')[0].includes('謙譲語'));
});
test('only matched lines carry evidence, with their original indexes',()=>{
  const rows=[{ja:'雨だ'},{ja:'足を洗いたい'}];
  retrieve(rows).forEach((hints,i)=>rows[i].hints=hints);
  assert.deepEqual(guidance(rows).map(x=>x.id),[1]);
  assert.match(guidance(rows)[0].notes[0],/悪い稼業/);
  assert.deepEqual(turns([{speaker:'A',listener:'B',act:'request'}]),[{id:0,speaker:'A',listener:'B',act:'request'}]);
});
test('review exposes uncertain roles, modern Japanese and ambiguous readings as plain text',()=>{
  const row={start:0,ja:'真珠',japanese:'真珠',modern:'<script>bad',speaker:'?',listener:'B',act:'ask',flag:'-',warning:'-',english:'Pearl',draft:'Pearl'};
  row.hints=retrieve([row])[0];
  const page=reviewPage([row],[],'Q5_K_M');
  assert.match(page,/長音と場面を要確認/);
  assert.match(page,/Uncertain speaker/);
  assert.match(page,/&lt;script&gt;bad/);
  assert.doesNotMatch(page,/<script>bad/);
});

test('every proposed rewrite stays separate, including a silent change in ownership',()=>{
  const row={start:0,end:2000,ja:'あの人の家',modern:'あの人の家',japanese:'あの人の家',draft:'Their house',hints:[],flag:'-'};
  retainDraft(row,{english:'My house',warning:'-'});
  const files={};
  exportTracks([row],[],'Q5_K_M',(name,value)=>{files[name]=value;});
  assert.match(files['film.en.srt'],/Their house/);
  assert.doesNotMatch(files['film.en.srt'],/My house/);
  assert.match(files['review-suggestions.en.srt'],/My house/);
  assert.match(files['review.html'],/Suggested revision/);
});
