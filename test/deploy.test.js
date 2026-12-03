import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { RELAY_ORIGIN } from '../extension/relay-endpoint.js';

test('Chrome permissions and CSP allow the direct LAN relay', async () => {
  const manifest = JSON.parse(await readFile(new URL('../extension/manifest.json', import.meta.url)));
  const endpoint = new URL(RELAY_ORIGIN);
  assert.equal(endpoint.protocol, 'https:');
  assert.ok(manifest.host_permissions.includes(`https://${endpoint.hostname}/*`));
  const directives = manifest.content_security_policy.extension_pages.split(';');
  const allowed = directives.find(directive => directive.trimStart().startsWith('connect-src '));
  assert.ok(allowed?.trim().split(/\s+/).includes(endpoint.origin));
});

test('extension preflight reports manifest and player files before a relay start', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'antigrid-extension-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const manifest = await readFile(new URL('../extension/manifest.json', import.meta.url));
  await writeFile(path.join(root, 'manifest.json'), manifest);
  for (const name of ['background.js', 'content.js', 'rules.json', 'options.html']) {
    await writeFile(path.join(root, name), '');
  }
  await writeFile(path.join(root, 'player.html'), '<script src="vendor-hls.js"></script>');

  const script = fileURLToPath(new URL('../scripts/check-extension.mjs', import.meta.url));
  let child = spawnSync(process.execPath, [script, root], { encoding: 'utf8' });
  assert.ifError(child.error);
  assert.equal(child.status, 1);
  assert.match(child.stderr, /Missing files: guard\.js, vendor-hls\.js/);

  await writeFile(path.join(root, 'guard.js'), '');
  await writeFile(path.join(root, 'vendor-hls.js'), '');
  child = spawnSync(process.execPath, [script, root], { encoding: 'utf8' });
  assert.ifError(child.error);
  assert.equal(child.status, 0, child.stderr);
});

test('the production HTTPS runner rejects invalid control tokens before constructing a relay', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'antigrid-deploy-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const directory of ['deploy', 'relay', '.runtime/tls']) await mkdir(path.join(root, directory), { recursive: true });
  await writeFile(path.join(root, 'package.json'), '{"type":"module"}');
  await writeFile(path.join(root, 'relay/server.js'), 'export function createRelay() { throw new Error("fixture relay construction"); }');
  await writeFile(path.join(root, '.runtime/tls/server.key'), 'fake key fixture');
  await writeFile(path.join(root, '.runtime/tls/server.crt'), 'fake certificate fixture');
  for (const name of ['run-relay-lan-https.mjs']) {
    const script = path.join(root, 'deploy', name);
    await writeFile(script, await readFile(new URL(`../deploy/${name}`, import.meta.url)));
    for (const config of [{}, { apiToken: '' }, { apiToken: '  ' }, { apiToken: 123 }, { apiToken: 'fake-control-test-token' }]) { // antislop: ignore -- Synthetic credentials for offline security tests.
      await writeFile(path.join(root, '.runtime/control.json'), JSON.stringify(config));
      const child = spawnSync(process.execPath, [script], { encoding: 'utf8', timeout: 3000 });
      assert.ifError(child.error);
      assert.equal(child.status, 1);
      if (config.apiToken === 'fake-control-test-token') assert.match(child.stderr, /fixture relay construction/);
      else {
        assert.match(child.stderr, /Invalid relay API token/);
        assert.doesNotMatch(child.stderr, /fixture relay construction/);
      }
    }
  }
});
