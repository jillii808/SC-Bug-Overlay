const $ = (s) => document.querySelector(s);
const fab = $('#fab');
let clipReady = false;

// ---- Small round button: click = capture, drag = move, right-click = menu ----
let drag = null;
fab.addEventListener('mousedown', async (e) => {
  if (e.button !== 0) return;
  drag = { x: e.screenX, y: e.screenY, moved: false, start: null };
  drag.start = await window.bug.getPos();
});
window.addEventListener('mousemove', (e) => {
  if (!drag || !drag.start) return;
  const dx = e.screenX - drag.x, dy = e.screenY - drag.y;
  if (!drag.moved && Math.hypot(dx, dy) < 5) return;
  drag.moved = true;
  window.bug.moveTo(drag.start[0] + dx, drag.start[1] + dy);
});
window.addEventListener('mouseup', () => {
  if (!drag) return;
  const d = drag; drag = null;
  if (d.moved) window.bug.moved(); else window.bug.capture();
});
fab.addEventListener('contextmenu', (e) => { e.preventDefault(); window.bug.menu(); });

// ---- Recorder status dot ----
window.bug.on('rec-state', ({ state, detail, recording }) => {
  const dot = $('#recDot');
  dot.className = 'rec' + (state === 'error' ? ' error' : !recording ? ' paused' : '');
  fab.title = state === 'error' ? `Recording problem: ${detail}` : recording ? 'Report a bug (F6) — recording the last minute' : 'Report a bug (F6) — recording paused';
});

// ---- Report form ----
const fields = ['fTitle', 'fDesc', 'fCat', 'fBuild', 'fSteps', 'fExpected', 'fWork', 'fFreq'];
const remember = ['fCat']; // build comes from the game; only the category is remembered
const show = (on) => { $('#panel').hidden = !on; document.body.classList.toggle('collapsed', !on); };
const setMsg = (t, kind = '') => { const m = $('#msg'); m.hidden = !t; m.textContent = t || ''; m.dataset.kind = kind; };
function requiredFieldMessage() {
  const titleMissing = !$('#fTitle').value.trim(), descriptionMissing = !$('#fDesc').value.trim();
  if (titleMissing && descriptionMissing) return 'Add a title and a short description first.';
  if (titleMissing) return 'Add a title first.';
  if (descriptionMissing) return 'Add a short description first.';
  return '';
}
function refreshRequiredFields() {
  // Typing should clear validation feedback, not hide a save or folder error.
  if ($('#msg').dataset.kind === 'required') setMsg(requiredFieldMessage(), 'required');
}
for (const id of ['fTitle', 'fDesc']) {
  $('#' + id).addEventListener('input', refreshRequiredFields);
  $('#' + id).addEventListener('change', refreshRequiredFields);
}


window.bug.on('captured', async ({ thumb, shot, build }) => {
  $('#panelTitle').textContent='Incident report';
  $('#library').hidden=true; $('#captureForm').hidden=false; $('#captureFooter').hidden=false;
  $('#fContext').value=''; showIssueOptions([]);
  window.bug.listIssues().then(items=>showIssueOptions(items)).catch(()=>setMsg('Could not load saved issues.'));
  updateFolderPath();
  clipReady = false;
  fields.forEach((id) => { $('#' + id).value = ''; });
  remember.forEach((id) => { try { $('#' + id).value = localStorage.getItem(id) || ''; } catch {} });
  if (build) $('#fBuild').value = build.text; // read from the game's own install files
  else { try { $('#fBuild').value = localStorage.getItem('fBuild') || ''; } catch {} }
  $('#buildDot').className = build ? 'ok' : 'bad';
  $('#buildTxt').textContent = build ? `Build: ${build.text}` : 'Build not found: enter it under More details';
  $('#buildTxt').title = build ? build.detail : '';
  setMsg('');
  $('#thumb').src = thumb || ''; $('#thumb').hidden = !thumb; $('#noThumb').hidden = !!thumb;
  $('#shotDot').className = shot ? 'ok' : 'bad'; $('#shotTxt').textContent = shot ? 'Screenshot captured' : 'Screenshot failed';
  $('#clipDot').className = ''; $('#clipTxt').textContent = 'Clip: building…';
  $('#btnSave').disabled = false; $('#btnCouncil').disabled=false; $('#btnSave').textContent = 'Save incident locally';
  show(true);
  $('#fTitle').focus();
});
window.bug.on('clip-status', (r) => {
  clipReady = r.ok;
  $('#clipDot').className = r.ok ? 'ok' : 'bad';
  $('#clipTxt').textContent = r.ok ? `Clip ready (${(r.bytes / 1048576).toFixed(1)} MB)` : `No clip: ${r.error}`;
});
window.bug.on('collapsed', () => { show(false); });
window.bug.on('quick-done', (r) => { // one-key save finished: flash green (saved) or red (failed)
  const cls = r && r.ok ? 'done' : 'fail';
  fab.classList.add(cls); setTimeout(() => fab.classList.remove(cls), 2500);
});

