import test from 'node:test';
import assert from 'node:assert/strict';
import { createRelay } from '../relay/server.js';

test('LAN relay allows only configured client addresses before authentication', async () => {
  const token = 'test-token';
  const relay = createRelay({ apiToken: token, allowedClients: ['192.168.0.2'], log: () => {} });
  await new Promise(resolve => relay.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${relay.address().port}`;
  try {
    assert.equal((await fetch(`${base}/debug/status`, { headers: { Authorization: `Bearer ${token}` } })).status, 403);
    relay.closeAllConnections();
  } finally { await new Promise(resolve => relay.close(resolve)); }

  const allowed = createRelay({ apiToken: token, allowedClients: ['127.0.0.1'], log: () => {} });
  await new Promise(resolve => allowed.listen(0, '127.0.0.1', resolve));
  try {
    const url = `http://127.0.0.1:${allowed.address().port}/debug/status`;
    assert.equal((await fetch(url)).status, 401);
    assert.equal((await fetch(url, { headers: { Authorization: `Bearer ${token}` } })).status, 200);
    allowed.closeAllConnections();
  } finally { await new Promise(resolve => allowed.close(resolve)); }
});
