let video = document.querySelector('video');
const status = document.querySelector('#status');
const volume = document.querySelector('#volume');
const muteButton = document.querySelector('#mute');
const quality = document.querySelector('#quality');
const fullscreenButton = document.querySelector('#fullscreen');
const toolbar = document.querySelector('.toolbar');
let port, sequence = 0, hls, generation = 0, playing = false, retries = 0;
let recoveryTimer, stalledSince = 0, lastPlaybackTime = 0;
let volumeLevel = Number(volume?.value ?? 100) / 100;
let lastAudibleVolume = volumeLevel || 1;
let audioMuted = false;
let lastLiveSeek = 0;
let controlsHideTimer, controlsHeld = false, keyboardControls = false;
const pending = new Map();
const isVolumeLevel = value => Number.isFinite(value) && value >= 0 && value <= 1;
async function restoreAudioSettings() {
  try {
    const { playerAudio } = await chrome.storage.local.get('playerAudio');
    if (!isVolumeLevel(playerAudio?.volume)) return;
    volumeLevel = playerAudio.volume;
    const savedAudibleVolume = playerAudio.lastAudibleVolume;
    if (volumeLevel > 0) lastAudibleVolume = volumeLevel;
    else if (isVolumeLevel(savedAudibleVolume) && savedAudibleVolume > 0) lastAudibleVolume = savedAudibleVolume;
    audioMuted = playerAudio.muted === true;
    volume.value = String(Math.round(volumeLevel * 100));
  } catch { /* The player can still start with its default volume. */ }
}
async function saveAudioSettings() {
  try {
    await chrome.storage.local.set({ playerAudio: { volume: volumeLevel, lastAudibleVolume, muted: audioMuted } });
  } catch { /* Volume controls still work if storage is unavailable. */ }
}
function syncMuteButton() {
  const muted = video.muted || volumeLevel === 0;
  muteButton.textContent = muted ? '🔇' : '🔊';
  muteButton.setAttribute('aria-label', muted ? '음소거 해제' : '음소거');
  muteButton.title = muted ? '음소거 해제' : '음소거';
}
function syncFullscreenButton() {
  const fullscreen = !!document.fullscreenElement;
  const label = fullscreen ? '전체화면 종료' : '전체화면';
  fullscreenButton.setAttribute('aria-label', label);
  fullscreenButton.title = label;
  clearTimeout(controlsHideTimer);
  toolbar.classList.remove('is-hidden');
  if (fullscreen) scheduleControlsHide();
}
function scheduleControlsHide() {
  clearTimeout(controlsHideTimer);
  if (!document.fullscreenElement) return;
  controlsHideTimer = setTimeout(() => {
    if (controlsHeld || (keyboardControls && toolbar.contains(document.activeElement))) {
      scheduleControlsHide();
      return;
    }
    toolbar.classList.add('is-hidden');
  }, 2500);
}
function showControls() {
  if (!document.fullscreenElement) return;
  toolbar.classList.remove('is-hidden');
  scheduleControlsHide();
}
function connect() {
  port = chrome.runtime.connect({ name: 'player' });
  port.onMessage.addListener(message => {
    if (!message || typeof message !== 'object') return;
    const call = pending.get(message.requestId);
    if (!call) return;
    pending.delete(message.requestId); clearTimeout(call.timeout);
    message.ok ? call.resolve(message.result) : call.reject(new Error(message.error));
  });
  port.onDisconnect.addListener(() => {
    generation++;
    for (const call of pending.values()) { clearTimeout(call.timeout); call.reject(new Error('확장 연결이 종료되었습니다.')); }
    pending.clear(); port = null; teardown(); status.textContent = '확장 연결이 종료되었습니다. 영상을 클릭해 다시 연결하세요.';
  });
}
async function request(type) {
  if (!port) connect();
  return new Promise((resolve, reject) => {
    const requestId = ++sequence;
    const timeout = setTimeout(() => { pending.delete(requestId); reject(new Error('요청 시간이 초과되었습니다.')); }, 45000);
    pending.set(requestId, { resolve, reject, timeout });
    try { port.postMessage({ type, requestId }); }
    catch { clearTimeout(timeout); pending.delete(requestId); reject(new Error('확장 연결이 종료되었습니다.')); }
  });
}
function teardown() {
  playing = false;
  stalledSince = 0;
  lastLiveSeek = 0;
  hls?.destroy(); hls = null;
  video.pause(); video.removeAttribute('src'); video.load();
  const fresh = video.cloneNode(false);
  video.replaceWith(fresh); video = fresh;
  bindVideo(fresh);
}
async function stop(label = '종료됨') {
  clearTimeout(recoveryTimer); recoveryTimer = null;
  const current = ++generation;
  teardown();
  if (port) await request('stop').catch(() => {});
  if (current === generation) status.textContent = label;
}
async function start(isRenewal = false) {
  clearTimeout(recoveryTimer); recoveryTimer = null;
  const current = ++generation;
  teardown();
  if (!isRenewal) retries = 0;
  status.textContent = isRenewal ? '재생 주소 갱신 중…' : '방송 연결 중…';
  try {
    const result = await request('start');
    if (current !== generation) return;
    if (!Hls.isSupported()) throw new Error('이 브라우저는 HLS 재생에 필요한 Media Source Extensions를 지원하지 않습니다.');
    const instance = hls = new Hls({ enableWorker: false, lowLatencyMode: true, maxLiveSyncPlaybackRate: 1.08,
      liveSyncOnStallIncrease: 0, backBufferLength: 15, maxBufferLength: 12 });
    instance.on(Hls.Events.MANIFEST_PARSED, async (_event, data) => {
      if (current !== generation) return;
      quality.replaceChildren(new Option('자동 화질', '-1'), ...data.levels.map((level, index) => new Option(`${level.height || '?'}p`, String(index))));
      const defaultLevel = data.levels.findIndex(level => level.height === 1080);
      quality.value = String(defaultLevel);
      instance.currentLevel = defaultLevel;
      playing = true; // A pause during buffering must stop requests before the first playing event.
      try {
        await video.play();
        if (current === generation) status.textContent = result.title;
      } catch {
        if (current !== generation) return;
        video.muted = true;
        syncMuteButton();
        try {
          await video.play();
          if (current === generation) status.textContent = `${result.title} · 스피커를 눌러 소리를 켜세요`;
        } catch {
          if (current === generation) await stop('자동재생이 차단되었습니다. 영상을 클릭해 다시 연결하세요.');
        }
      }
    });
    instance.on(Hls.Events.ERROR, (_event, data) => {
      console.warn('Antigrid media error', JSON.stringify({ type: data.type, details: data.details,
        status: data.response?.code ?? null, fatal: data.fatal }));
      if (!data.fatal || current !== generation) return;
      if (data.type === Hls.ErrorTypes.NETWORK_ERROR) scheduleRecovery();
      else void stop('재생 오류가 발생했습니다. 영상을 클릭해 다시 연결하세요.');
    });
    instance.loadSource(result.playbackUrl); instance.attachMedia(video);
  } catch (error) {
    if (current !== generation) return;
    if (isRenewal) scheduleRecovery();
    else await stop(error.message);
  }
}
function scheduleRecovery() {
  if (recoveryTimer) return;
  if (retries >= 5) { void stop('재연결에 실패했습니다. 영상을 클릭해 다시 연결하세요.'); return; }
  generation++;
  teardown();
  const delay = Math.min(1000 * 2 ** retries, 16000);
  retries++;
  status.textContent = `재연결 중… (${retries}/5)`;
  recoveryTimer = setTimeout(() => { recoveryTimer = null; void start(true); }, delay);
}
function setUserMute(muted) {
  if (!muted && volumeLevel === 0) {
    volumeLevel = lastAudibleVolume;
    volume.value = String(Math.round(volumeLevel * 100));
    video.volume = volumeLevel;
  }
  audioMuted = muted;
  video.muted = muted;
  if (!muted && !video.paused) status.textContent = '라이브 재생 중';
  syncMuteButton();
  void saveAudioSettings();
}
function bindControls() {
  quality.onchange = () => { if (hls) hls.currentLevel = Number(quality.value); };
  volume.oninput = () => {
    volumeLevel = Number(volume.value) / 100;
    if (volumeLevel > 0) lastAudibleVolume = volumeLevel;
    video.volume = volumeLevel;
    audioMuted = volumeLevel === 0;
    if (!audioMuted && video.muted && !video.paused) status.textContent = '라이브 재생 중';
    video.muted = audioMuted;
    syncMuteButton();
  };
  volume.onchange = () => { void saveAudioSettings(); };
  muteButton.onclick = () => setUserMute(!video.muted && volumeLevel > 0);
  fullscreenButton.onclick = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch { status.textContent = '전체화면을 사용할 수 없습니다.'; }
    syncFullscreenButton();
  };
  document.addEventListener('fullscreenchange', syncFullscreenButton);
  document.addEventListener('pointermove', () => { keyboardControls = false; showControls(); });
  document.addEventListener('keydown', () => { keyboardControls = true; showControls(); });
  toolbar.addEventListener('focusin', showControls);
  toolbar.addEventListener('pointerdown', () => { controlsHeld = true; showControls(); });
  document.addEventListener('pointerup', () => { if (controlsHeld) { controlsHeld = false; showControls(); } });
  document.addEventListener('pointercancel', () => { if (controlsHeld) { controlsHeld = false; showControls(); } });
}
function bindVideo(element) {
  element.volume = volumeLevel;
  element.muted = audioMuted || volumeLevel === 0;
  element.addEventListener('volumechange', () => { if (element === video) syncMuteButton(); });
  element.addEventListener('pause', () => { if (element === video && playing && video.paused && !video.ended) void stop('일시정지됨 · 영상을 클릭하면 라이브에 다시 연결합니다.'); });
  element.addEventListener('playing', () => { if (element === video) { playing = true; stalledSince = 0; lastPlaybackTime = video.currentTime; } });
  element.addEventListener('ended', () => { if (element === video) void stop('방송이 종료되었습니다.'); });
  element.addEventListener('click', () => {
    if (element !== video) return;
    if (video.muted && !video.paused) setUserMute(false);
    else if (!playing) void start();
  });
}
function keepNearLive() {
  if (hls && playing && !video.paused) {
    if (video.currentTime > lastPlaybackTime + 0.2) {
      lastPlaybackTime = video.currentTime;
      stalledSince = 0;
      retries = 0;
    } else if (!stalledSince) stalledSince = Date.now();
    else if (Date.now() - stalledSince >= 12000) { scheduleRecovery(); return; }
  }
  if (!hls || video.paused || !Number.isFinite(hls.latency) || !Number.isFinite(hls.targetLatency) ||
      !Number.isFinite(hls.liveSyncPosition) || Date.now() - lastLiveSeek < 10000) return;
  // Brief stalls use the small forward buffer and gentle playback-rate catch-up.
  // A large delay needs one jump to the playlist's safe live position.
  if (hls.latency > hls.targetLatency + 6 && hls.liveSyncPosition > video.currentTime + 4) {
    lastLiveSeek = Date.now();
    video.currentTime = hls.liveSyncPosition;
  }
}
async function initializePlayer() {
  if (![video, status, volume, muteButton, quality, fullscreenButton, toolbar].every(Boolean)) {
    if (status) status.textContent = '플레이어를 초기화할 수 없습니다.';
    return;
  }
  await restoreAudioSettings();
  bindControls();
  bindVideo(video);
  syncMuteButton();
  syncFullscreenButton();
  window.addEventListener('pagehide', () => {
    clearTimeout(recoveryTimer); recoveryTimer = null;
    generation++; teardown();
    try { port?.postMessage({ type: 'stop', requestId: ++sequence }); } catch { /* Idle expiry is the fallback after invalidation. */ }
    port?.disconnect();
  });
  setInterval(keepNearLive, 2000);
  setInterval(() => { if (port) void request('heartbeat').catch(() => {}); }, 5000);
  void start();
}
void initializePlayer();
