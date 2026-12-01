// Extract only timestamped shard evidence; never infer a current connection from an old log.
function parseGameServer(text, capturedAt) {
  const cutoff = Date.parse(capturedAt);
  if (!Number.isFinite(cutoff)) return null;
  let server = null;
  for (const line of text.split(/\r?\n/)) {
    const timestamp = line.match(/^<([^>]+)>/)?.[1];
    const time = Date.parse(timestamp);
    if (!Number.isFinite(time) || time > cutoff) continue;
    const join = line.includes('<Join PU>') && line.match(/address\[([^\]]+)\] port\[(\d+)\] shard\[([^\]]+)\]/);
    const update = line.includes('<Update Shard Id>') && line.match(/New Shard Id:\s*([\w-]+)/);
    const shard = join?.[3] || update?.[1];
    if (shard && shard !== 'local_shard') {
      if (join || server?.shardId !== shard || server?.disconnectedAt) {
        server = { shardId: shard, source: 'Game.log', observedAt: timestamp,
          status: 'last-observed', ...(join ? { joinedAt: timestamp, endpoint: `${join[1]}:${join[2]}` } : {}) };
      } else server.observedAt = timestamp;
    }
    if (server?.endpoint && line.includes('<Channel Disconnected>') &&
        line.includes('hostType="Replicant"') && !line.includes('gamerules="SC_Frontend"') &&
        line.match(/remoteAddr=(\S+)/)?.[1] === server.endpoint) {
      server.status = 'disconnected';
      server.disconnectedAt = timestamp;
      server.disconnectReason = line.match(/reason="([^"]*)"/)?.[1] || '';
    }
  }
  return server;
}

function serverSummary(server) {
  if (!server?.shardId) return 'Server / shard: Not found in captured Game.log';
  return [`Server / shard (last observed in Game.log): ${server.shardId}`,
    `Shard observed at: ${server.observedAt}`,
    ...(server.joinedAt ? [`Join recorded at: ${server.joinedAt}`] : []),
    ...(server.disconnectedAt ? [`Disconnected at: ${server.disconnectedAt} (${server.disconnectReason || 'reason not recorded'})`] :
      ['No matching disconnect recorded; connection at capture time is not confirmed.'])].join('\n');
}
module.exports = { parseGameServer, serverSummary };
