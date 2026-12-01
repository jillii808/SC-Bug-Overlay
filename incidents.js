const fs = require('fs');
const { serverSummary } = require('./game-server');
const path = require('path');
const { randomUUID } = require('crypto');
// Live Issue Council upload dialog, checked 2026-11-03: 25 MB EACH.
// 24,000,000 leaves margin regardless of how the server defines MB.
const MAX_BYTES = 24000000;
const TYPES = new Set(['.jpg', '.jpeg', '.png', '.gif', '.txt', '.xml', '.log', '.ini']);
const read = p => JSON.parse(fs.readFileSync(p, 'utf8'));
const write = (p, value) => fs.writeFileSync(p, JSON.stringify(value, null, 2));
const safeId = id => { if (!/^[a-f0-9-]{36}$/.test(id || '')) throw new Error('Invalid issue or incident'); return id; };
const issueDir = (root, id) => path.join(root, 'issues', safeId(id));
function validateUrl(value) {
  if (!value) return '';
  const u = new URL(value);
  if (u.protocol !== 'https:' || u.hostname !== 'issue-council.robertsspaceindustries.com' || !/^\/projects\/[A-Z0-9-]+\/issues\/[A-Z]+-\d+\/?$/.test(u.pathname)) throw new Error('Paste an Issue Council issue link, not the create page.');
  return u.origin + u.pathname;
}
function listIssues(root) {
  const base = path.join(root, 'issues');
  if (!fs.existsSync(base)) return [];
  return fs.readdirSync(base, {withFileTypes:true}).filter(e=>e.isDirectory()).flatMap(e=>{
    try { const issue = read(path.join(issueDir(root,e.name),'issue.json')); return [{...issue, count:listIncidents(root,e.name).length}]; } catch { return []; }
  }).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
}
function listIncidents(root, id) {
  const dir = path.join(issueDir(root,id),'incidents');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir,{withFileTypes:true}).filter(e=>e.isDirectory()).flatMap(e=>{
    try { const r = read(path.join(dir,safeId(e.name),'report.json')); return [{id:e.name,title:r.title,createdAt:r.capturedAt || r.createdAt,build:r.build,description:r.description,dxdiagPending:r.dxdiagPending}]; } catch { return []; }
  }).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
}
function createIncident(root, fields) {
  const now = new Date().toISOString(), id = fields.issueId ? safeId(fields.issueId) : randomUUID();
  const dir = issueDir(root,id);
  let issue;
  if (fields.issueId) issue=read(path.join(dir,'issue.json'));
  else issue={id,title:fields.title,createdAt:now,url:''};
  issue.updatedAt=now;
  const incidentId=randomUUID(), folder=path.join(dir,'incidents',incidentId);
  fs.mkdirSync(folder,{recursive:true}); write(path.join(dir,'issue.json'),issue);
  return {issueId:id,incidentId,folder};
}
function setIssueUrl(root,id,url) {
  const dir=issueDir(root,id), issue=read(path.join(dir,'issue.json'));
  issue.url=validateUrl(url); write(path.join(dir,'issue.json'),issue); return issue;
}
function splitText(source, dest, stem, ext, maxBytes) {
  const fd=fs.openSync(source,'r'), size=fs.fstatSync(fd).size, files=[];
  try {
    let offset=0, part=1;
    while(offset<size) {
      const buffer=Buffer.alloc(Math.min(maxBytes,size-offset)); const n=fs.readSync(fd,buffer,0,buffer.length,offset);
      if(!n) break;
      let take=n;
      if(offset+n<size) { const nl=buffer.lastIndexOf(10,n-1); if(nl>=0) take=nl+1; }
      const name=`${stem}-part-${String(part++).padStart(2,'0')}${ext}`;
      fs.writeFileSync(path.join(dest,name),buffer.subarray(0,take));files.push(name);offset+=take;
    }
  } finally {fs.closeSync(fd);}
  return files;
}
async function prepare(root,id,selected,{maxBytes=MAX_BYTES,compressImage}={}) {
  const dir=issueDir(root,id), issue=read(path.join(dir,'issue.json'));
  const available=listIncidents(root,id), ids=[...new Set(selected || [])];
  if(!ids.length) throw new Error('Select at least one incident.');
  if(ids.some(i=>!available.some(a=>a.id===i))) throw new Error('An incident is no longer available.');
  const dest=path.join(dir,'exports',new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8));
  fs.mkdirSync(dest,{recursive:true});
  const files=[], notes=[], reports=[];
  const rows=['ISSUE: '+issue.title, 'Issue Council: '+(issue.url || 'Search for an existing issue before creating a new one.'),
    `Selected incidents: ${ids.length} of ${available.length} saved locally.`,
    'These are repeated observations from one reporter, not independent community reproductions.',
    'Times are ISO 8601 UTC. Each incident retains its own build and reproduction steps.',
    'Upload limit verified 2026-11-03: 25 MB per file. Export target: under 24 MB per file.',
    'File-count and total-upload limits were not stated in the upload dialog; attach in small batches if needed.',
    'Text/log evidence is shown by the site as visible to you and admins. Review all evidence before upload.', ''];
  const ordered=available.filter(a=>ids.includes(a.id)).reverse();
  for(let index=0;index<ordered.length;index++) {
    const entry=ordered[index], folder=path.join(dir,'incidents',safeId(entry.id));
    const report=read(path.join(folder,'report.json')); reports.push(report);
    const prefix=`incident-${String(index+1).padStart(2,'0')}`, names=[];
    for(const original of ['screenshot.png','Game.log','dxdiag.txt']) {
      const src=path.join(folder,original); if(!fs.existsSync(src)) continue;
      if(original==='dxdiag.txt' && report.dxdiagPending) { notes.push(`${prefix}: DXDiag is still being generated; prepare again when ready.`); continue; }
      const size=fs.statSync(src).size; if(!size) continue;
      const ext=path.extname(original), stem=`${prefix}-${path.basename(original,ext)}`;
      if(!TYPES.has(ext)) continue;
      let out=[];
      if(size<=maxBytes) { const name=stem+ext; fs.copyFileSync(src,path.join(dest,name));out=[name]; }
      else if(['.txt','.log','.xml','.ini'].includes(ext)) out=splitText(src,dest,stem,ext,maxBytes);
      else if(compressImage) {
        const bytes=await compressImage(src,maxBytes);
        if(bytes && bytes.length<=maxBytes) { const name=stem+'.jpg';fs.writeFileSync(path.join(dest,name),bytes);out=[name];notes.push(`${prefix}: screenshot exported as a smaller JPEG; original kept locally.`); }
      }
      if(!out.length) notes.push(`${prefix}: ${original} omitted from upload folder because it exceeds the size limit; original kept locally.`);
      names.push(...out);files.push(...out);
    }
    if(fs.existsSync(path.join(folder,'clip.mp4'))) notes.push(`${prefix}: video kept locally. Issue Council accepts YouTube/Vimeo links, not MP4 files.`);
    if(!fs.existsSync(path.join(folder,'Game.log'))) notes.push(`${prefix}: no Game.log snapshot available.`);
    rows.push(`${prefix.toUpperCase()} — ${report.capturedAt || report.createdAt}`,`Build: ${report.build || 'Not recorded'}`,
      `Title: ${report.title}`,`What happened: ${report.description || 'Not recorded'}`,`Location / context: ${report.context || 'Not recorded'}`,serverSummary(report.server),
      'Steps to reproduce:',report.steps || 'Not recorded',`Expected: ${report.expected || 'Not recorded'}`,
      `Workaround: ${report.workaround || 'Not recorded'}`,`Reported frequency (1–5): ${report.frequency || 'Not recorded'}`,
      `Evidence: ${names.join(', ') || 'No supported evidence available'}`,'');
  }
  rows.push('EXPORT NOTES',...notes);
  const summary=Buffer.from(rows.join('\r\n'),'utf8');
  if(summary.length>maxBytes) throw new Error('Summary exceeds the export limit. Select fewer incidents.');
  fs.writeFileSync(path.join(dest,'incident-summary.txt'),summary); files.unshift('incident-summary.txt');
  const newest=reports[reports.length-1];
  // Only preparing for Council activates the bridge; documenting locally never does.
  const handoff={...newest,id:path.basename(dest),title:issue.title,files,rev:1,dxdiagPending:false,
    manualEvidence:true,localOnly:false,incidentCount:ids.length,description:newest.description,
    issueId:id,issueUrl:issue.url || ''};
  write(path.join(dest,'report.json'),handoff);
  return {folder:dest,files,notes,report:handoff,issue,bytes:files.reduce((n,f)=>n+fs.statSync(path.join(dest,f)).size,0)};
}
module.exports={MAX_BYTES,TYPES,issueDir,listIssues,listIncidents,createIncident,setIssueUrl,prepare,validateUrl};
