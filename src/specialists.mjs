import {writeSrt} from './subtitles.mjs';

export const specialists={
  HY30:{file:'Hy-MT2-30B-A3B-Q5_K_M.gguf',bytes:21374041952},
  CAT7: {file:'CAT-Translate-7b.Q8_0.gguf',bytes:7955662016},
  HY7: {file:'HY-MT2-7B-Q8_0.gguf',bytes:7981928896}
};
export function promptFor(id,source) {
  // These are the publishers' distinct tokenizer templates, including CAT's default system message.
  if(id==='CAT7')return ['<s>','<|im_start|>system\nYou are a helpful assistant.<|im_end|>\n<|im_start|>user\nTranslate the following Japanese text into English.\n\n',source,'<|im_end|>\n<|im_start|>assistant\n'];
  if(id==='HY30')return ['<｜hy_begin▁of▁sentence｜>','<｜hy_User｜>'+promptFor('HY7',source)[1],source,'<｜hy_Assistant｜>'];
  if(id==='HY7')return ['<|startoftext|>','Please accurately translate the following text into English.\nYou must retain the exact same number of delimiters in the translation. Strictly do not omit, escape, or translate these symbols, and pay close attention to their placement.\n\n',source,'<|extra_0|>'];
  throw Error('Unknown specialist');
}
export function cleanTranslation(text){
  const clean=text.replace(/<think>[\s\S]*?<\/think>/gi,'').replace(/^\s*\|+|\|+\s*$/g,'').trim();
  return /[ぁ-ヿ一-龠]|<\/?think>|<eos:|<｜hy_/i.test(clean)?'':clean;
}
export async function translateBlock(lines,id,generate) {
  const separator=id.startsWith('HY')?' ||| ':'\n';
  const raw=cleanTranslation(await generate(lines.join(separator)));
  const parts=raw.split(id.startsWith('HY')?/\s*\|\|\|\s*/:/\r?\n/).map(x=>cleanTranslation(x.replace(/\s+/g,' ')));
  if(parts.length===lines.length && parts.every(x=>x && !/^[-—–]+$/.test(x)))return parts;
  if(lines.length===1)return ['[unclear]'];
  const mid=Math.ceil(lines.length/2);
  return [...await translateBlock(lines.slice(0,mid),id,generate),...await translateBlock(lines.slice(mid),id,generate)];
}
export async function directTranslation({id,windows,rows,model,cores,log,save,plan,progress,restoring=false}) {
  const {LlamaCompletion}=await import('node-llama-cpp');
  let context,threads;
  async function generate(source){
    const desired=cores();
    if(threads!==desired){
      await context?.dispose();
      context=await model.createContext({contextSize:4096,threads:desired});
      threads=desired;
    }
    const [bos,pre,body,post]=promptFor(id,source);
    const input=[...model.tokenize((model.tokens.shouldPrependBosToken?'':bos)+pre,true),
      ...model.tokenize(body,false),...model.tokenize(post,true)];
    const completion=new LlamaCompletion({contextSequence:context.getSequence()});
    try{
      const {response,metadata}=await completion.generateCompletionWithMeta(input,{
        temperature:0,maxTokens:Math.min(1850,128+source.length*3),
        customStopTriggers:['<eos:6124c78e>','<|im_end|>','<|eos|>','<|endoftext|>']});
      if(metadata.stopReason==='maxTokens')return '';
      return response;
    } finally {completion.dispose({disposeSequence:true});}
  }
  try{
    for(const [i,{group}] of windows.entries()){
      plan?.before(2);
      progress(restoring?69+29*i/windows.length:36+62*i/windows.length,'Direct translation '+(i+1)+'/'+windows.length);
      const lines=group.map(r=>r.ja);
      const english=await log.unit('direct-'+i,lines,()=>translateBlock(lines,id,generate));
      group.forEach((r,j)=>r.english=r.possibleLoop?'[unclear]':cleanTranslation(english[j])||'[unclear]');
      save?.('partial.en.srt',writeSrt(rows.filter(r=>r.english),'english'));
    }
    plan?.capture(2);
    plan?.capture(3);
    plan?.before(4);
    save?.(restoring?'hy.en.srt':'film.en.srt',writeSrt(rows,'english'));
  }finally{await context?.dispose();}
}
