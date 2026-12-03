import { selectHls } from '../extension/chzzk.js';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const channel = process.argv[2];
if (!/^[a-f0-9]{32}$/.test(channel)) throw new Error('Invalid channel');
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH });
let resolved;
try {
  const page = await browser.newPage();
  await page.goto('https://chzzk.naver.com', { waitUntil: 'domcontentloaded' });
  const playback = await page.evaluate(async channel => {
    const response = await fetch(`https://api.chzzk.naver.com/service/v2/channels/${channel}/live-detail`, { credentials: 'omit' });
    return (await response.json()).content.livePlaybackJson;
  }, channel);
  resolved = { upstreamUrl: selectHls(playback) };
} finally { await browser.close(); }
const identity = fileURLToPath(new URL('../.runtime/relay_ed25519', import.meta.url));
const knownHosts = fileURLToPath(new URL('../.runtime/relay_known_hosts', import.meta.url));
const sshOptions = ['-o', 'BatchMode=yes', ...(existsSync(identity) ? ['-i', identity] : []),
  ...(existsSync(knownHosts) ? ['-o', `UserKnownHostsFile=${knownHosts}`] : [])];
const child = spawn('ssh', [...sshOptions, 'eruin@192.168.0.5', 'cd /home/eruin/project/antigrid && /usr/bin/node scripts/verify-live.mjs --stdin'], { stdio: ['pipe', 'inherit', 'inherit'] });
child.stdin.end(JSON.stringify(resolved));
child.on('exit', code => { process.exitCode = code ?? 1; });
