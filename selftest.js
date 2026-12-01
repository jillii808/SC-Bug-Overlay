const path = require('path'), os = require('os'), fs = require('fs');
const { Recorder, run } = require('./recorder');
(async () => {
  const dir = path.join(os.tmpdir(), 'scbug-selftest-ring');
  const out = path.join(os.tmpdir(), 'scbug-selftest-out');
  fs.rmSync(out, { recursive: true, force: true });
  const rec = new Recorder(dir);
  rec.onState = (s, d) => console.log('state:', s, d);
  await rec.start(null);
  await new Promise((r) => setTimeout(r, 16000));
  const t0 = Date.now();
  const snap = rec.snapshot(out);
  console.log('snapshot copied segments:', snap.count);
  const res = await snap.done;
  console.log('clip result:', res, `(built in ${Date.now() - t0} ms)`);
  if (res.ok) {
    const info = await run(['-i', path.join(out, 'clip.mp4')]);
    console.log('probe:', (info.err.match(/Duration: [\d:.]+/) || [''])[0], (info.err.match(/Video: [^\n]+/) || [''])[0].slice(0, 90));
  }
  rec.destroy();
  setTimeout(() => { fs.rmSync(out, { recursive: true, force: true }); console.log('cleaned up'); process.exit(0); }, 2500);
})();
