const { app, BrowserWindow, Menu, globalShortcut, ipcMain, screen, desktopCapturer, shell, clipboard, dialog, Tray } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const { Recorder } = require('./recorder');
const bridge = require('./bridge');
const incidents = require('./incidents');
const { parseGameServer, serverSummary } = require('./game-server');

const ISSUE_URL = 'https://issue-council.robertsspaceindustries.com/projects/STAR-CITIZEN';        // browse and search
const CREATE_URL = 'https://issue-council.robertsspaceindustries.com/projects/STAR-CITIZEN/issues/create'; // new report
const COLLAPSED = { w: 56, h: 56 };
const EXPANDED = { w: 360, h: 600 };
const TEST = process.env.BUGTEST === '1'; // tests: never open the browser or Explorer

// Keep existing settings when moving from the development app to the installer.
app.setPath('userData', path.join(app.getPath('appData'), 'sc-bug-overlay'));
if (false) { // Disabled single instance lock
  app.whenReady().then(async () => {
    await dialog.showMessageBox({type:'info', title:'SC Bug Overlay is already running',
      message:'Another copy of SC Bug Overlay is already open.',
      detail:`You launched version ${app.getVersion()}. If you just updated, quit the existing overlay using its menu, then launch SC Bug Overlay from the Start menu. Your saved reports are kept.`});
    app.quit();
  });
} else {


let tray;
let win, recorder, pending = null, expanded = false;
let collapsedPos = null;
const userFile = (n) => path.join(app.getPath('userData'), n);
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJson = (f, v) => { try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); } catch {} };
const settings = { displayId: null, recording: true, hotkey: 'F6', ...readJson(userFile('settings.json'), {}) };
const saveSettings = () => writeJson(userFile('settings.json'), settings);
const reportsRoot = () => TEST ? path.join(os.tmpdir(), 'scbug-test-reports') : path.join(app.getPath('documents'), 'SC Bug Reports');
function reportRoots() {
  return [...new Set([reportsRoot(), ...(settings.reportFolders || []), pending?.reportFolder].filter(Boolean))];
}
function rootForIssue(id) {
  const root = reportRoots().find(dir => fs.existsSync(path.join(incidents.issueDir(dir,id),'issue.json')));
  if (!root) throw new Error('The issue folder is unavailable. Check the drive or choose the folder again.');
  return root;
}
function folderFor(id) {
  return id ? incidents.issueDir(rootForIssue(id), id) : pending?.reportFolder || reportsRoot();
}
async function chooseReportFolder(id) {
  const capture = pending;
  if (!capture) throw new Error('Open a capture first.');
  const result = await dialog.showOpenDialog(win, {title:'Choose a save location or an existing issue folder', defaultPath:folderFor(id), properties:['openDirectory','createDirectory']});
  if (result.canceled || pending !== capture) return null;
  const selected = result.filePaths[0];
  let root = selected, issueId = '';
  if (fs.existsSync(path.join(selected,'issue.json'))) {
    const candidate = path.basename(selected);
    root = path.dirname(path.dirname(selected));
    if (path.relative(incidents.issueDir(root,candidate),selected) || readJson(path.join(selected,'issue.json'),{})?.id !== candidate)
      throw new Error('Choose a report library or a valid issue folder.');
    issueId = candidate;
  }
  const issues = incidents.listIssues(root);
  capture.reportFolder = root;
  return {folder: selected, issueId, issues};
}

const send = (ch, ...a) => { if (win && !win.isDestroyed()) win.webContents.send(ch, ...a); };
const clampToScreen = (x, y, w, h) => {
  const a = screen.getDisplayNearestPoint({ x, y }).workArea;
  return { x: Math.min(Math.max(x, a.x), a.x + a.width - w), y: Math.min(Math.max(y, a.y), a.y + a.height - h) };
};

// The display being recorded and screenshotted (defaults to the one the overlay sits on).
function targetDisplay() {
  const all = screen.getAllDisplays();
  return all.find((d) => d.id === settings.displayId) || (win ? screen.getDisplayMatching(win.getBounds()) : screen.getPrimaryDisplay());
}
function physicalRect(d) {
  const r = screen.dipToScreenRect(null, d.bounds);
  return { x: r.x, y: r.y, w: r.width, h: r.height };
}
function startRecording() {
  if (!settings.recording) return recorder.stop();
  recorder.start(physicalRect(targetDisplay()));
}

