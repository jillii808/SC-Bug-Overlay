// Hands the latest saved report to the browser extension.
// Listens on 127.0.0.1 only (this computer), serves only the most recent report, and refuses requests that
// come from web pages: a request with an http(s) Origin, or one whose Host isn't 127.0.0.1/localhost, gets a 403.
// No CORS headers are sent, so a website could not read the answer anyway.
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 47213;
let latest = null; // { report, folder }
let server = null;

const MIME = { '.png': 'image/png', '.mp4': 'video/mp4', '.txt': 'text/plain', '.json': 'application/json' };

function setLatest(report, folder) { latest = { report, folder }; }
function updateIfCurrent(report, folder) { if (latest && latest.report.id === report.id) latest = { report, folder }; }

function allowed(req) {
  const host = req.headers.host || '';
  if (!new RegExp(`^(127\\.0\\.0\\.1|localhost):${PORT}$`).test(host)) return false; // blocks DNS-rebinding
  const origin = req.headers.origin;
  return !origin || /^(chrome|edge|moz)-extension:\/\//.test(origin); // pages send an https:// Origin
}

function start() {
  if (server) return;
  server = http.createServer((req, res) => {
    const deny = (code, msg) => { res.writeHead(code, { 'Content-Type': 'text/plain' }); res.end(msg); };
    if (req.method !== 'GET' || !allowed(req)) return deny(403, 'forbidden');
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
    if (url.pathname === '/latest') {
      if (!latest) return deny(404, 'no report yet');
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify(latest.report));
    }
    if (url.pathname === '/file') {
      const name = path.basename(url.searchParams.get('name') || '');
      if (!latest || !latest.report.files.includes(name)) return deny(404, 'no such file');
      const file = path.join(latest.folder, name);
      if (!fs.existsSync(file)) return deny(404, 'missing');
      res.writeHead(200, { 'Content-Type': MIME[path.extname(name)] || 'application/octet-stream', 'Content-Length': fs.statSync(file).size, 'Cache-Control': 'no-store' });
      return fs.createReadStream(file).pipe(res);
    }
    deny(404, 'not found');
  });
  server.on('error', (e) => console.warn('extension hand-off unavailable:', e.message));
  server.listen(PORT, '127.0.0.1');
}

function stop() { if (server) { server.close(); server = null; } }

module.exports = { start, stop, setLatest, updateIfCurrent, PORT };
