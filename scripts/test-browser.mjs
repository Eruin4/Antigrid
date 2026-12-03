import { chromium } from 'playwright';
import { createRelay } from '../relay/server.js';
import { randomBytes } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

const external = process.env.ANTIGRID_EXTERNAL === '1';
const lowLatency = process.env.ANTIGRID_TEST_LL_HLS === '1';
const port = Number(process.env.ANTIGRID_TEST_PORT || 18084);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid test relay port');
const directBase = 'https://192.168.0.5:18082';
const base = external ? directBase : `http://127.0.0.1:${port}`;
const token = external ? JSON.parse(await readFile('.runtime/control.json', 'utf8')).apiToken : randomBytes(32).toString('hex');
const readStatus = async () => (await fetch(`${base}/debug/status`, { headers: { Authorization: `Bearer ${token}` } })).json();
const relay = external ? null : createRelay({ apiToken: token, publicBaseUrl: base, log: (event, detail) => {
  if (event.includes('error')) console.log('relay', event, detail.status ?? detail.message);
} });
if (relay) await new Promise(resolve => relay.listen(port, '127.0.0.1', resolve));
const baseline = await readStatus();
const ownedSessions = new Set();
const ownedStopped = status => status.sessions.every(session => !ownedSessions.has(session.id));
let extension = path.resolve('extension');
await mkdir('artifacts', { recursive: true });
if (!external) {
  extension = await mkdtemp(path.resolve('artifacts/test-extension-'));
  await cp(path.resolve('extension'), extension, { recursive: true });
  for (const name of ['relay-endpoint.js', 'manifest.json']) {
    const file = path.join(extension, name);
    await writeFile(file, (await readFile(file, 'utf8')).replaceAll(directBase, base).replaceAll('https://192.168.0.5/*', 'http://127.0.0.1/*'));
  }
}
const profile = await mkdtemp(path.resolve('artifacts/browser-run-'));
const context = await chromium.launchPersistentContext(profile, {
  headless: process.env.ANTIGRID_HEADED !== '1', executablePath: process.env.CHROMIUM_PATH,
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`,
    ...(process.env.ANTIGRID_HEADED === '1' ? ['--window-position=-32000,-32000'] : [])]
});
try {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const id = new URL(worker.url()).host;
  await worker.evaluate(async token => { await chrome.storage.local.set({ apiToken: token }); }, token);
  if (external) {
    const options = await context.newPage();
    await options.goto(`chrome-extension://${id}/options.html`);
    await options.locator('#config').setInputFiles('.runtime/control.json');
    await options.getByText('설정을 불러왔습니다.', { exact: true }).waitFor({ timeout: 10000 }).catch(async error => { console.log('settings error', await options.locator('#status').textContent()); throw error; });
    await options.getByRole('button', { name: '연결 확인', exact: true }).click();
    await options.locator('#status').filter({ hasText: '연결됨' }).waitFor({ timeout: 10000 }).catch(async error => {
      console.log('connection check error', await options.locator('#status').textContent()); throw error;
    });
    await options.close();
    console.log('settings import and connection check passed');
  }
  const page = await context.newPage();
  const errors = [];
  page.on('console', message => { if (message.text().startsWith('Antigrid media error') || message.text().includes('Mixed Content')) console.log(message.text().slice(0, 350)); });
  page.on('requestfailed', request => { if (request.url().startsWith(base)) console.log('relay request failed', request.failure()?.errorText); });
  page.on('pageerror', e => errors.push(e.message.slice(0, 180)));
  const observed = { originalMediaAttempts: 0, originalMediaCompleted: 0, originalCdnAttempts: 0, originalCdnCompleted: 0,
    loopback: 0, chatConnections: 0, llHlsReloads: 0, llHlsManifests: 0, legacyRelayRequests: 0 };
  const manifestReads = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.hostname === '192.168.0.3' && url.port === '18082') observed.legacyRelayRequests++;
    if (url.origin === base) {
      const session = url.pathname.match(/^\/session\/([A-Za-z0-9_-]+)\//)?.[1];
      if (session) ownedSessions.add(session);
    }
    if (url.origin === base && url.searchParams.has('_HLS_msn')) observed.llHlsReloads++;
    let origin; try { origin = new URL(request.frame().url()).origin; } catch { return; }
    if (origin !== 'https://chzzk.naver.com') return;
    if (/\.(m3u8|m4v|m4a|m4s|ts)$/.test(url.pathname)) observed.originalMediaAttempts++;
    if (/(?:livecloud\.pstatic\.net|navercdn\.com)$/.test(url.hostname)) observed.originalCdnAttempts++;
    if (['localhost', '127.0.0.1'].includes(url.hostname)) observed.loopback++;
  });
  page.on('response', response => {
    const url = new URL(response.url());
    if (url.origin === base && !response.ok()) console.log('relay HTTP', response.status(), url.pathname.endsWith('.m3u8') ? 'playlist' : 'media');
    if (url.origin === base && url.pathname.endsWith('.m3u8') && response.ok()) {
      manifestReads.push(response.text().then(text => { if (text.includes('#EXT-X-PART:')) observed.llHlsManifests++; }).catch(() => {}));
    }
    let origin; try { origin = new URL(response.request().frame().url()).origin; } catch { return; }
    if (origin === 'https://chzzk.naver.com' && /\.(m3u8|m4v|m4a|m4s|ts)$/.test(url.pathname) && response.ok()) observed.originalMediaCompleted++;
    if (origin === 'https://chzzk.naver.com' && /(?:livecloud\.pstatic\.net|navercdn\.com)$/.test(url.hostname) && response.ok()) observed.originalCdnCompleted++;
  });
  page.on('websocket', ws => { if (new URL(ws.url()).hostname.endsWith('chat.naver.com')) observed.chatConnections++; });
  const discovered = JSON.parse(await readFile('artifacts/public-channel.json', 'utf8')).channelId;
  const channelId = process.env.ANTIGRID_CHANNEL_ID || discovered;
  if (!/^[a-f0-9]{32}$/.test(channelId)) throw new Error('Invalid test channel ID');
  await page.goto(`https://chzzk.naver.com/live/${channelId}`, { waitUntil: 'domcontentloaded' });
  const iframe = page.frameLocator('iframe[title="Antigrid 라이브 플레이어"]');
  let releaseMedia;
  const mediaHeld = new Promise(resolve => { releaseMedia = resolve; });
  const routePattern = `${base}/session/**`;
  if (process.env.ANTIGRID_BUFFER_PAUSE === '1') {
    await page.route(routePattern, async route => {
      if (!new URL(route.request().url()).pathname.endsWith('.m3u8')) await mediaHeld;
      await route.continue().catch(() => {});
    });
  }
  await iframe.locator('video').waitFor({ timeout: 30000 });
  console.log('extension loaded', id);
  const player = page.frames().find(f => f.url().startsWith(`chrome-extension://${id}/player.html`));
  if (process.env.ANTIGRID_BUFFER_PAUSE === '1') {
    await player.waitForFunction(() => { const v = document.querySelector('video'); return !v.paused && v.readyState < 2; }, null, { timeout: 20000 });
    await player.locator('video').evaluate(v => v.pause());
    await page.waitForTimeout(500);
    assert.ok(ownedStopped(await readStatus()), 'The buffered test session must be deleted');
    releaseMedia(); await page.unroute(routePattern);
    await page.waitForTimeout(500);
    assert.ok(ownedStopped(await readStatus()), 'No buffered test request may remain');
    console.log('buffering pause cleanup passed');
    await player.locator('video').click();
  }
  await player.waitForFunction(() => document.querySelector('video').currentTime > 3, null, { timeout: 45000 }).catch(async error => {
    console.log('player status', await iframe.locator('#status').textContent());
    console.log('errors', errors);
    throw error;
  });
  const vttTrack = await player.evaluate(() => new Promise(resolve => {
    const track = document.createElement('track');
    track.kind = 'subtitles'; track.srclang = 'ko'; track.src = 'data:,WEBVTT';
    track.onload = () => resolve('loaded');
    track.onerror = () => resolve('blocked');
    document.querySelector('video').append(track);
    track.track.mode = 'hidden';
    setTimeout(() => resolve('timed out'), 3000);
  }));
  assert.equal(vttTrack, 'loaded', 'HLS.js WEBVTT data tracks must pass extension media CSP');
  console.log('WEBVTT track loaded');
  assert.ok(ownedSessions.size > 0, 'The test player must request its own relay session');
  if (await player.locator('video').evaluate(v => v.muted)) {
    await player.locator('video').click();
    assert.equal(await player.locator('video').evaluate(v => v.muted), false);
    console.log('audio enabled by clicking video');
  }
  if (process.env.ANTIGRID_LIFECYCLE === '1') {
    const currentSession = [...ownedSessions].at(-1);
    assert.ok(currentSession, 'The test player must own a session');
    await fetch(`${base}/api/session/${currentSession}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
    const deadline = Date.now() + 45000;
    let renewed = false;
    while (Date.now() < deadline) {
      const state = await readStatus();
      if (state.sessions.some(session => ownedSessions.has(session.id) && session.id !== currentSession) &&
          await player.locator('video').evaluate(v => v.currentTime > 3 && !v.paused)) { renewed = true; break; }
      await page.waitForTimeout(500);
    }
    assert.ok(renewed, 'Lost session must trigger a fresh channel URL and session');
    console.log('session renewal passed');
  }
  console.log('playing', await player.locator('video').evaluate(v => ({ time: v.currentTime, width: v.videoWidth, height: v.videoHeight, audioTracks: v.audioTracks?.length, qualityLevels: document.querySelector('#quality').options.length })));
  const defaultQuality = await iframe.locator('#quality').evaluate(select => ({
    has1080: [...select.options].some(option => option.textContent === '1080p'),
    selected: select.selectedOptions[0]?.textContent
  }));
  if (defaultQuality.has1080) {
    assert.equal(defaultQuality.selected, '1080p', '1080p must be selected before manual quality changes');
    assert.equal(await player.locator('video').evaluate(video => video.videoHeight), 1080);
  } else assert.equal(defaultQuality.selected, '자동 화질');
  console.log('default quality passed', defaultQuality.selected);
  await iframe.locator('#mute').click();
  assert.equal(await player.locator('video').evaluate(v => v.muted), true);
  assert.equal(await iframe.locator('#mute').getAttribute('aria-label'), '음소거 해제');
  await iframe.locator('#mute').click();
  assert.equal(await player.locator('video').evaluate(v => v.muted), false);
  await iframe.locator('#fullscreen').click();
  await player.waitForFunction(() => !!document.fullscreenElement || document.querySelector('#status').textContent === '전체화면을 사용할 수 없습니다.', null, { timeout: 3000 });
  assert.equal(await player.evaluate(() => document.fullscreenElement === document.documentElement), true);
  assert.equal(await iframe.locator('#fullscreen').getAttribute('aria-label'), '전체화면 종료');
  const fullscreenVideoHeight = await player.locator('video').evaluate(v => v.getBoundingClientRect().height);
  assert.equal(Math.round(fullscreenVideoHeight), await player.evaluate(() => innerHeight));
  await player.waitForFunction(() => document.querySelector('.toolbar').classList.contains('is-hidden'), null, { timeout: 5000 });
  assert.ok(Math.abs(await player.locator('video').evaluate(v => v.getBoundingClientRect().height) - fullscreenVideoHeight) < 1);
  await page.mouse.move(300, 200);
  await player.waitForFunction(() => !document.querySelector('.toolbar').classList.contains('is-hidden'), null, { timeout: 3000 });
  assert.ok(Math.abs(await player.locator('video').evaluate(v => v.getBoundingClientRect().height) - fullscreenVideoHeight) < 1);
  await iframe.locator('#fullscreen').click();
  await player.waitForFunction(() => !document.fullscreenElement, null, { timeout: 3000 });
  assert.equal(await player.evaluate(() => document.fullscreenElement), null);
  console.log('speaker and fullscreen controls passed');
  if (process.env.ANTIGRID_SOAK_SECONDS) {
    const choices = await iframe.locator('#quality option').evaluateAll(ns => ns.map(n => ({ value: n.value, text: n.textContent })));
    console.log('quality choices', choices);
    const fullHd = choices.find(c => c.text === '1080p');
    if (fullHd) await iframe.locator('#quality').selectOption(fullHd.value);
    const duration = Number(process.env.ANTIGRID_SOAK_SECONDS);
    let previous = 0;
    for (let elapsed = 0; elapsed < duration; elapsed += 15) {
      await page.waitForTimeout(15000);
      const sample = await player.locator('video').evaluate(v => ({ time: v.currentTime, width: v.videoWidth, height: v.videoHeight,
        liveDelay: v.seekable.length ? v.seekable.end(v.seekable.length - 1) - v.currentTime : null,
        bufferAhead: v.buffered.length ? v.buffered.end(v.buffered.length - 1) - v.currentTime : null,
        audioBytes: v.webkitAudioDecodedByteCount, videoBytes: v.webkitVideoDecodedByteCount, paused: v.paused }));
      assert.ok(sample.time > previous, 'Playback must keep advancing'); previous = sample.time;
      assert.ok(sample.audioBytes > 0, 'Audio must be decoded');
      console.log('soak', elapsed + 15, sample);
    }
  }
  await page.screenshot({ path: 'artifacts/extension-playing.png' });
  await player.locator('video').evaluate(v => v.pause());
  await page.waitForTimeout(1000);
  let stopped = await readStatus();
  assert.ok(ownedStopped(stopped), 'The paused test session must be deleted');
  const before = stopped.bytes_received;
  await page.waitForTimeout(2000);
  if (baseline.active_sessions === 0 && stopped.active_sessions === 0) assert.equal((await readStatus()).bytes_received, before);
  console.log('pause cleanup passed');
  // Off-screen headed browsers can lose pointer coordinates after leaving fullscreen.
  await player.locator('video').evaluate(video => video.click());
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'artifacts/resume.png' });
  await player.waitForFunction(() => document.querySelector('video').currentTime > 3, null, { timeout: 45000 }).catch(async error => {
    console.log('resume status', await iframe.locator('#status').textContent());
    console.log('resume video', await player.locator('video').evaluate(v => ({ paused: v.paused, readyState: v.readyState, time: v.currentTime })));
    throw error;
  });
  if (process.env.ANTIGRID_LIFECYCLE === '1') {
    await page.goto('https://chzzk.naver.com', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    assert.ok(ownedStopped(await readStatus()), 'Navigation must delete the test session');
    console.log('navigation cleanup passed');
    await page.goto(`https://chzzk.naver.com/live/${channelId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(5000);
  }
  if (process.env.ANTIGRID_RELOAD === '1') {
    await worker.evaluate(() => chrome.runtime.reload()).catch(() => {});
    const deadline = Date.now() + 40000;
    while (!ownedStopped(await readStatus()) && Date.now() < deadline) await page.waitForTimeout(1000);
    assert.ok(ownedStopped(await readStatus()), 'Reload must delete the test session');
    const count = (await readStatus()).bytes_received;
    await page.waitForTimeout(2000);
    if (baseline.active_sessions === 0) assert.equal((await readStatus()).bytes_received, count);
    console.log('extension reload cleanup passed');
  }
  await page.close();
  await new Promise(resolve => setTimeout(resolve, 1000));
  stopped = await readStatus();
  assert.ok(ownedStopped(stopped), 'Tab close must delete the test session');
  console.log('tab close cleanup passed', observed);
  await Promise.all(manifestReads);
  if (lowLatency) {
    assert.ok(observed.llHlsManifests > 0, 'The selected stream must actually contain LL-HLS partial segments');
    assert.ok(observed.llHlsReloads > 0, 'The player must request blocking LL-HLS reloads');
  }
  assert.equal(observed.originalMediaCompleted, 0);
  assert.equal(observed.originalCdnCompleted, 0);
  assert.equal(observed.loopback, 0);
  if (external) assert.equal(observed.legacyRelayRequests, 0, 'Direct playback must not request the .3 proxy');
  assert.ok(observed.chatConnections > 0);
  const report = JSON.stringify({ time: new Date().toISOString(), lowLatency, observed, errors, stopped }, null, 2);
  await writeFile('artifacts/browser-result.json', report);
  await writeFile(`artifacts/browser-result-${Date.now()}.json`, report);
} finally { await context.close(); if (relay) await new Promise(resolve => relay.close(resolve)); }
