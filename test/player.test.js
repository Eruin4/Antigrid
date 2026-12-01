import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../extension/player.js', import.meta.url), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));

function playerHarness({ missing, connectError = false, storage = {} } = {}) {
  const messages = [];
  const instances = [];
  const listeners = {};
  const toolbarListeners = {};
  const timers = new Map();
  const clock = { now: 100000 };
  let nextTimer = 0;
  let liveCheck;
  const button = () => ({ textContent: '', setAttribute(name, value) { this[name] = value; } });
  const classes = new Set();
  const toolbar = { classList: { add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name) }, addEventListener(type, handler) { toolbarListeners[type] = handler; }, contains() { return false; } };
  const elements = { '#status': { textContent: '' }, '#quality': { replaceChildren() {} }, '#volume': { value: '100' }, '#mute': button(), '#fullscreen': button(), '.toolbar': toolbar };
  const document = {
    querySelector: key => elements[key],
    addEventListener(type, handler) { listeners[type] = handler; },
    documentElement: { async requestFullscreen() { document.fullscreenElement = this; listeners.fullscreenchange(); } },
    async exitFullscreen() { this.fullscreenElement = null; listeners.fullscreenchange(); }
  };
  class Video extends EventTarget {
    paused = true;
    ended = false;
    muted = false;
    volume = 1;
    play() {
      this.paused = false;
      this.dispatchEvent(new Event('play'));
      return new Promise((resolve, reject) => { this.resolvePlay = resolve; this.rejectPlay = reject; });
    }
    pause() { if (!this.paused) { this.paused = true; this.dispatchEvent(new Event('pause')); } }
    removeAttribute() {}
    load() {}
    cloneNode() { return new Video(); }
    replaceWith(value) { elements.video = value; }
  }
  elements.video = new Video();
  if (missing) delete elements[missing];
  class Hls {
    static Events = { MANIFEST_PARSED: 'manifest', LEVEL_LOADED: 'level', ERROR: 'error' };
    static ErrorTypes = { NETWORK_ERROR: 'network' };
    static ErrorDetails = { BUFFER_STALLED_ERROR: 'bufferStalledError' };
    static isSupported = () => true;
    callbacks = {};
    constructor(config) { this.config = config; instances.push(this); }
    on(type, handler) { this.callbacks[type] = handler; }
    loadSource() {}
    attachMedia(video) { this.video = video; }
    destroy() { this.destroyed = true; }
    manifest() { return this.callbacks.manifest(null, { levels: [{ height: 1080 }] }); }
    levelLoaded() { this.callbacks.level?.(); }
  }
  const port = {
    onMessage: { addListener(fn) { listeners.message = fn; } },
    onDisconnect: { addListener(fn) { listeners.disconnect = fn; } },
    postMessage(message) { messages.push(message); }, disconnect() { listeners.disconnect(); }
  };
  const frame = { addEventListener(type, handler) { listeners[type] = handler; } };
  vm.runInNewContext(`${source}\nwindow.__testStart = start;`, {
    document,
    chrome: {
      runtime: { connect: () => {
        if (connectError) throw new Error('Extension context invalidated');
        return port;
      } },
      storage: { local: {
        async get(key) { return { [key]: storage[key] }; },
        async set(values) { Object.assign(storage, values); },
      } },
    }, Hls,
    window: frame,
    Option: class {}, setInterval(callback, delay) { if (delay === 2000) liveCheck = callback; },
    Date: class extends Date { static now() { return clock.now; } },
    setTimeout(callback, delay) { const id = ++nextTimer; timers.set(id, { callback, delay }); return id; },
    clearTimeout(id) { timers.delete(id); }, console
  });
  const reply = (message, result) => listeners.message({ requestId: message.requestId, ok: true, result });
  const fail = (message, error) => listeners.message({ requestId: message.requestId, ok: false, error });
  let begun = false;
  const begin = async () => {
    if (begun) frame.__testStart();
    else await tick();
    begun = true;
    const request = messages.at(-1);
    assert.equal(request.type, 'start');
    reply(request, { playbackUrl: 'http://127.0.0.1:18080/session/test/master.m3u8', title: 'Current broadcast' });
    await tick();
    return instances.at(-1);
  };
  const runTimers = delay => { for (const [id, timer] of [...timers]) if (timer.delay === delay) { timers.delete(id); timer.callback(); } };
  return { document, elements, messages, instances, listeners, toolbarListeners, reply, fail, begin, clock,
    hasLiveCheck: () => Boolean(liveCheck), liveCheck: () => liveCheck(), runTimers };
}

