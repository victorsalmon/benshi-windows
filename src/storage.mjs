import {specialists} from './specialists.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const MiB=1024**2;
const guard=128*MiB;
const defaults=[65536,131072,196608,262144,393216];
const labels=['Transcribe Japanese','Check Japanese and names','Translate to English','Verify meaning','Export subtitles and review'];
export const models={RESTORE:specialists.HY30.bytes+10508873856+2404222421+306931010,HY30:specialists.HY30.bytes,CAT7:specialists.CAT7.bytes,HY7:specialists.HY7.bytes,Q5_K_M:10508873856,Q6_K:26883306816,Q8_0:34817719616};
export const whisperSize=1081140203;
const profile=()=>path.join(process.env.LOCALAPPDATA || os.homedir(),'Benshi','storage-v2.json');
const machine=()=>os.hostname()+' '+os.cpus()[0].model;
export function cached(location=profile()) {
  try {
    const data=JSON.parse(fs.readFileSync(location,'utf8'));
    if(data.machine===machine() && typeof data.date==='string' && Number.isFinite(Date.parse(data.date)) &&
      Number.isFinite(data.seconds) && data.seconds>=110 && data.seconds<=120 && Array.isArray(data.bytes) &&
      data.bytes.length===5 && data.bytes.every(n=>Number.isSafeInteger(n)&&n>0) &&
      Number.isFinite(data.elapsed) && data.elapsed>0 && Object.hasOwn(models,data.quant)) return data;
  } catch { /* First use or invalid cache. */ }
  return null;
}
export function remember(seconds,bytes,elapsed,quant,location=profile()) {
  if(!Number.isFinite(seconds) || seconds<110 || seconds>120 || bytes.length!==5 ||
    !bytes.every(n=>Number.isSafeInteger(n)&&n>0) || !Number.isFinite(elapsed) || elapsed<=0 ||
    !Object.hasOwn(models,quant)) return false;
  fs.mkdirSync(path.dirname(location),{recursive:true});
  const tmp=location+'.'+process.pid;
  fs.writeFileSync(tmp,JSON.stringify({machine:machine(),asr:process.env.ASR||'q5',date:new Date().toISOString(),seconds,bytes,elapsed,quant}));
  fs.renameSync(tmp,location);
  return true;
}
export function duration(film) {
  const seconds=Number(execFileSync(path.resolve('media/bin/ffprobe.exe'),['-v','error','-show_entries','format=duration','-of','csv=p=0',film],
    {encoding:'utf8',timeout:30000,windowsHide:true}).trim());
  if(!Number.isFinite(seconds)||seconds<=0) throw Error('Cannot determine film duration. Check the media file and FFprobe.');
  return seconds;
}
export function estimate(seconds,cuts=[],sample=null) {
  if(!Number.isFinite(seconds) || seconds<=0 || !Array.isArray(cuts) ||
    cuts.some((x,i)=>!Number.isSafeInteger(x) || x<=(cuts[i-1]??0))) throw Error('Invalid duration or scene cuts');
  const times=[0,...cuts.map(x=>x/1000).filter(x=>x<seconds),seconds];
  let longest=0;
  for(let i=1;i<times.length;i++) longest=Math.max(longest,times[i]-times[i-1]);
  const wav=Math.ceil(Math.max(Math.min(124,longest)*32000,Math.min(29.5,longest)*176400))+4096;
  let last=0;
  const stages=defaults.map((base,i)=>{
    const scaled=sample ? sample.bytes[i]*seconds/sample.seconds : base*seconds/120;
    last=Math.max(last,Math.ceil(scaled)+4096*(times.length+3));
    return last;
  });
  const peak=Math.max(wav+stages[0],stages[4]);
  return {wav,stages,peak,required:Math.ceil(peak*1.25)+guard};
}
export const size=n=>n>=1024*MiB?(n/(1024*MiB)).toFixed(2)+' GiB':
  n>=MiB?(n/MiB).toFixed(1)+' MiB':Math.ceil(n/1024)+' KiB';
