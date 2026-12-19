import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';

const digest=s=>createHash('sha256').update(s).digest('hex');
export async function fingerprint(file) {
  const hash=createHash('sha256');
  for await(const bytes of fs.createReadStream(file,{highWaterMark:4194304})) hash.update(bytes);
  return hash.digest('hex');
}
export function atomic(file,data) {
  const tmp=file+'.'+randomUUID()+'.writing';
  const fd=fs.openSync(tmp,'wx');
  try { fs.writeFileSync(fd,data); fs.fsyncSync(fd); }
  finally { fs.closeSync(fd); }
  fs.renameSync(tmp,file);
}
export function passages(ms,cuts=[],limit=120000) {
  if(!Number.isSafeInteger(limit)||limit<1000) throw Error('Invalid passage length');
  const result=[];
  let start=0;
  for(const end of [...cuts,ms]){
    if(!Number.isSafeInteger(end)||end<=start) throw Error('Invalid passage boundary');
    const pieces=Math.ceil((end-start)/limit);
    const span=end-start;
    for(let i=0;i<pieces;i++){
      const a=start+Math.round(i*span/pieces), b=start+Math.round((i+1)*span/pieces);
      result.push({start:a,end:b,from:Math.max(start,a-2000),to:Math.min(end,b+2000)});
    }
    start=end;
  }
  return result;
}
export function anchored(rows,{start,end,from}) {
  return rows.flatMap(row=>{
    const middle=from+(row.start+row.end)/2;
    if(middle<start||middle>=end) return [];
    return [{...row,start:Math.max(start,from+row.start),end:Math.min(end,from+row.end)}];
  });
}
// Only reconcile a long exact suffix/prefix at a clipped, padded boundary.
// Preserve short repetitions and never join across explicit scene cuts.
export function appendPassage(rows,part,{start,from}){
  const prev=rows.at(-1),first=part[0];
  if(from<start && prev?.end===start && first?.start===start){
    for(let n=Math.min(prev.ja.length,first.ja.length);n>=10;n--){
      const repeated=first.ja.slice(0,n);
      if(prev.ja.endsWith(repeated) && repeated.replace(/\s/g,'').length>=10){
        const rest=first.ja.slice(n).trim();
        if(rest)rows.push({...first,ja:rest});
        else prev.end=first.end;
        rows.push(...part.slice(1));
        return;
      }
    }
  }
  rows.push(...part);
}
export function journal(folder,identity,onReuse=()=>{}) {
  const root=path.join(folder,'checkpoints');
  const id=digest(JSON.stringify(identity));
  const manifest=path.join(folder,'benshi-session.json');
  if(fs.existsSync(manifest)){
    const saved=JSON.parse(fs.readFileSync(manifest,'utf8'));
    if(saved.id!==id) throw Error('Source, model or settings changed. Start a new job to preserve the saved work.');
  } else {
    atomic(manifest,JSON.stringify({id,version:1,model:identity.quant,mode:identity.mode}));
  }
  fs.mkdirSync(root,{recursive:true});
  return {
    async unit(label,input,run){
      if(!/^[a-z0-9-]+$/.test(label))throw Error('Invalid checkpoint label');
      const key=digest(JSON.stringify([id,input]));
      const file=path.join(root,label+'.json');
      if(fs.existsSync(file)){
        let item;
        try { item=JSON.parse(fs.readFileSync(file,'utf8')); }
        catch(error){if(!(error instanceof SyntaxError))throw error;}
        if(item?.key===key && item.value!==undefined && digest(JSON.stringify(item.value))===item.sha){
          onReuse(label);
          return item.value;
        }
      }
      const value=await run();
      atomic(file,JSON.stringify({key,value,sha:digest(JSON.stringify(value))}));
      return value;
    },
    finish(){atomic(path.join(folder,'benshi-finished.json'),JSON.stringify({id,finished:new Date().toISOString()}));}
  };
}