test('missing player elements disable initialization without a connection or timer', () => {
  for (const missing of ['video', '#status', '#quality', '#volume', '#mute', '#fullscreen', '.toolbar']) {
    const h = playerHarness({ missing });
    assert.equal(h.messages.length, 0);
    assert.equal(h.listeners.message, undefined);
    assert.equal(h.hasLiveCheck(), false);
    if (h.elements['#status']) assert.match(h.elements['#status'].textContent, /초기화/);
  }
});

test('an invalid extension context is reported as player status on autoplay and retry', async () => {
  const h = playerHarness({ connectError: true });
  await tick();
  assert.equal(h.elements['#status'].textContent, 'Extension context invalidated');
  h.elements.video.dispatchEvent(new Event('click'));
  await tick();
  assert.equal(h.elements['#status'].textContent, 'Extension context invalidated');
});

test('malformed port messages are ignored', async () => {
  const h = playerHarness();
  await tick();
  const count = h.messages.length;
  h.listeners.message(null);
  h.listeners.message({});
  assert.equal(h.messages.length, count);
});

test('live playback uses LL-HLS and catches up only when well behind', async () => {
  const h = playerHarness();
  const instance = await h.begin();
  assert.equal(instance.config.lowLatencyMode, true);
  assert.equal(instance.config.liveSyncDuration, undefined);
  assert.ok(instance.config.maxLiveSyncPlaybackRate > 1);
  const started = instance.manifest(); instance.video.resolvePlay(); await started;
  instance.video.currentTime = 20;
  instance.latency = 7; instance.targetLatency = 3; instance.liveSyncPosition = 24;
  h.liveCheck();
  assert.equal(instance.video.currentTime, 20);
  instance.latency = 20; instance.liveSyncPosition = 37;
  h.liveCheck();
  assert.equal(instance.video.currentTime, 37);
});

test('volume slider changes live audio and restores the level after reconnecting or reopening', async () => {
  const storage = {};
  const h = playerHarness({ storage });
  const first = await h.begin();
  h.elements['#volume'].value = '35';
  h.elements['#volume'].oninput();
  h.elements['#volume'].onchange();
  assert.equal(first.video.volume, 0.35);
  const second = await h.begin();
  assert.equal(second.video.volume, 0.35);
  const reopened = playerHarness({ storage });
  const restored = await reopened.begin();
  assert.equal(restored.video.volume, 0.35);
  assert.equal(reopened.elements['#volume'].value, '35');
});

test('speaker mute and the last audible slider level survive reopening', async () => {
  const storage = {};
  const h = playerHarness({ storage });
  const first = await h.begin();
  h.elements['#volume'].value = '35';
  h.elements['#volume'].oninput();
  h.elements['#mute'].onclick();
  assert.equal(first.video.muted, true);
  assert.equal(h.elements['#mute']['aria-label'], '음소거 해제');
  const muted = playerHarness({ storage });
  assert.equal((await muted.begin()).video.muted, true);
  h.elements['#mute'].onclick();
  assert.equal(first.video.muted, false);
  assert.equal(first.video.volume, 0.35);
  h.elements['#volume'].value = '0';
  h.elements['#volume'].oninput();
  h.elements['#volume'].onchange();
  assert.equal(first.video.muted, true);
  const zero = playerHarness({ storage });
  const restored = await zero.begin();
  assert.equal(restored.video.volume, 0);
  zero.elements['#mute'].onclick();
  assert.equal(zero.elements['#volume'].value, '35');
  assert.equal(restored.video.volume, 0.35);
  assert.equal(restored.video.muted, false);
});

test('fullscreen button expands the player and exits on the next click', async () => {
  const h = playerHarness();
  await tick();
  await h.elements['#fullscreen'].onclick();
  assert.equal(h.document.fullscreenElement, h.document.documentElement);
  assert.equal(h.elements['#fullscreen']['aria-label'], '전체화면 종료');
  await h.elements['#fullscreen'].onclick();
  assert.equal(h.document.fullscreenElement, null);
  assert.equal(h.elements['#fullscreen']['aria-label'], '전체화면');
});

