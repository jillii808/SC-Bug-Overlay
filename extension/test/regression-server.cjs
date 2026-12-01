const http = require('http'), fs = require('fs'), path = require('path');
const root = path.resolve(__dirname,'..');
const bootstrap = `<script>
window.__SCBUG_TEST=true;
localStorage.setItem('scbug-auto','1');localStorage.setItem('scbug-next','1');
window.chrome={runtime:{sendMessage(m,cb){if(cb)cb(m.type==='latest'?{ok:true,report:{id:'test',rev:1,title:'Elevator test',description:'Elevator stuck',steps:'Call elevator',expected:'Doors open',workaround:'Retry',build:'Alpha 4.10.2 LIVE.12913470',category:'Gameplay',frequency:'5',files:[]}}:{ok:false});},onMessage:{addListener(){}}}};
</script><script src='/content.js'></script><script>
setTimeout(async()=>{
 const s=window.__scbug; s.st.files=[new File(['x'],'shot.png',{type:'image/png'}),new File(['x'],'clip.mp4',{type:'video/mp4'}),new File(['x'],'dxdiag.txt',{type:'text/plain'})];s.st.filesLoaded=true;
 await s.run();
 const q=id=>document.getElementById(id), name=location.pathname, checks=[];
 const check=(label,ok)=>checks.push({label,ok:!!ok});
 if(name.includes('category.html')) {check('category inferred',log[0]==='Transport');check('correct next',log.includes('CATEGORY NEXT')&&!log.includes('WRONG NEXT'));}
 if(name.includes('version')) {check('environment before build',log[0]==='env LIVE 4.10.2');check('exact changelist',log[1]==='ver 4.10.2-live.12913470 (Current version)');check('version advances',log.includes('MINE clicked'));}
 if(name.includes('wizard')) {check('category',log.includes('category=Gameplay'));check('next',log.includes('NEXT clicked'));check('steps',q('s').value==='Call elevator');check('no dangerous clicks',!log.some(x=>/CREATE|CANCEL|SIGNIN/.test(x)));}
 if(name.includes('device.html')) {check('specs only',q('specs').files[0]?.name==='dxdiag.txt');check('evidence only',q('evidence').files.length===2);}
 if(name.includes('devicepick')) check('device ambiguity',location.search.includes('two=1')?log.length===0:log.join()==='MINE clicked');
 if(name.includes('duplicates')) check('only settings clicked',log.join()==='settings clicked');
 if(name.includes('shadow')) {const r=document.querySelector('report-form').shadowRoot;check('shadow title',r.querySelector('#t').value==='Elevator test');check('shadow description',r.querySelector('#d').value==='Elevator stuck');}
 if(name.includes('harness')) {check('title',q('t').value===(location.search.includes('v=3')?'My own title':'Elevator test'));check('steps',q('s').value==='Call elevator');check('build',q('b').value==='Alpha 4.10.2 LIVE.12913470');check('unrelated fields',q('siteSearch').value===''&&q('pw').value==='');}
 check('never submitted',!window.submitted);
 const out=document.createElement('pre');out.id='test-result';out.textContent=JSON.stringify({page:location.pathname+location.search,checks,log:window.log},null,2);document.body.append(out);
 parent.postMessage({page:location.pathname+location.search,checks},location.origin);
},10000);
</script>`;
http.createServer((req,res)=>{const u=new URL(req.url,'http://localhost');if(u.pathname==='/'){res.setHeader('Content-Type','text/html');res.end(`<h1>SC Bug Filler regression suite</h1><pre id="results">Running...</pre><script>const results=[];addEventListener('message',e=>{if(e.origin!==location.origin||!Array.isArray(e.data?.checks))return;results.push(e.data);document.getElementById('results').textContent=JSON.stringify(results,null,2)});</script>`+['category.html','version.html','wizard.html','device.html','devicepick.html','devicepick.html?two=1','duplicates.html','shadow.html','harness.html?v=1','harness.html?v=2','harness.html?v=3'].map(f=>`<iframe src="/test/${f}" width="700" height="500"></iframe>`).join(''));return;}const p=path.join(root,u.pathname);if(!p.startsWith(root)||!fs.existsSync(p)){res.writeHead(404);res.end();return;}res.setHeader('Content-Type',p.endsWith('.js')?'text/javascript':'text/html');res.end(fs.readFileSync(p,'utf8')+(p.endsWith('.html')?bootstrap:''));}).listen(47832,'127.0.0.1');



