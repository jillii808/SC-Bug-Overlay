// Fetches the latest report from the SC Bug Overlay running on this computer (127.0.0.1 only).
// The page's own scripts never talk to the overlay; only this background worker does.
const BRIDGE = 'http://127.0.0.1:47213';

function toBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  // Messages between the panel (top page) and the content scripts running in iframes
  const tab = sender.tab && sender.tab.id;
  if (msg.type === 'fill-frames' && tab != null) { chrome.tabs.sendMessage(tab, { type: 'fill' }).catch(() => {}); return false; }
  if (msg.type === 'dump-broadcast' && tab != null) { chrome.tabs.sendMessage(tab, { type: 'dump-request' }).catch(() => {}); return false; }
  if (msg.type === 'dump-reply' && tab != null) {
    if (sender.frameId !== 0) chrome.tabs.sendMessage(tab, { type: 'dump-reply', dump: { ...msg.dump, frameId: sender.frameId } }, { frameId: 0 }).catch(() => {});
    return false;
  }
  (async () => {
    try {
      if (msg.type === 'latest') {
        const r = await fetch(`${BRIDGE}/latest`, { cache: 'no-store' });
        if (!r.ok) return reply({ ok: false, status: r.status });
        return reply({ ok: true, report: await r.json() });
      }
      if (msg.type === 'file') {
        const r = await fetch(`${BRIDGE}/file?name=${encodeURIComponent(msg.name)}`, { cache: 'no-store' });
        if (!r.ok) return reply({ ok: false, status: r.status });
        return reply({ ok: true, base64: toBase64(await r.arrayBuffer()), mime: r.headers.get('Content-Type') || '' });
      }
      reply({ ok: false, status: 400 });
    } catch (e) {
      reply({ ok: false, status: 0, error: String(e) }); // overlay not running
    }
  })();
  return true; // async reply
});