export function available(folder) {
  const {bavail,bsize}=fs.statfsSync(folder);
  return bavail*bsize;
}
export function check(folder,need,stage,free=available(folder)) {
  if(free<need) throw Error(stage+' needs '+size(need)+' free in '+folder+'. Available '+size(free)+'. Free at least '+size(need-free)+' and try again.');
}
export function occupied(folder) {
  return fs.readdirSync(folder,{withFileTypes:true}).reduce((sum,entry)=>
    sum+(entry.isDirectory() && entry.name==='checkpoints'?occupied(path.join(folder,entry.name)):
      entry.isFile() && !['audio.wav','voices.wav','second.wav'].includes(entry.name)?fs.statSync(path.join(folder,entry.name)).size:0),0);
}
export function storagePlan(folder,seconds,cuts,quant) {
  const plan=estimate(seconds,cuts,cached());
  const bytes=[0,0,0,0,0];
  const start=Date.now();
  return {
    begin(){ check(folder,plan.required,'Full operation'); },
    before(index,extra=0){
      // Existing output has already been charged to the free space on this volume.
      check(folder,guard+extra+Math.ceil(plan.stages[index]*1.25),labels[index]);
    },
    capture(index){ bytes[index]=Math.max(bytes[index],occupied(folder)); },
    finish(){return remember(seconds,bytes,(Date.now()-start)/1000,quant);}
  };
}
export function preview(film,quant) {
  const folder=path.dirname(film);
  const seconds=duration(film);
  const config=fs.existsSync(film+'.json')?JSON.parse(fs.readFileSync(film+'.json','utf8')):{};
  const cuts=config.cutsMs??[];
  const sample=cached();
  const free=available(folder);
  const plan=estimate(seconds,cuts,sample);
  const minutes=sample ? Math.ceil(sample.elapsed*seconds/sample.seconds/60) : 0;
  const time=minutes<60 ? minutes+' min' : Math.floor(minutes/60)+' h '+(minutes%60)+' min';
  const lines=[
    'Benshi creates timed Japanese subtitles, then translates them into English. It has no full subtitle editor. Use a dedicated editor such as Subtitle Edit for wording, timing and line breaks.',
    '',path.basename(film)+'   |   '+(seconds/60).toFixed(1)+' min',
    'Output folder  '+folder,'Free now  '+size(free)+'     Recommended free  '+size(plan.required),
    free>=plan.required?'Enough room for the estimated peak plus a safety margin.':'Short by '+size(plan.required-free)+'. Free space before a full run.',
    '','Estimated extra disk space by stage, including earlier files',
    'Extract temporary audio      '+size(plan.wav)+'  (largest passage)',
    labels[0]+'      '+size(plan.stages[0]+plan.wav)+'  (before WAV cleanup)',
    'After WAV cleanup      '+size(plan.stages[0]),
    ...(quant==='RESTORE'?['Second speech reading and alignment      '+size(plan.stages[1]),'Qwen and Hy-MT2 translations      '+size(plan.stages[2]),'Disagreements and exports      '+size(plan.stages[4])]:specialists[quant]?['Direct translation      '+size(plan.stages[2]),'Uses raw Japanese without the Qwen terminology and verification passes.']:
      labels.slice(1).map((label,i)=>label+'      '+size(plan.stages[i+1]))),
    'Kept at finish      '+size(plan.stages[4]),
    'Estimated peak      '+size(plan.peak)+'     Margin      25% plus 128 MiB','',
    quant?'Existing Whisper and '+quant+' models occupy '+size((process.env.ASR==="fp16"?3095033483:whisperSize)+models[quant])+'.':'Existing Whisper and translation models occupy 8.4 to 35.4 GiB, depending on model.',
    ...(quant==='RESTORE'?['Restoration compares Whisper and Qwen speech, then Qwen 14B and Hy-MT2 30B translations. Review the separate vocal and overlapping voice suggestions before release.']:[]),
    'Saved after each audio segment and translation pass. Reopen the same file and models to resume.',
    'The film and installed models are excluded from extra space.',
    'Dialogue density and the number of cuts affect these estimates.',
    sample?'Local sample from '+sample.date.slice(0,10)+'   |   '+Math.round(sample.seconds)+' s   |   '+sample.quant:
      'No saved sample yet. Using audio format and provisional file sizes.',
    sample && quant===sample.quant && (sample.asr||'q5')===(process.env.ASR||'q5')?'Rough time at sampled speed   '+time+'. CPU load and dialogue vary.':
      'Timing depends on the model, dialogue and CPU load. A feature can take hours.',
    seconds<110?'Choose a film at least 110 seconds long to benchmark.':
      'The benchmark uses the first two minutes of footage. Processing can take longer. Results stay beside the film. Redo it only if you want new estimates.'
  ];
  return [Number(free>=plan.required),Number(!!sample),Number(seconds>=110 && free>=estimate(Math.min(120,seconds),cuts,sample).required),...lines].join('\n');
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try {console.log(preview(process.env.FILM,process.env.QUANT));}
  catch(error){console.error(error.message);process.exitCode=1;}
}
