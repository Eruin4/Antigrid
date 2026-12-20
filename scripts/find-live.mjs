import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage();
  await page.goto('https://chzzk.naver.com', { waitUntil: 'domcontentloaded' });
  const live = page.locator('a[href^="/live/"]');
  await live.first().waitFor({ timeout: 20000 });
  const channelId = (await live.first().getAttribute('href')).split('/')[2];
  const metadata = await page.evaluate(async channel => {
    const response = await fetch(`https://api.chzzk.naver.com/service/v2/channels/${channel}/live-detail`, { credentials: 'omit' });
    const content = (await response.json()).content;
    return { status: content?.status, timeMachineActive: content?.timeMachineActive,
      media: JSON.parse(content?.livePlaybackJson || '{}').media?.map(m => {
        const url = new URL(m.path);
        const expiry = url.searchParams.get('hdnts')?.match(/(?:^|~)exp=(\d+)(?:~|$)/)?.[1];
        return { id: m.mediaId, protocol: m.protocol, host: url.hostname, queryKeys: [...url.searchParams.keys()],
          signedLifetimeSeconds: expiry ? Number(expiry) - Math.floor(Date.now() / 1000) : null };
      }) || [] };
  }, channelId);
  if (metadata.status !== 'OPEN' || !metadata.media.some(m => m.id === 'HLS')) throw new Error('Selected broadcast has no public HLS stream');
  await mkdir('artifacts', { recursive: true });
  await writeFile('artifacts/public-channel.json', JSON.stringify({ channelId, metadata }, null, 2));
  console.log(JSON.stringify({ channelId, metadata }));
} finally { await browser.close(); }