$('#btnMore').onclick = () => {
  const open = $('#more').hidden;
  $('#more').hidden = !open;
  $('#btnMore').textContent = (open ? '▾' : '▸') + ' More details the Issue Council asks for';
  $('#btnMore').setAttribute('aria-expanded', String(open));
};
$('#btnMenu').onclick = () => window.bug.menu();
$('#btnClose').onclick = () => window.bug.collapse();
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#panel').hidden) window.bug.discard(); });

async function saveIncident(destination) {
  const title = $('#fTitle').value.trim(), description = $('#fDesc').value.trim();
  if (!title || !description) return setMsg(requiredFieldMessage(), 'required');
  setMsg('');
  $('#btnSave').disabled = true; $('#btnCouncil').disabled=true; $('#btnSave').textContent = 'Saving…';
  const res = await window.bug.save({
    title, description, destination, issueId:$('#fIssue').value, context:$('#fContext').value.trim(), category: $('#fCat').value.trim(), build: $('#fBuild').value.trim(), steps: $('#fSteps').value.trim(),
    expected: $('#fExpected').value.trim(), workaround: $('#fWork').value.trim(), frequency: $('#fFreq').value, dxdiag: true,
  }).catch(e=>({ok:false,error:e.message}));
  if (!res.ok) { $('#btnSave').disabled = false; $('#btnCouncil').disabled=false; $('#btnSave').textContent = 'Save incident locally'; return setMsg('Could not save: ' + res.error); }
  remember.forEach((id) => { try { localStorage.setItem(id, $('#' + id).value.trim()); } catch {} });
  try { if (!$('#buildTxt').textContent.startsWith('Build: ')) localStorage.setItem('fBuild', $('#fBuild').value.trim()); } catch {}
  fab.classList.add('done'); setTimeout(() => fab.classList.remove('done'), 2500);
};

