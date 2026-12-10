https://chzzk.naver.com/live/feb20a676694b1163fed010da0848303
스택 추적
player.js:115 (익명의 함수)
vendor/hls.min.js:3 (o.emit)
vendor/hls.min.js:3 (t.emit)
vendor/hls.min.js:3 (t.trigger)
vendor/hls.min.js:3 (r._reportStall)
vendor/hls.min.js:3 (r.poll)
vendor/hls.min.js:3 (r.tick)
1
2
3
4
5
6
7
8
9
10
11
12
13
14
15
16
17
18
19
20
21
22
23
24
25
26
27
28
29
30
31
32
33
34
35
36
37
38
39
40
41
42
43
44
45
46
47
48
49
50
51
52
53
54
55
56
57
58
59
60
61
62
63
64
65
66
67
68
69
70
71
72
73
74
75
76
77
78
79
80
81
82
83
84
85
86
87
88
89
90
91
92
93
94
95
96
97
98
99
100
101
102
103
104
105
106
107
108
109
110
111
112
113
114
115
116
117
118
119
120
121
122
123
124
125
126
127
128
129
130
131
132
133
134
135
136
137
138
139
140
141
142
143
144
145
146
147
148
149
150
151
152
153
154
155
156
157
158
159
160
161
162
163
164
165
166
167
168
169
170
171
172
173
174
175
176
177
178
179
180
181
182
183
184
185
186
187
188
189
190
191
192
193
194
195
196
197
let video = document.querySelector('video');
const status = document.querySelector('#status');
const volume = document.querySelector('#volume');
const muteButton = document.querySelector('#mute');
const quality = document.querySelector('#quality');
const fullscreenButton = document.querySelector('#fullscreen');
const toolbar = document.querySelector('.toolbar');
let port, sequence = 0, hls, generation = 0, playing = false, renewing = false, retries = 0;
let volumeLevel = Number(volume.value) / 100;
let lastAudibleVolume = volumeLevel || 1;
let lastLiveSeek = 0;
let controlsHideTimer, controlsHeld = false, keyboardControls = false;
const pending = new Map();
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
function request(type) {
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
  lastLiveSeek = 0;
  hls?.destroy(); hls = null;
  video.pause(); video.removeAttribute('src'); video.load();
  const fresh = video.cloneNode(false);
  video.replaceWith(fresh); video = fresh;
  bindVideo(fresh);
}
async function stop(label = '종료됨') {
  const current = ++generation;
  teardown();
  await request('stop').catch(() => {});
  if (current === generation) status.textContent = label;
}
async function start(isRenewal = false) {
  const current = ++generation;
  teardown();
  if (!isRenewal) retries = 0;
  status.textContent = isRenewal ? '재생 주소 갱신 중…' : '방송 연결 중…';
  try {
    const result = await request('start');
    if (current !== generation) return;
    if (!Hls.isSupported()) throw new Error('이 브라우저는 HLS 재생에 필요한 Media Source Extensions를 지원하지 않습니다.');
    const instance = hls = new Hls({ enableWorker: false, lowLatencyMode: true, maxLiveSyncPlaybackRate: 1.08,
      backBufferLength: 15, maxBufferLength: 12 });
    instance.on(Hls.Events.MANIFEST_PARSED, async (_event, data) => {
      if (current !== generation) return;
      quality.replaceChildren(new Option('자동 화질', '-1'), ...data.levels.map((level, index) => new Option(`${level.height || '?'}p`, String(index))));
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
      console.warn('Antigrid media error', data.type, data.details, data.response?.code || '', data.fatal);
      if (!data.fatal || current !== generation || renewing) return;
      if (data.type === Hls.ErrorTypes.NETWORK_ERROR && retries < 2) {
        retries++; renewing = true;
        void start(true).finally(() => { renewing = false; });
      } else void stop('재생 오류가 발생했습니다. 영상을 클릭해 다시 연결하세요.');
    });


    https://chzzk.naver.com/live/7c142828b058c160e125d370e2c6c80f
스택 추적
player.js:115 (익명의 함수)
vendor/hls.min.js:3 (o.emit)
vendor/hls.min.js:3 (t.emit)
vendor/hls.min.js:3 (t.trigger)
vendor/hls.min.js:3 (r.handleFragLoadError)
vendor/hls.min.js:3 (익명의 함수)
1
2
3
4
5
6
7
8
9
10
11
12
13
14
15
16
17
18
19
20
21
22
23
24
25
26
27
28
29
30
31
32
33
34
35
36
37
38
39
40
41
42
43
44
45
46
47
48
49
50
51
52
53
54
55
56
57
58
59
60
61
62
63
64
65
66
67
68
69
70
71
72
73
74
75
76
77
78
79
80
81
82
83
84
85
86
87
88
89
90
91
92
93
94
95
96
97
98
99
100
101
102
103
104
105
106
107
108
109
110
111
112
113
114
115
116
117
118
119
120
121
122
123
124
125
126
127
128
129
130
131
132
133
134
135
136
137
138
139
140
141
142
143
144
145
146
147
148
149
150
151
152
153
154
155
156
157
158
159
160
161
162
163
164
165
166
167
168
169
170
171
172
173
174
175
176
177
178
179
180
181
182
183
184
185
186
187
188
189
190
191
192
193
194
195
196
197
let video = document.querySelector('video');
const status = document.querySelector('#status');
const volume = document.querySelector('#volume');
const muteButton = document.querySelector('#mute');
const quality = document.querySelector('#quality');
const fullscreenButton = document.querySelector('#fullscreen');
const toolbar = document.querySelector('.toolbar');
let port, sequence = 0, hls, generation = 0, playing = false, renewing = false, retries = 0;
let volumeLevel = Number(volume.value) / 100;
let lastAudibleVolume = volumeLevel || 1;
let lastLiveSeek = 0;
let controlsHideTimer, controlsHeld = false, keyboardControls = false;
const pending = new Map();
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
function request(type) {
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
  lastLiveSeek = 0;
  hls?.destroy(); hls = null;
  video.pause(); video.removeAttribute('src'); video.load();
  const fresh = video.cloneNode(false);
  video.replaceWith(fresh); video = fresh;
  bindVideo(fresh);
}
async function stop(label = '종료됨') {
  const current = ++generation;
  teardown();
  await request('stop').catch(() => {});
  if (current === generation) status.textContent = label;
}
async function start(isRenewal = false) {
  const current = ++generation;
  teardown();
  if (!isRenewal) retries = 0;
  status.textContent = isRenewal ? '재생 주소 갱신 중…' : '방송 연결 중…';
  try {
    const result = await request('start');
    if (current !== generation) return;
    if (!Hls.isSupported()) throw new Error('이 브라우저는 HLS 재생에 필요한 Media Source Extensions를 지원하지 않습니다.');
    const instance = hls = new Hls({ enableWorker: false, lowLatencyMode: true, maxLiveSyncPlaybackRate: 1.08,
      backBufferLength: 15, maxBufferLength: 12 });
    instance.on(Hls.Events.MANIFEST_PARSED, async (_event, data) => {
      if (current !== generation) return;
      quality.replaceChildren(new Option('자동 화질', '-1'), ...data.levels.map((level, index) => new Option(`${level.height || '?'}p`, String(index))));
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
      console.warn('Antigrid media error', data.type, data.details, data.response?.code || '', data.fatal);
      if (!data.fatal || current !== generation || renewing) return;
      if (data.type === Hls.ErrorTypes.NETWORK_ERROR && retries < 2) {
        retries++; renewing = true;
        void start(true).finally(() => { renewing = false; });
      } else void stop('재생 오류가 발생했습니다. 영상을 클릭해 다시 연결하세요.');

      https://chzzk.naver.com/live/feb20a676694b1163fed010da0848303
스택 추적
player.js:115 (익명의 함수)
vendor/hls.min.js:3 (o.emit)
vendor/hls.min.js:3 (t.emit)
vendor/hls.min.js:3 (t.trigger)
vendor/hls.min.js:3 (r.handleFragLoadError)
vendor/hls.min.js:3 (익명의 함수)
1
2
3
4
5
6
7
8
9
10
11
12
13
14
15
16
17
18
19
20
21
22
23
24
25
26
27
28
29
30
31
32
33
34
35
36
37
38
39
40
41
42
43
44
45
46
47
48
49
50
51
52
53
54
55
56
57
58
59
60
61
62
63
64
65
66
67
68
69
70
71
72
73
74
75
76
77
78
79
80
81
82
83
84
85
86
87
88
89
90
91
92
93
94
95
96
97
98
99
100
101
102
103
104
105
106
107
108
109
110
111
112
113
114
115
116
117
118
119
120
121
122
123
124
125
126
127
128
129
130
131
132
133
134
135
136
137
138
139
140
141
142
143
144
145
146
147
148
149
150
151
152
153
154
155
156
157
158
159
160
161
162
163
164
165
166
167
168
169
170
171
172
173
174
175
176
177
178
179
180
181
182
183
184
185
186
187
188
189
190
191
192
193
194
195
196
197
let video = document.querySelector('video');
const status = document.querySelector('#status');
const volume = document.querySelector('#volume');
const muteButton = document.querySelector('#mute');
const quality = document.querySelector('#quality');
const fullscreenButton = document.querySelector('#fullscreen');
const toolbar = document.querySelector('.toolbar');
let port, sequence = 0, hls, generation = 0, playing = false, renewing = false, retries = 0;
let volumeLevel = Number(volume.value) / 100;
let lastAudibleVolume = volumeLevel || 1;
let lastLiveSeek = 0;
let controlsHideTimer, controlsHeld = false, keyboardControls = false;
const pending = new Map();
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
function request(type) {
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
  lastLiveSeek = 0;
  hls?.destroy(); hls = null;
  video.pause(); video.removeAttribute('src'); video.load();
  const fresh = video.cloneNode(false);
  video.replaceWith(fresh); video = fresh;
  bindVideo(fresh);
}
async function stop(label = '종료됨') {
  const current = ++generation;
  teardown();
  await request('stop').catch(() => {});
  if (current === generation) status.textContent = label;
}
async function start(isRenewal = false) {
  const current = ++generation;
  teardown();
  if (!isRenewal) retries = 0;
  status.textContent = isRenewal ? '재생 주소 갱신 중…' : '방송 연결 중…';
  try {
    const result = await request('start');
    if (current !== generation) return;
    if (!Hls.isSupported()) throw new Error('이 브라우저는 HLS 재생에 필요한 Media Source Extensions를 지원하지 않습니다.');
    const instance = hls = new Hls({ enableWorker: false, lowLatencyMode: true, maxLiveSyncPlaybackRate: 1.08,
      backBufferLength: 15, maxBufferLength: 12 });
    instance.on(Hls.Events.MANIFEST_PARSED, async (_event, data) => {
      if (current !== generation) return;
      quality.replaceChildren(new Option('자동 화질', '-1'), ...data.levels.map((level, index) => new Option(`${level.height || '?'}p`, String(index))));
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
      console.warn('Antigrid media error', data.type, data.details, data.response?.code || '', data.fatal);
      if (!data.fatal || current !== generation || renewing) return;
      if (data.type === Hls.ErrorTypes.NETWORK_ERROR && retries < 2) {
        retries++; renewing = true;
        void start(true).finally(() => { renewing = false; });
      } else void stop('재생 오류가 발생했습니다. 영상을 클릭해 다시 연결하세요.');

      https://chzzk.naver.com/live/feb20a676694b1163fed010da0848303
스택 추적
player.js:115 (익명의 함수)
vendor/hls.min.js:3 (o.emit)
vendor/hls.min.js:3 (t.emit)
vendor/hls.min.js:3 (t.trigger)
vendor/hls.min.js:3 (t.handleNetworkError)
vendor/hls.min.js:3 (onError)
vendor/hls.min.js:3 (r.readystatechange)
1
2
3
4
5
6
7
8
9
10
11
12
13
14
15
16
17
18
19
20
21
22
23
24
25
26
27
28
29
30
31
32
33
34
35
36
37
38
39
40
41
42
43
44
45
46
47
48
49
50
51
52
53
54
55
56
57
58
59
60
61
62
63
64
65
66
67
68
69
70
71
72
73
74
75
76
77
78
79
80
81
82
83
84
85
86
87
88
89
90
91
92
93
94
95
96
97
98
99
100
101
102
103
104
105
106
107
108
109
110
111
112
113
114
115
116
117
118
119
120
121
122
123
124
125
126
127
128
129
130
131
132
133
134
135
136
137
138
139
140
141
142
143
144
145
146
147
148
149
150
151
152
153
154
155
156
157
158
159
160
161
162
163
164
165
166
167
168
169
170
171
172
173
174
175
176
177
178
179
180
181
182
183
184
185
186
187
188
189
190
191
192
193
194
195
196
197
let video = document.querySelector('video');
const status = document.querySelector('#status');
const volume = document.querySelector('#volume');
const muteButton = document.querySelector('#mute');
const quality = document.querySelector('#quality');
const fullscreenButton = document.querySelector('#fullscreen');
const toolbar = document.querySelector('.toolbar');
let port, sequence = 0, hls, generation = 0, playing = false, renewing = false, retries = 0;
let volumeLevel = Number(volume.value) / 100;
let lastAudibleVolume = volumeLevel || 1;
let lastLiveSeek = 0;
let controlsHideTimer, controlsHeld = false, keyboardControls = false;
const pending = new Map();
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
function request(type) {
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
  lastLiveSeek = 0;
  hls?.destroy(); hls = null;
  video.pause(); video.removeAttribute('src'); video.load();
  const fresh = video.cloneNode(false);
  video.replaceWith(fresh); video = fresh;
  bindVideo(fresh);
}
async function stop(label = '종료됨') {
  const current = ++generation;
  teardown();
  await request('stop').catch(() => {});
  if (current === generation) status.textContent = label;
}
async function start(isRenewal = false) {
  const current = ++generation;
  teardown();
  if (!isRenewal) retries = 0;
  status.textContent = isRenewal ? '재생 주소 갱신 중…' : '방송 연결 중…';
  try {
    const result = await request('start');
    if (current !== generation) return;
    if (!Hls.isSupported()) throw new Error('이 브라우저는 HLS 재생에 필요한 Media Source Extensions를 지원하지 않습니다.');
    const instance = hls = new Hls({ enableWorker: false, lowLatencyMode: true, maxLiveSyncPlaybackRate: 1.08,
      backBufferLength: 15, maxBufferLength: 12 });
    instance.on(Hls.Events.MANIFEST_PARSED, async (_event, data) => {
      if (current !== generation) return;
      quality.replaceChildren(new Option('자동 화질', '-1'), ...data.levels.map((level, index) => new Option(`${level.height || '?'}p`, String(index))));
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
      console.warn('Antigrid media error', data.type, data.details, data.response?.code || '', data.fatal);
      if (!data.fatal || current !== generation || renewing) return;
      if (data.type === Hls.ErrorTypes.NETWORK_ERROR && retries < 2) {
        retries++; renewing = true;
        void start(true).finally(() => { renewing = false; });
      } else void stop('재생 오류가 발생했습니다. 영상을 클릭해 다시 연결하세요.');

      https://chzzk.naver.com/live/feb20a676694b1163fed010da0848303
스택 추적
player.js:115 (익명의 함수)
vendor/hls.min.js:3 (o.emit)
vendor/hls.min.js:3 (t.emit)
vendor/hls.min.js:3 (t.trigger)
vendor/hls.min.js:3 (t.handleNetworkError)
vendor/hls.min.js:3 (onTimeout)
vendor/hls.min.js:3 (t.loadtimeout)
1
2
3
4
5
6
7
8
9
10
11
12
13
14
15
16
17
18
19
20
21
22
23
24
25
26
27
28
29
30
31
32
33
34
35
36
37
38
39
40
41
42
43
44
45
46
47
48
49
50
51
52
53
54
55
56
57
58
59
60
61
62
63
64
65
66
67
68
69
70
71
72
73
74
75
76
77
78
79
80
81
82
83
84
85
86
87
88
89
90
91
92
93
94
95
96
97
98
99
100
101
102
103
104
105
106
107
108
109
110
111
112
113
114
115
116
117
118
119
120
121
122
123
124
125
126
127
128
129
130
131
132
133
134
135
136
137
138
139
140
141
142
143
144
145
146
147
148
149
150
151
152
153
154
155
156
157
158
159
160
161
162
163
164
165
166
167
168
169
170
171
172
173
174
175
176
177
178
179
180
181
182
183
184
185
186
187
188
189
190
191
192
193
194
195
196
197
let video = document.querySelector('video');
const status = document.querySelector('#status');
const volume = document.querySelector('#volume');
const muteButton = document.querySelector('#mute');
const quality = document.querySelector('#quality');
const fullscreenButton = document.querySelector('#fullscreen');
const toolbar = document.querySelector('.toolbar');
let port, sequence = 0, hls, generation = 0, playing = false, renewing = false, retries = 0;
let volumeLevel = Number(volume.value) / 100;
let lastAudibleVolume = volumeLevel || 1;
let lastLiveSeek = 0;
let controlsHideTimer, controlsHeld = false, keyboardControls = false;
const pending = new Map();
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
function request(type) {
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
  lastLiveSeek = 0;
  hls?.destroy(); hls = null;
  video.pause(); video.removeAttribute('src'); video.load();
  const fresh = video.cloneNode(false);
  video.replaceWith(fresh); video = fresh;
  bindVideo(fresh);
}
async function stop(label = '종료됨') {
  const current = ++generation;
  teardown();
  await request('stop').catch(() => {});
  if (current === generation) status.textContent = label;
}
async function start(isRenewal = false) {
  const current = ++generation;
  teardown();
  if (!isRenewal) retries = 0;
  status.textContent = isRenewal ? '재생 주소 갱신 중…' : '방송 연결 중…';
  try {
    const result = await request('start');
    if (current !== generation) return;
    if (!Hls.isSupported()) throw new Error('이 브라우저는 HLS 재생에 필요한 Media Source Extensions를 지원하지 않습니다.');
    const instance = hls = new Hls({ enableWorker: false, lowLatencyMode: true, maxLiveSyncPlaybackRate: 1.08,
      backBufferLength: 15, maxBufferLength: 12 });
    instance.on(Hls.Events.MANIFEST_PARSED, async (_event, data) => {
      if (current !== generation) return;
      quality.replaceChildren(new Option('자동 화질', '-1'), ...data.levels.map((level, index) => new Option(`${level.height || '?'}p`, String(index))));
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
      console.warn('Antigrid media error', data.type, data.details, data.response?.code || '', data.fatal);
      if (!data.fatal || current !== generation || renewing) return;
      if (data.type === Hls.ErrorTypes.NETWORK_ERROR && retries < 2) {
        retries++; renewing = true;
        void start(true).finally(() => { renewing = false; });
      } else void stop('재생 오류가 발생했습니다. 영상을 클릭해 다시 연결하세요.');

      https://chzzk.naver.com/live/feb20a676694b1163fed010da0848303
스택 추적
player.js:115 (익명의 함수)
vendor/hls.min.js:3 (o.emit)
vendor/hls.min.js:3 (t.emit)
vendor/hls.min.js:3 (t.trigger)
vendor/hls.min.js:3 (r.handleFragLoadError)
vendor/hls.min.js:3 (익명의 함수)
1
2
3
4
5
6
7
8
9
10
11
12
13
14
15
16
17
18
19
20
21
22
23
24
25
26
27
28
29
30
31
32
33
34
35
36
37
38
39
40
41
42
43
44
45
46
47
48
49
50
51
52
53
54
55
56
57
58
59
60
61
62
63
64
65
66
67
68
69
70
71
72
73
74
75
76
77
78
79
80
81
82
83
84
85
86
87
88
89
90
91
92
93
94
95
96
97
98
99
100
101
102
103
104
105
106
107
108
109
110
111
112
113
114
115
116
117
118
119
120
121
122
123
124
125
126
127
128
129
130
131
132
133
134
135
136
137
138
139
140
141
142
143
144
145
146
147
148
149
150
151
152
153
154
155
156
157
158
159
160
161
162
163
164
165
166
167
168
169
170
171
172
173
174
175
176
177
178
179
180
181
182
183
184
185
186
187
188
189
190
191
192
193
194
195
196
197
let video = document.querySelector('video');
const status = document.querySelector('#status');
const volume = document.querySelector('#volume');
const muteButton = document.querySelector('#mute');
const quality = document.querySelector('#quality');
const fullscreenButton = document.querySelector('#fullscreen');
const toolbar = document.querySelector('.toolbar');
let port, sequence = 0, hls, generation = 0, playing = false, renewing = false, retries = 0;
let volumeLevel = Number(volume.value) / 100;
let lastAudibleVolume = volumeLevel || 1;
let lastLiveSeek = 0;
let controlsHideTimer, controlsHeld = false, keyboardControls = false;
const pending = new Map();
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
function request(type) {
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
  lastLiveSeek = 0;
  hls?.destroy(); hls = null;
  video.pause(); video.removeAttribute('src'); video.load();
  const fresh = video.cloneNode(false);
  video.replaceWith(fresh); video = fresh;
  bindVideo(fresh);
}
async function stop(label = '종료됨') {
  const current = ++generation;
  teardown();
  await request('stop').catch(() => {});
  if (current === generation) status.textContent = label;
}
async function start(isRenewal = false) {
  const current = ++generation;
  teardown();
  if (!isRenewal) retries = 0;
  status.textContent = isRenewal ? '재생 주소 갱신 중…' : '방송 연결 중…';
  try {
    const result = await request('start');
    if (current !== generation) return;
    if (!Hls.isSupported()) throw new Error('이 브라우저는 HLS 재생에 필요한 Media Source Extensions를 지원하지 않습니다.');
    const instance = hls = new Hls({ enableWorker: false, lowLatencyMode: true, maxLiveSyncPlaybackRate: 1.08,
      backBufferLength: 15, maxBufferLength: 12 });
    instance.on(Hls.Events.MANIFEST_PARSED, async (_event, data) => {
      if (current !== generation) return;
      quality.replaceChildren(new Option('자동 화질', '-1'), ...data.levels.map((level, index) => new Option(`${level.height || '?'}p`, String(index))));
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
      console.warn('Antigrid media error', data.type, data.details, data.response?.code || '', data.fatal);
      if (!data.fatal || current !== generation || renewing) return;
      if (data.type === Hls.ErrorTypes.NETWORK_ERROR && retries < 2) {
        retries++; renewing = true;
        void start(true).finally(() => { renewing = false; });
      } else void stop('재생 오류가 발생했습니다. 영상을 클릭해 다시 연결하세요.');


      