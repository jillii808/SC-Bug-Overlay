// Rolling screen buffer: ffmpeg writes the screen into a ring of 5-second segments (about 75 seconds).
// When a bug is reported, the newest segments are copied out and joined into one clip, so the clip
// covers the minute BEFORE the click. The ring only ever lives in a temp folder and is deleted on exit.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

let ffmpegPath = require('ffmpeg-static');
if (ffmpegPath) ffmpegPath = ffmpegPath.replace('app.asar', 'app.asar.unpacked');

const SEG_SECONDS = 5;
const RING = 15;      // segment files kept in the ring
const CLIP_SEGS = 13; // 12 finished segments (60 s) plus the one still being written

const run = (args) => new Promise((resolve) => {
  const p = spawn(ffmpegPath, ['-hide_banner', ...args], { windowsHide: true });
  let err = '';
  p.stderr.on('data', (d) => { err += d; });
  p.on('close', (code) => resolve({ code, err }));
  p.on('error', (e) => resolve({ code: -1, err: String(e) }));
});

class Recorder {
  constructor(dir) {
    this.dir = dir;
    this.proc = null;
    this.rect = null;
    this.state = 'stopped'; // recording | stopped | error
    this.detail = '';
    this.encoder = null;
    this.stopping = false;
    this.restarts = 0;
    this.onState = () => {};
  }

  setState(state, detail = '') { this.state = state; this.detail = detail; this.onState(state, detail); }

  async pickEncoder() {
    if (this.encoder) return this.encoder;
    const r = await run(['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=320x240:d=0.3', '-c:v', 'h264_nvenc', '-f', 'null', '-']);
    this.encoder = r.code === 0 ? 'nvenc' : 'x264';
    return this.encoder;
  }

  clearRing() {
    try { fs.mkdirSync(this.dir, { recursive: true }); } catch {}
    for (const f of fs.readdirSync(this.dir)) if (/^seg\d+\.ts$/.test(f)) { try { fs.unlinkSync(path.join(this.dir, f)); } catch {} }
  }

  // rect: physical-pixel {x, y, w, h} of the display to record, or null for the whole desktop
  async start(rect) {
    this.stop();
    this.rect = rect;
    this.stopping = false;
    this.clearRing();
    const enc = await this.pickEncoder();
    const encArgs = enc === 'nvenc'
      ? ['-c:v', 'h264_nvenc', '-preset', 'p1', '-tune', 'll', '-rc', 'vbr', '-cq', '30', '-b:v', '2M', '-maxrate', '2.5M', '-bufsize', '5M']
      : ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '30', '-maxrate', '2.5M', '-bufsize', '5M', '-sc_threshold', '0'];
    const grab = ['-f', 'gdigrab', '-framerate', '24', '-draw_mouse', '1'];
    if (rect) grab.push('-offset_x', String(rect.x), '-offset_y', String(rect.y), '-video_size', `${rect.w}x${rect.h}`);
    const args = ['-hide_banner', '-loglevel', 'error', ...grab, '-i', 'desktop',
      '-vf', 'scale=1280:-2:flags=fast_bilinear', ...encArgs, '-pix_fmt', 'yuv420p', '-g', '24', '-keyint_min', '24',
      '-f', 'segment', '-segment_time', String(SEG_SECONDS), '-segment_wrap', String(RING),
      '-segment_format', 'mpegts', '-reset_timestamps', '1', path.join(this.dir, 'seg%02d.ts')];
    const p = spawn(ffmpegPath, args, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
    this.proc = p;
    let err = '';
    p.stderr.on('data', (d) => { err = (err + d).slice(-600); });
    p.on('error', (e) => this.setState('error', String(e)));
    p.on('close', (code) => {
      if (this.proc !== p) return;
      this.proc = null;
      if (this.stopping) return this.setState('stopped');
      if (this.restarts < 3) { this.restarts++; setTimeout(() => this.start(this.rect), 3000); }
      this.setState('error', err.trim().split('\n').pop() || `ffmpeg exited (${code})`);
    });
    this.setState('recording', enc === 'nvenc' ? 'GPU encoder' : 'CPU encoder');
    setTimeout(() => { if (this.proc === p) this.restarts = 0; }, 20000);
  }

  stop() {
    this.stopping = true;
    const p = this.proc;
    if (p) {
      this.proc = null;
      try { p.stdin.write('q'); } catch {}
      setTimeout(() => { try { p.kill(); } catch {} }, 1500);
    }
    if (this.state === 'recording') this.setState('stopped');
  }

  // Copies the newest segments into destDir and joins them into destDir/clip.mp4.
  // Returns { count, done: Promise<{ok, bytes, error}> } immediately so the UI never waits on the join.
  snapshot(destDir) {
    fs.mkdirSync(destDir, { recursive: true });
    const segs = fs.readdirSync(this.dir).filter((f) => /^seg\d+\.ts$/.test(f))
      .map((f) => ({ f, t: fs.statSync(path.join(this.dir, f)).mtimeMs }))
      .sort((a, b) => a.t - b.t).slice(-CLIP_SEGS);
    const copied = [];
    segs.forEach((s, i) => {
      const dst = path.join(destDir, `part${String(i).padStart(2, '0')}.ts`);
      try { fs.copyFileSync(path.join(this.dir, s.f), dst); copied.push(dst); } catch {}
    });
    if (!copied.length) return { count: 0, done: Promise.resolve({ ok: false, error: 'Nothing recorded yet' }) };
    const list = path.join(destDir, 'list.txt');
    fs.writeFileSync(list, copied.map((p) => `file '${p.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'));
    const out = path.join(destDir, 'clip.mp4');
    const done = run(['-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', out]).then((r) => {
      copied.forEach((p) => { try { fs.unlinkSync(p); } catch {} });
      try { fs.unlinkSync(list); } catch {}
      if (r.code === 0 && fs.existsSync(out)) return { ok: true, bytes: fs.statSync(out).size };
      return { ok: false, error: r.err.trim().split('\n').pop() || 'Could not build the clip' };
    });
    return { count: copied.length, done };
  }

  destroy() {
    this.stop();
    setTimeout(() => { try { fs.rmSync(this.dir, { recursive: true, force: true }); } catch {} }, 1800);
  }
}

module.exports = { Recorder, ffmpegPath, run };
