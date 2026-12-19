// Offline evaluation only. Do not import reference material into the inference worker.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const penalties={correct:0,awkward:0,length:0,nuance:1,omission:4,role:6,reversal:8,invention:10,silence:10};
export function compareRatings(records){
  if(!Array.isArray(records)||!records.length)throw Error('No assessments');
  const names=Object.keys(records[0].ratings).sort();
  const ids=new Set();
  const result=Object.fromEntries(names.map(model=>[model,{checks:0,clear:0,severe:0,penalty:0,heldOut:0,heldOutPenalty:0}]));
  for(const {id,ratings,heldOut} of records){
    if(!id||ids.has(id)||!names.length||JSON.stringify(Object.keys(ratings).sort())!==JSON.stringify(names))
      throw Error('Each check needs a unique ID and the same candidates');
    ids.add(id);
    for(const name of names){
      const item=result[name],label=ratings[name];
      if(typeof label!=='string'||!Object.hasOwn(penalties,label))throw Error('Invalid rating at '+id);
      const cost=penalties[label];
      item.checks++;
      item.penalty+=cost;
      if(cost===0)item.clear++;
      if(cost>=6)item.severe++;
      if(heldOut){item.heldOut++;item.heldOutPenalty+=cost;}
    }
  }
  return result;
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const input=JSON.parse(fs.readFileSync(process.argv[2],'utf8').replace(/^\uFEFF/,''));
  console.log(JSON.stringify(compareRatings(input),null,2));
}