$('#btnSave').onclick=()=>saveIncident('local');
$('#btnCouncil').onclick=()=>saveIncident('council');
function showIssueOptions(items, id='') {
  const select=$('#fIssue');
  select.replaceChildren(new Option('New issue',''));
  items.forEach(i=>select.add(new Option(`${i.title} (${i.count} ${i.count===1?'incident':'incidents'})`,i.id)));
  select.value=id;
}
async function updateFolderPath() {
  const id=$('#fIssue').value;
  try {
    const folder=await window.bug.reportFolder(id);
    if ($('#fIssue').value===id) $('#folderPath').textContent=folder;
  } catch(e) {setMsg(e.message);}
}
$('#chooseFolder').onclick=async()=>{
  try {
    const choice=await window.bug.chooseReportFolder($('#fIssue').value);
    if (!choice) return;
    showIssueOptions(choice.issues,choice.issueId);
    $('#fIssue').onchange();
  } catch(e) {setMsg(e.message);}
};
$('#openFolder').onclick=()=>window.bug.openReportFolder($('#fIssue').value).catch(e=>setMsg(e.message));
$('#fIssue').onchange=()=>{
  updateFolderPath();
  if($('#fIssue').value && !$('#fTitle').value.trim()) $('#fTitle').value=$('#fIssue').selectedOptions[0].textContent.replace(/ \(\d+ incidents?\)$/,'');
  refreshRequiredFields();
};
let libraryIssues=[];
function libraryMessage(text) { $('#libraryMsg').hidden=!text; $('#libraryMsg').textContent=text; }
async function loadLibraryIssue() {
  $('#prepared').hidden=true; libraryMessage(''); $('#incidentList').replaceChildren();
  const id=$('#libraryIssue').value;
  $('#openLibraryFolder').disabled=!id;
  $('#btnPrepare').disabled=!id;
  if(!id) return libraryMessage('No incidents saved yet. Capture a bug and choose Document this incident.');
  try {
    const list=await window.bug.listIncidents(id);
    list.forEach((i,index)=>{
      const label=document.createElement('label');label.className='incident check';
      const checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.value=i.id;checkbox.checked=index<3;
      checkbox.onchange=()=>{$('#prepared').hidden=true;};
      const text=document.createElement('span');text.textContent=new Date(i.createdAt).toLocaleString()+' · '+(i.build || 'Build unknown')+'\n'+i.description+(i.dxdiagPending?'\nSystem specs still being generated':'');
      label.append(checkbox,text);$('#incidentList').append(label);
    });
  } catch(e) {libraryMessage(e.message);}
}
window.bug.on('library',async ({issueId})=>{
  $('#panelTitle').textContent='Incident library';
  show(true);$('#captureForm').hidden=true;$('#captureFooter').hidden=true;$('#library').hidden=false;
  $('#prepared').hidden=true;
  try {
    libraryIssues=await window.bug.listIssues();$('#libraryIssue').replaceChildren();
    libraryIssues.forEach(i=>$('#libraryIssue').add(new Option(`${i.title} (${i.count} ${i.count===1?'incident':'incidents'})`,i.id)));
    if(issueId)$('#libraryIssue').value=issueId;
    await loadLibraryIssue();
  } catch(e) {libraryMessage(e.message);}
});
$('#libraryIssue').onchange=loadLibraryIssue;
$('#openLibraryFolder').onclick=()=>window.bug.openReportFolder($('#libraryIssue').value).catch(e=>libraryMessage(e.message));
$('#btnPrepare').onclick=async()=>{
  const incidentIds=[...$('#incidentList').querySelectorAll('input:checked')].map(i=>i.value);
  if(!incidentIds.length)return libraryMessage('Select at least one incident.');
  $('#btnPrepare').disabled=true;libraryMessage('Preparing files…');$('#prepared').hidden=true;
  try {
    const r=await window.bug.prepareEvidence({issueId:$('#libraryIssue').value,incidentIds});
    if(!r.ok)throw new Error(r.error);
    $('#packInfo').textContent=`${r.files.length} files · ${(r.bytes/1000000).toFixed(1)} MB total`;
    $('#packFiles').replaceChildren();r.files.forEach(name=>{const li=document.createElement('li');li.textContent=name;$('#packFiles').append(li);});
    $('#packNotes').textContent=r.notes.join('\n');$('#prepared').hidden=false;libraryMessage('');
    await window.bug.openPrepared('council');
  } catch(e) {libraryMessage(e.message);} finally {$('#btnPrepare').disabled=false;}
};
$('#btnOpenPack').onclick=()=>window.bug.openPrepared('folder');
$('#btnOpenCouncil').onclick=()=>window.bug.openPrepared('council');

// Show the installed version so an old running copy is easy to identify.
const versionLabel = document.querySelector('#appVersion');
if (versionLabel) versionLabel.textContent = new URLSearchParams(location.search).get('version') || 'Preview';