// ---- Game build: read from the game's own install manifest (build_manifest.id), once per capture ----
// Build detection uses the manifest; a separate Game.log snapshot is saved with the capture.
const GAME_ROOT = 'C:/Program Files/Roberts Space Industries/StarCitizen';
function gameChannels() {
  const root = settings.gameDir || GAME_ROOT;
  const has = (d) => { try { return fs.existsSync(path.join(d, 'build_manifest.id')); } catch { return false; } };
  if (!fs.existsSync(root)) return [];
  if (has(root)) return [{ name: path.basename(root), dir: root }];
  return fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory() && has(path.join(root, e.name)))
    .map((e) => ({ name: e.name, dir: path.join(root, e.name) }));
}
function readBuild() {
  try {
    const chans = gameChannels();
    if (!chans.length) return null;
    // The channel that was played most recently is the one with the newest Game.log (timestamp only).
    const mtime = (c) => { try { return fs.statSync(path.join(c.dir, 'Game.log')).mtimeMs; } catch { return 0; } };
    const c = chans.sort((a, b) => mtime(b) - mtime(a))[0];
    const d = JSON.parse(fs.readFileSync(path.join(c.dir, 'build_manifest.id'), 'utf8')).Data || {};
    const ver = String(d.Branch || '').replace(/^sc-alpha-/, '');
    const cl = d.RequestedP4ChangeNum || '';
    if (!ver && !d.Version) return null;
    return {
      text: `Alpha ${ver} ${c.name.toUpperCase()}${cl ? '.' + cl : ''}`.replace(/\s+/g, ' ').trim(),
      detail: `branch ${d.Branch || '?'}, version ${d.Version || '?'}, changelist ${cl || '?'}, ${d.Tag || ''} ${d.Config || ''}, built ${d.BuildDateStamp || '?'}`.replace(/\s+/g, ' '),
      channel: c.name,
      dir: c.dir,
    };
  } catch (e) { console.warn('build info unavailable:', e.message); return null; }
}

// Snapshot the log from the same channel as the detected build. A missing or
// locked log must not prevent screenshots/video or the report from being saved.
async function captureGameLog(build, dir, capturedAt) {
  if (!build?.dir) return { saved: false, error: 'Game installation could not be detected' };
  try {
    await fs.promises.mkdir(dir, { recursive: true });
    await fs.promises.copyFile(path.join(build.dir, 'Game.log'), path.join(dir, 'Game.log'));
    let server = null;
    try { server = parseGameServer(await fs.promises.readFile(path.join(dir, 'Game.log'), 'utf8'), capturedAt); }
    catch (e) { console.warn('Server metadata unavailable:', e.message); }
    return { saved: true, server };
  } catch (e) {
    console.warn('Game.log snapshot unavailable:', e.code || e.message);
    return { saved: false, error: e.code || e.message };
  }
}

// ---- Capture: screenshot now + the minute of video before this moment ----
async function startCapture(opts = {}) {
  if (expanded || pending) return;
  const d = targetDisplay();
  const id = Date.now().toString(36);
  const dir = path.join(os.tmpdir(), 'scbug-pending-' + id);
  const clip = settings.recording && recorder.state === 'recording' ? recorder.snapshot(dir) : { count: 0, done: Promise.resolve({ ok: false, error: 'Recording was off, so there is no clip' }) };
  win.hide(); // keep the overlay out of the screenshot
  await new Promise((r) => setTimeout(r, 140));
  let shot = null;
  try {
    const size = { width: Math.round(d.size.width * d.scaleFactor), height: Math.round(d.size.height * d.scaleFactor) };
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
    const src = sources.find((s) => String(s.display_id) === String(d.id)) || sources[0];
    if (src) { fs.mkdirSync(dir, { recursive: true }); shot = src.thumbnail; fs.writeFileSync(path.join(dir, 'screenshot.png'), shot.toPNG()); }
  } catch (e) { console.warn('screenshot failed', e.message); }
  const build = readBuild();
  const capturedAt = new Date().toISOString();
  const gameLog = await captureGameLog(build, dir, capturedAt);
  pending = { dir, clip, shot: !!shot, build, gameLog, capturedAt };
  const state = { appVersion: app.getVersion(), build, thumb: shot ? shot.resize({ width: 320 }).toDataURL() : null, shot: !!shot, clipCount: clip.count };
  clip.done.then((r) => send('clip-status', r));
  if (opts.quick) { // one-key mode: save clip + screenshot right away, no form
    win.showInactive();
    const res = await saveReport({ title: `Quick capture ${stamp()}`, description: 'Quick capture (no description).', build: build ? build.text : '', dxdiag: true, quick: true });
    send('quick-done', res);
    return res;
  }
  expand();
  send('captured', state);
}
async function quickSave() {
  if (expanded || pending) return;
  const b = win.getBounds();
  collapsedPos = { x: b.x, y: b.y }; // so collapse() leaves the button where it is
  return startCapture({ quick: true });
}
function expand() {
  expanded = true;
  const b = win.getBounds();
  collapsedPos = { x: b.x, y: b.y };
  const p = clampToScreen(b.x, b.y, EXPANDED.w, EXPANDED.h);
  win.setBounds({ x: p.x, y: p.y, width: EXPANDED.w, height: EXPANDED.h });
  win.show(); win.focus();
}
function collapse() {
  expanded = false;
  if (pending) { try { fs.rmSync(pending.dir, { recursive: true, force: true }); } catch {} pending = null; }
  const p = collapsedPos || { x: 20, y: 200 };
  win.setBounds({ x: p.x, y: p.y, width: COLLAPSED.w, height: COLLAPSED.h });
  send('collapsed');
}

