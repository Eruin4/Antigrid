import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';

const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH });
const page = await browser.newPage();
const hosts = new Map();
const scripts = new Set();
page.on('request', request => {
  const u = new URL(request.url());
  const key = `${request.resourceType()} ${u.origin}`;
  hosts.set(key, (hosts.get(key) || 0) + 1);
  if (request.resourceType() === 'script' && /naver|pstatic/.test(u.hostname)) scripts.add(u.origin + u.pathname);
});
try {
  await page.goto('https://chzzk.naver.com', { waitUntil: 'domcontentloaded' });
  const live = page.locator('a[href^="/live/"]');
  await live.first().waitFor({ timeout: 20000 });
  const href = await live.first().getAttribute('href');
  console.log('channel', href);
  await page.goto(`https://chzzk.naver.com${href}`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(12000);
  console.log('videos', await page.locator('video').evaluateAll(nodes => nodes.map(v => ({ parent: v.parentElement.className, ancestors: [v.parentElement.parentElement.className, v.parentElement.parentElement.parentElement.className], paused: v.paused, readyState: v.readyState }))));
  console.log('player containers', await page.locator('[class*="player"]').evaluateAll(nodes => nodes.slice(0, 20).map(n => ({ tag: n.tagName, class: n.className, id: n.id }))));
  console.log('live API', await page.evaluate(async channel => {
    const response = await fetch(`https://api.chzzk.naver.com/service/v2/channels/${channel}/live-detail`, { credentials: 'omit' });
    const data = await response.json();
    const playback = JSON.parse(data.content?.livePlaybackJson || '{}');
    return { status: response.status, live: data.content?.status, media: playback.media?.map(m => ({ id: m.mediaId, protocol: m.protocol, host: new URL(m.path).hostname })) };
  }, href.split('/')[2]));
  console.log('visible text', (await page.locator('body').innerText()).slice(-1800));
  console.log('request hosts', [...hosts]);
  console.log('scripts', [...scripts]);
  await mkdir('artifacts', { recursive: true });
  await page.screenshot({ path: 'artifacts/chzzk-original.png' });
  await writeFile('artifacts/public-channel.json', JSON.stringify({ channelId: href.split('/')[2], scripts: [...scripts] }, null, 2));
} finally { await browser.close(); }