test('fullscreen toolbar hides after inactivity and returns on pointer movement', async () => {
  const h = playerHarness();
  await tick();
  const toolbar = h.elements['.toolbar'];
  await h.elements['#fullscreen'].onclick();
  h.runTimers(2500);
  assert.equal(toolbar.classList.contains('is-hidden'), true);
  h.listeners.pointermove();
  assert.equal(toolbar.classList.contains('is-hidden'), false);
  h.toolbarListeners.pointerdown();
  h.runTimers(2500);
  assert.equal(toolbar.classList.contains('is-hidden'), false);
  h.listeners.pointerup();
  h.runTimers(2500);
  assert.equal(toolbar.classList.contains('is-hidden'), true);
  await h.elements['#fullscreen'].onclick();
  assert.equal(toolbar.classList.contains('is-hidden'), false);
});

test('pausing while the first frame is buffering destroys HLS and deletes the session', async () => {
  const h = playerHarness();
  const instance = await h.begin();
  void instance.manifest();
  instance.video.pause();
  await tick();
  assert.equal(instance.destroyed, true);
  assert.equal(h.messages.at(-1).type, 'stop');
});

test('an old play rejection cannot overwrite a newer playback status', async () => {
  const h = playerHarness();
  const old = await h.begin();
  const oldManifest = old.manifest();
  const current = await h.begin();
  const currentManifest = current.manifest();
  current.video.resolvePlay(); await currentManifest;
  assert.equal(h.elements['#status'].textContent, 'Current broadcast');
  old.video.rejectPlay(new Error('The previous media source was removed'));
  await oldManifest;
  assert.equal(h.elements['#status'].textContent, 'Current broadcast');
  assert.notEqual(current.destroyed, true);
});

test('a delayed stop response cannot overwrite a subsequent start', async () => {
  const h = playerHarness();
  const first = await h.begin();
  void first.manifest();
  first.video.pause();
  const stop = h.messages.at(-1);
  const next = await h.begin();
  const manifest = next.manifest(); next.video.resolvePlay(); await manifest;
  h.reply(stop); await tick();
  assert.equal(h.elements['#status'].textContent, 'Current broadcast');
});

test('fatal network errors retry after a failed renewal and reset after playback advances', async () => {
  const h = playerHarness();
  const first = await h.begin();
  first.callbacks.error(null, { type: 'network', details: 'fragLoadError', fatal: true });
  assert.equal(first.destroyed, true);
  assert.match(h.elements['#status'].textContent, /재연결 중/);
  h.runTimers(1000);
  const failed = h.messages.at(-1);
  assert.equal(failed.type, 'start');
  h.fail(failed, 'temporary relay failure');
  await tick();
  h.runTimers(2000);
  const renewed = h.messages.at(-1);
  h.reply(renewed, { playbackUrl: 'http://127.0.0.1/test.m3u8', title: 'Recovered' });
  await tick();
  const second = h.instances.at(-1);
  const manifest = second.manifest(); second.video.resolvePlay(); await manifest;
  second.video.currentTime = 3;
  h.liveCheck();
  second.callbacks.error(null, { type: 'network', details: 'fragLoadTimeOut', fatal: true });
  assert.match(h.elements['#status'].textContent, /\(1\/5\)/);
  h.runTimers(1000);
  assert.equal(h.messages.at(-1).type, 'start');
});

test('a playback stall triggers a new session after twelve seconds without progress', async () => {
  const h = playerHarness();
  const first = await h.begin();
  const manifest = first.manifest(); first.video.resolvePlay(); await manifest;
  h.liveCheck();
  h.clock.now += 12000;
  h.liveCheck();
  assert.equal(first.destroyed, true);
  assert.match(h.elements['#status'].textContent, /재연결 중/);
  h.runTimers(1000);
  assert.equal(h.messages.at(-1).type, 'start');
});

test('repeated stalls do not increase the live latency target', async () => {
  const h = playerHarness();
  const instance = await h.begin();
  assert.equal(instance.config.liveSyncOnStallIncrease, 0);
  instance.targetLatency = 2;
  instance.levelLoaded();
  const manifest = instance.manifest(); instance.video.resolvePlay(); await manifest;
  const stall = () => instance.callbacks.error(null, { type: 'media', details: 'bufferStalledError', fatal: false });
  stall();
  assert.equal(instance.targetLatency, 2);
  h.clock.now += 5000;
  stall();
  assert.equal(instance.targetLatency, 2);
  h.clock.now += 6000;
  stall();
  assert.equal(instance.targetLatency, 2);
  h.clock.now += 45000;
  instance.video.currentTime = 5;
  h.liveCheck();
  assert.equal(instance.targetLatency, 2);
  h.clock.now += 45000;
  instance.video.currentTime = 10;
  h.liveCheck();
  assert.equal(instance.targetLatency, 2);
});