const slug = (s) => (s || 'bug').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'bug';
const stamp = () => { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`; };

function reportText(f, files) {
  return [
    `TITLE: ${f.title}`, '',
    `CATEGORY / AREA: ${f.category || ''}`,
    'PLATFORM: PC',
    serverSummary(pending?.gameLog?.server),
    `Location / context: ${f.context || 'Not recorded'}`,
    `GAME BUILD VERSION: ${f.build || ''}`,
    ...(pending && pending.build && f.build === pending.build.text ? [`BUILD DETAILS: ${pending.build.detail}`] : []), '',
    'WHAT HAPPENED (actual result):', f.description || '', '',
    'STEPS TO REPRODUCE:', f.steps || '', '',
    `EXPECTED RESULT: ${f.expected || ''}`,
    `WORKAROUND: ${f.workaround || ''}`,
    `FREQUENCY (1-5): ${f.frequency || ''}`, '',
    'EVIDENCE TO ATTACH:', ...files.map((x) => `  - ${x}`),
  ].join('\n');
}

// dxdiag takes a while to write its file. Once the size stops changing, add it to the shared report.
function watchDxdiag(folder, report) {
  const file = path.join(folder, 'dxdiag.txt');
  const jsonFile = path.join(folder, 'report.json');
  let last = -1, tries = 0;
  const finish = (ok) => {
    if (ok) report.files = [...report.files, 'dxdiag.txt'];
    report.dxdiagPending = false; report.rev += 1;
    try { fs.writeFileSync(jsonFile, JSON.stringify(report, null, 2)); } catch {}
    bridge.updateIfCurrent(report, folder);
  };
  const timer = setInterval(() => {
    tries++;
    let size = -1;
    try { size = fs.statSync(file).size; } catch {}
    if (size > 0 && size === last) { clearInterval(timer); return finish(true); }
    if (tries > 60) { clearInterval(timer); return finish(false); } // give up after about two minutes
    last = size;
  }, 2000);
}

async function saveReport(f) {
  if (!pending) return { ok: false, error: 'Nothing captured' };
  if (!String(f.title || '').trim()) throw new Error('Add an issue title.');
  const root = f.issueId ? rootForIssue(f.issueId) : folderFor('');
  const saved = incidents.createIncident(root, f);
  if (root !== reportsRoot() && !(settings.reportFolders || []).includes(root)) {
    settings.reportFolders = [...(settings.reportFolders || []), root];
    saveSettings();
  }
  const folder = saved.folder;
  const clipRes = await pending.clip.done;
  const files = [];
  const mv = (name) => { const s = path.join(pending.dir, name); if (fs.existsSync(s)) { fs.copyFileSync(s, path.join(folder, name)); files.push(name); } };
  mv('screenshot.png');
  if (clipRes.ok) mv('clip.mp4');
  mv('Game.log'); // local report artifact; intentionally excluded from upload files below
  { // Always save system specs for the Issue Council; takes a few seconds and finishes in the background
    spawn('dxdiag', ['/t', path.join(folder, 'dxdiag.txt')], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    files.push('dxdiag.txt (finishes in about 30 seconds)');
  }
  const attach = files.filter((n) => /\.(png|mp4)$/.test(n)); // what the extension should upload
  const report = {
    version: 1, id: path.basename(folder), createdAt: new Date().toISOString(),
    capturedAt: pending.capturedAt, issueId: saved.issueId, context: f.context || '',
    title: f.title, description: f.description, category: f.category || '', platform: 'PC',
    build: f.build || '', buildDetails: pending.build && f.build === pending.build.text ? pending.build.detail : '',
    steps: f.steps || '', expected: f.expected || '', workaround: f.workaround || '', frequency: f.frequency || '',
    files: attach, rev: 1, dxdiagPending: true,
    gameLog: files.includes('Game.log') ? 'Game.log' : null,
    gameLogError: pending.gameLog?.error || '',
    server: pending.gameLog?.server || null,
    localOnly: true,
  };
  fs.writeFileSync(path.join(folder, 'report.json'), JSON.stringify(report, null, 2));
  // Documenting an incident does not activate browser filling or upload anything.
  watchDxdiag(folder, report);
  const text = reportText(f, files);
  fs.writeFileSync(path.join(folder, 'report.txt'), text);
  collapse();
  if (f.destination === 'council') {
    try {
      // The direct reporting path prepares this incident without a library detour.
      await prepareEvidence({issueId:saved.issueId,incidentIds:[saved.incidentId]});
      if (!TEST) await openPreparedCouncil();
    } catch (error) {
      // Saving already succeeded. Do not encourage another save and duplicate it.
      if (!TEST) {
        await dialog.showMessageBox({type:'warning',title:'Incident saved',message:'Your incident was saved, but Issue Council could not be opened with its evidence.',detail:error.message + '\nOpen the incident library to try preparing it again.'});
        showLibrary(saved.issueId);
      }
    }
  }
  return { ok: true, folder, issueId:saved.issueId, clip: clipRes.ok ? `${(clipRes.bytes / 1048576).toFixed(1)} MB` : clipRes.error };
}

function showLibrary(issueId = '') {
  if (pending) return;
  expand(); send('library', {issueId});
}
let prepared = null;
async function openPreparedCouncil() {
  await shell.openExternal(prepared.issue.url || CREATE_URL);
  // The browser owns this step. Keep the always-on-top reporter out of its way.
  // Collapse also lets the capture hotkey open a fresh incident while hidden.
  collapse();
  win.hide();
}
async function prepareEvidence(request) {
  const root = rootForIssue(request.issueId);
  if(request.url !== undefined) incidents.setIssueUrl(root,request.issueId,request.url.trim());
  prepared = await incidents.prepare(root,request.issueId,request.incidentIds,{
    compressImage: async (file,max) => {
      let image=require('electron').nativeImage.createFromPath(file);
      if(image.isEmpty()) return null;
      if(image.getSize().width>2560) image=image.resize({width:2560});
      for(const quality of [90,75,60]) { const buffer=image.toJPEG(quality);if(buffer.length<=max)return buffer; }
      return null;
    },
  });
  bridge.setLatest(prepared.report,prepared.folder);
  return {ok:true,folder:prepared.folder,files:prepared.files,notes:prepared.notes,bytes:prepared.bytes,issueUrl:prepared.issue.url};
}

function contextMenu() {
  const displays = screen.getAllDisplays();
  const cur = targetDisplay().id;
  return Menu.buildFromTemplate([
    { label: `Quick save: last minute + screenshot (Shift+${settings.hotkey})`, click: () => quickSave() },
    { type: 'separator' },
    { label: 'Incident library / Prepare evidence…', click: () => showLibrary() },
    { label: recorder.state === 'recording' ? 'Pause recording' : 'Resume recording', click: () => { settings.recording = recorder.state !== 'recording'; saveSettings(); startRecording(); } },
    { label: 'Record display', submenu: displays.map((d, i) => ({ label: `Display ${i + 1} (${d.size.width}×${d.size.height})${d.id === screen.getPrimaryDisplay().id ? ' — primary' : ''}`, type: 'radio', checked: d.id === cur, click: () => { settings.displayId = d.id; saveSettings(); startRecording(); } })) },
    { type: 'separator' },
    { label: 'Set game folder…', click: async () => { const r = await dialog.showOpenDialog({ title: 'Choose the StarCitizen folder', properties: ['openDirectory'] }); if (!r.canceled && r.filePaths[0]) { settings.gameDir = r.filePaths[0]; saveSettings(); } } },
    { label: 'Open reports folder', click: () => { fs.mkdirSync(reportsRoot(), { recursive: true }); shell.openPath(reportsRoot()); } },
    { label: 'Open Issue Council', click: () => shell.openExternal(ISSUE_URL) },
    { label: 'Quick start / Help', click: () => shell.openPath(path.join(app.isPackaged ? process.resourcesPath : __dirname, 'QUICK-START.txt')) },
    { label: 'Optional browser extension folder', click: () => shell.openPath(app.isPackaged ? path.join(process.resourcesPath, 'extension') : path.join(__dirname, 'extension')) },
    { type: 'separator' },
    { label: `SC Bug Overlay ${app.getVersion()}`, enabled: false },
    { label: 'Quit', click: () => app.quit() },
  ]);
}

app.whenReady().then(async () => {
  app.setAppUserModelId('community.scbugoverlay.desktop');
  if (app.isPackaged && !settings.welcomed && !TEST) {
    const choice = await dialog.showMessageBox({type:'info', title:'Welcome to SC Bug Overlay', message:'Capture the minute before a bug happens.', detail:'While running, this app can keep a rolling screen recording of your selected display (no audio). Saved incidents stay in your report folder. Nothing is submitted automatically.\n\nF6: capture. Shift+F6: quick save. Right-click the floating button or tray icon to pause, choose a display, or Quit.', buttons:['Enable recording', 'Start with recording paused'], defaultId:1, cancelId:1});
    settings.recording = choice.response === 0; settings.welcomed = true; saveSettings();
  }
  const saved = readJson(userFile('position.json'), null);
  const start = saved || { x: 12, y: Math.round(screen.getPrimaryDisplay().workArea.height * 0.7) };
  win = new BrowserWindow({
    width: COLLAPSED.w, height: COLLAPSED.h, x: start.x, y: start.y,
    transparent: true, frame: false, resizable: true, hasShadow: false, minWidth: 320, minHeight: 450, skipTaskbar: true, alwaysOnTop: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.loadFile(path.join(__dirname, 'index.html'), {query:{version:app.getVersion()}});
  tray = new Tray(path.join(__dirname, 'build', 'icon.ico'));
  tray.setToolTip(`SC Bug Overlay ${app.getVersion()} — right-click for Quit`);
  tray.on('right-click', () => tray.popUpContextMenu(contextMenu()));
  tray.on('click', () => { if (win) win.showInactive(); });

  bridge.start();
  recorder = new Recorder(path.join(os.tmpdir(), 'scbug-ring'));
  recorder.onState = (s, d) => send('rec-state', { state: s, detail: d, recording: settings.recording });
  win.webContents.on('did-finish-load', () => { startRecording(); send('rec-state', { state: recorder.state, detail: recorder.detail, recording: settings.recording }); });

  globalShortcut.register(settings.hotkey, () => startCapture());
  globalShortcut.register('Shift+' + settings.hotkey, () => quickSave());

  ipcMain.handle('capture', () => startCapture());
  ipcMain.handle('save-report', (_e, f) => saveReport(f).catch((e) => ({ ok: false, error: e.message })));
  ipcMain.handle('list-issues', () => reportRoots().flatMap(root => {
    try { return incidents.listIssues(root); } catch { return []; }
  }).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)));
  ipcMain.handle('list-incidents', (_e,id) => incidents.listIncidents(rootForIssue(id),id));
  ipcMain.handle('report-folder', (_e,id) => folderFor(id));
  ipcMain.handle('choose-report-folder', (_e,id) => chooseReportFolder(id));
  ipcMain.handle('open-report-folder', async (_e,id) => {
    const dir = folderFor(id);
    if (dir === reportsRoot()) fs.mkdirSync(dir,{recursive:true});
    const error = await shell.openPath(dir);
    if (error) throw new Error(error);
  });
  ipcMain.handle('prepare-evidence', (_e,request) => prepareEvidence(request).catch(e=>({ok:false,error:e.message})));
  ipcMain.handle('open-prepared', async (_e,where) => {
    if(!prepared) return {ok:false,error:'Prepare evidence first.'};
    if(where==='folder') await shell.openPath(prepared.folder);
    else if(where==='council') await openPreparedCouncil();
    return {ok:true};
  });
  ipcMain.on('collapse', collapse);
  ipcMain.on('discard', () => { if (pending) { win.webContents.send('confirm-discard'); } else { collapse(); } });
  ipcMain.on('menu', () => contextMenu().popup({ window: win }));
  ipcMain.handle('get-pos', () => win.getPosition());
  ipcMain.on('move-to', (_e, x, y) => { if (!expanded) win.setPosition(Math.round(x), Math.round(y)); });
  ipcMain.on('moved', () => { if (!expanded) { const [x, y] = win.getPosition(); writeJson(userFile('position.json'), { x, y }); } });
  ipcMain.handle('hotkey', () => settings.hotkey);

  if (process.env.BUGTEST_AUTO === '1') { // automated check: capture after the buffer has filled, save, report, quit
    setTimeout(async () => {
      const quick = process.env.BUGTEST_QUICK === '1';
      if (!quick) await startCapture();
      const r = quick ? await quickSave() : await saveReport({ title: 'Self test report', description: 'Automated test, not a real bug.', category: 'Test', build: '0', steps: '', expected: '', workaround: '', frequency: '1', dxdiag: process.env.BUGTEST_DX === '1' });
      const files = fs.existsSync(r.folder || '') ? fs.readdirSync(r.folder).map((n) => `${n} (${fs.statSync(path.join(r.folder, n)).size} bytes)`) : [];
      let dxResult = null;
      if (process.env.BUGTEST_DX === '1') { // wait for the real dxdiag file to appear in the shared report
        for (let i = 0; i < 50 && !dxResult; i++) {
          await new Promise((r) => setTimeout(r, 2000));
          const rep = await new Promise((resolve) => require('http').get({ host: '127.0.0.1', port: 47213, path: '/latest', headers: { Host: '127.0.0.1:47213' } }, (res) => { let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => resolve(JSON.parse(d))); }).on('error', () => resolve(null)));
          if (rep && rep.rev >= 2) dxResult = { rev: rep.rev, files: rep.files, pending: rep.dxdiagPending, dxdiagBytes: fs.existsSync(path.join(r.folder, 'dxdiag.txt')) ? fs.statSync(path.join(r.folder, 'dxdiag.txt')).size : 0 };
        }
      }
      const get = (p, headers = {}, host = '127.0.0.1:47213') => new Promise((resolve) => {
        require('http').get({ host: '127.0.0.1', port: 47213, path: p, headers: { Host: host, ...headers } }, (res) => {
          let n = 0; res.on('data', (d) => { n += d.length; }); res.on('end', () => resolve(`${res.statusCode}${n ? ' ' + n + 'b' : ''}`));
        }).on('error', (e) => resolve('err ' + e.code));
      });
      const bridgeTest = {
        latest_noOrigin: await get('/latest'),
        latest_extensionOrigin: await get('/latest', { Origin: 'chrome-extension://abcdef' }),
        latest_webOrigin: await get('/latest', { Origin: 'https://evil.example' }),
        latest_badHost: await get('/latest', {}, 'evil.example:47213'),
        file_png: await get('/file?name=screenshot.png', { Origin: 'chrome-extension://abcdef' }),
        file_traversal: await get('/file?name=..%5C..%5Cwindows%5Cwin.ini', { Origin: 'chrome-extension://abcdef' }),
        file_notListed: await get('/file?name=report.txt', { Origin: 'chrome-extension://abcdef' }),
      };
      console.log('AUTOTEST', JSON.stringify({ dxResult, bridgeTest, build: readBuild(), ok: r.ok, error: r.error, clip: r.clip, files, clipboardHasTitle: String(await clipboard.readText()).includes('Self test report') }));
      setTimeout(() => app.quit(), 500);
    }, 22000);
  }
  ipcMain.on('open-issue-council', () => shell.openExternal(ISSUE_URL));
});

app.on('second-instance', () => { if (win) win.show(); });
app.on('will-quit', () => { bridge.stop(); globalShortcut.unregisterAll(); if (recorder) recorder.destroy(); });
app.on('window-all-closed', () => app.quit());

} // Primary instance only.
