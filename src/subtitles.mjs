export function stamp(ms) {
  const sec = Math.floor(ms / 1000);
  const two = n => String(n).padStart(2, '0');
  return [Math.floor(sec / 3600), Math.floor(sec / 60) % 60, sec % 60].map(two).join(':')
    + ',' + String(ms % 1000).padStart(3, '0');
}
export function readSrt(text, repairWhisper=false) {
  const time = x => x.split(/[:,.]/).reduce((n, z, i) => n * (i === 3 ? 1000 : 60) + Number(z), 0);
  const rows = text.trim().split(/\r?\n\s*\r?\n/).map(block => {
    const [, timing, ...words] = block.split(/\r?\n/);
    const [start, end] = timing.split(' --> ').map(time);
    return { start, end, ja: words.join(' ').trim() };
  });
  if(repairWhisper){
    // Whisper sometimes emits empty or instantaneous segments. Preserve words
    // on a neighbouring timed cue rather than inventing a display interval.
    const fixed=[];
    let pending='';
    for(const row of rows){
      if(!row.ja)continue;
      const prev=fixed.at(-1);
      if(!Number.isSafeInteger(row.start)||!Number.isSafeInteger(row.end))throw Error('Malformed Whisper timestamp');
      row.start=Math.max(row.start,prev?.end??0);
      if(row.end<=row.start){
        if(prev){if(!prev.ja.endsWith(row.ja))prev.ja+=' '+row.ja;}
        else pending+=row.ja+' ';
        continue;
      }
      fixed.push({...row,ja:pending+row.ja});
      pending='';
    }
    if(pending)throw Error('No timed Whisper cues');
    if(fixed.length)writeSrt(fixed,'ja');
    return fixed;
  }
  writeSrt(rows, 'ja');
  return rows;
}
export function writeSrt(rows, key) {
  if (!rows.length) throw Error('No dialogue');
  let last = 0;
  return rows.map(({start, end, [key]: text}, i) => {
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < last || end <= start || !text?.trim() || (key === 'english' && /^[-—–]+$/.test(text.trim())))
      throw Error('Invalid subtitle ' + (i + 1));
    last = end;
    return (i + 1) + '\n' + stamp(start) + ' --> ' + stamp(end) + '\n' + text.trim() + '\n';
  }).join('\n');
}
export function scenes(rows, boundaries = []) {
  const groups = [];
  for (const row of rows) {
    const group = groups.at(-1);
    const prev = group?.at(-1);
    if (!prev || group.length >= 24 || row.start - prev.end > 5000 ||
        boundaries.some(t => prev.start < t && t <= row.start)) groups.push([]);
    groups.at(-1).push(row);
  }
  return groups;
}

export function sceneNames(names, rows) {
  return Object.fromEntries(Object.entries(names).filter(([spelling]) =>
    spelling.length > 0 && rows.some(row => row.ja.includes(spelling) || row.japanese?.includes(spelling))));
}
