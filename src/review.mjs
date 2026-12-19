import {stamp,writeSrt} from './subtitles.mjs';
const html = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
// A second pass can change a pronoun or lose a plot detail without warning.
// Preserve both complete tracks. Do not silently accept a rewrite.
export function retainDraft(row, proposal) {
  row.english=row.draft;
  row.suggestion=proposal.english;
  row.warning=proposal.warning;
}
export function exportTracks(rows,bible,quant,save) {
  const primary=writeSrt(rows,'english');
  const alternate=writeSrt(rows,'suggestion');
  save('film.en.srt',primary);
  save('review-suggestions.en.srt',alternate);
  save('review.html',reviewPage(rows,bible,quant));
}
export function reviewPage(rows, bible, quant) {
  return '<!doctype html><html lang="en"><meta charset=utf-8><title>Benshi | Meaning review</title>'+
    '<style>body{font:16px/1.55 system-ui;color:#193239;margin:3vw;background:#faf8f2}th{background:#193239;color:white;position:sticky;top:0}table{border-collapse:collapse;width:100%}td,th{padding:12px;border-bottom:1px solid #bbb;text-align:left;vertical-align:top}td{background:white}mark{background:#ffed9f}summary,button{cursor:pointer}details{margin:1em 0}button{padding:.7em}small{display:block}</style>'+
    '<h1>Benshi · Meaning review</h1><p>Model '+html(quant)+' · '+rows.length+' cues. The main English SRT keeps the translation pass. Suggested edits are separate. Modern Japanese and speaker roles are interpretations. Letters identify possible speakers within a scene. Check flagged lines against the audio. Unflagged lines can still be wrong.</p>'+
    '<details><summary>Film Bible · machine suggestions</summary>'+bible.map((n,i)=>'<p><b>'+(i+1)+'</b> '+html(n.scene)+'<br>'+html(n.terms)+'</p>').join('')+'</details>'+
    '<label><input type=checkbox id=filter> Show only changes or warnings</label><table><thead><tr><th>Start<th>Japanese transcript<th>Proposed Japanese<th>Modern Japanese and roles<th>English<th>Review</tr></thead><tbody>'+
    rows.map(r=>{
      const proposed=r.suggestion && r.english!==r.suggestion;
      const notes=[proposed?'Review proposes a change. Compare both readings.':'',r.flag,r.warning,...r.hints.map(h=>h.check),r.speaker==='?'||r.listener==='?'?'Uncertain speaker or listener':''].filter(v=>v && v.trim()!=='-').map(html).join('<br>');
      const changed=r.japanese!==r.ja;
      return '<tr class="'+(notes||changed||proposed?'check':'clean')+'"><td>'+stamp(r.start)+
        '<td lang=ja>'+html(r.ja)+'<td lang=ja>'+(changed?'<mark>'+html(r.japanese)+'</mark>':'Unchanged')+
        '<td><span lang=ja>'+html(r.modern)+'</span><small>'+html(r.speaker)+' → '+html(r.listener)+'</small>'+html(r.act)+
        (r.hints.length?'<details><summary>Usage notes ('+r.hints.length+')</summary>'+r.hints.map(h=>'<p lang=ja><b>'+html(h.term)+'</b> '+html(h.meaning)+'</p>').join('')+'</details>':'')+
        '<td>'+html(r.english)+(proposed?'<details open><summary>Suggested revision</summary>'+html(r.suggestion)+'</details>':'')+
        '<td>'+notes+'</tr>';
    }).join('')+'</tbody></table><script>document.querySelector("#filter").onchange=e=>document.querySelectorAll(".clean").forEach(r=>r.hidden=e.target.checked)</script></html>';
}
