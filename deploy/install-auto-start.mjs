import { access, copyFile, readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { networkInterfaces } from 'node:os';
import { constants } from 'node:fs';

if (process.platform !== 'linux' || process.getuid() !== 0 ||
    !Object.values(networkInterfaces()).flat().some(address => address.address === '192.168.0.5')) {
  throw new Error('Run sudo /usr/bin/node deploy/install-auto-start.mjs on the .5 miniPC.');
}
const run = promisify(execFile);
const unit = 'antigrid-relay.service';
await access('/usr/bin/node', constants.X_OK);
const destination = `/etc/systemd/system/${unit}`;
const source = new URL(unit, import.meta.url);
const existing = await readFile(destination, 'utf8').catch(error => {
  if (error.code === 'ENOENT') return null;
  throw error;
});
const changed = existing !== await readFile(source, 'utf8');
if (existing && changed) await copyFile(destination, `${destination}.backup-${Date.now()}`);
if (changed) await copyFile(source, destination);
await run('systemctl', ['daemon-reload']);
await run('systemctl', ['enable', unit]);
if (changed) await run('systemctl', ['restart', unit]);
else await run('systemctl', ['start', unit]);
await run('systemctl', ['is-active', unit]);
console.log('Antigrid .5 system service automatic startup enabled.');
