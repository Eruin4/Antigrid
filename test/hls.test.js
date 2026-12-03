import test from 'node:test';
import assert from 'node:assert/strict';
import { rewriteManifest } from '../relay/hls.js';

test('HLS variables do not inherit JavaScript object properties', () => {
  for (const name of ['constructor', 'toString', '__proto__']) {
    assert.throws(() => rewriteManifest(`#EXTM3U\nsegment.ts?auth={$${name}}\n`,
      'https://fixture.invalid/master.m3u8', value => value), /Undefined HLS variable/);
    assert.throws(() => rewriteManifest(`#EXTM3U\n#EXT-X-DEFINE:IMPORT="${name}"\n`,
      'https://fixture.invalid/master.m3u8', value => value), /Undefined imported HLS variable/);
  }
});

test('defined variables named like object properties survive child playlist imports', () => {
  for (const name of ['constructor', 'toString', '__proto__']) {
    let inherited;
    rewriteManifest(`#EXTM3U\n#EXT-X-DEFINE:NAME="${name}",VALUE="fake-fixture"\n#EXT-X-STREAM-INF:BANDWIDTH=1\nchild.m3u8\n`,
      'https://fixture.invalid/master.m3u8', (value, variables) => { inherited = variables; return value; });
    const rewritten = rewriteManifest(`#EXTM3U\n#EXT-X-DEFINE:IMPORT="${name}"\nsegment.ts?auth={$${name}}\n`,
      'https://fixture.invalid/child.m3u8', value => value, inherited);
    assert.match(rewritten, /segment\.ts\?auth=fake-fixture/);
  }
});
