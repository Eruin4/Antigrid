import { ChannelAccessError, channelFromUrl, resolveChannel } from './chzzk.js';
import { RELAY_ORIGIN } from './relay-endpoint.js';

const owners = new Map();
const ready = (async () => {
  await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  await chrome.storage.session.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  const saved = await chrome.storage.session.get(null);
  for (const [key, value] of Object.entries(saved)) if (key.startsWith('session:')) {
    await removeSession(value).catch(() => {});
  }
})();

async function control(path, method = 'GET', body) {
  const { apiToken } = await chrome.storage.local.get('apiToken');
  if (!apiToken) throw new Error('확장 설정에서 릴레이 API 토큰을 입력하세요.');
  let response;
  try {
    response = await fetch(`${RELAY_ORIGIN}${path}`, { method, credentials: 'omit', cache: 'no-store',
      headers: { Authorization: `Bearer ${apiToken}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10000) });
  } catch { throw new Error('릴레이에 연결할 수 없습니다. PC와 서버의 LAN 연결 및 릴레이 실행 상태를 확인하세요.'); }
  if (method === 'DELETE' && response.status === 404) return;
  if (!response.ok) throw new Error(`릴레이 응답 오류 (${response.status})`);
  return response.status === 204 ? undefined : response.json();
}

async function removeSession(record) {
  if (!record?.id) return;
  await control(`/api/session/${record.id}`, 'DELETE');
  await chrome.storage.session.remove(`session:${record.id}`);
}

async function stop(owner) {
  owner.generation++;
  const record = owner.session;
  owner.session = null;
  if (record) await removeSession(record).catch(() => {});
}

async function start(owner) {
  const generation = ++owner.generation;
  const previous = owner.session;
  owner.session = null;
  if (previous) await removeSession(previous).catch(() => {});
  if (owner.closed || owner.generation !== generation) throw new Error('재생 요청이 취소되었습니다.');
  const tab = await chrome.tabs.get(owner.tabId);
  if (channelFromUrl(tab.url) !== owner.channel) throw new Error('현재 라이브 페이지와 채널이 일치하지 않습니다.');
  let resolved;
  try {
    resolved = await resolveChannel(owner.channel, fetch, async channel => {
      const detail = await chrome.tabs.sendMessage(owner.tabId,
        { type: 'read-signed-in-live-detail', channel }, { frameId: 0 });
      if (!detail) throw new Error('치지직 로그인 상태를 확인하지 못했습니다. 방송 페이지를 새로고침하세요.');
      return detail;
    });
  } catch (error) {
    if (error instanceof ChannelAccessError && !owner.closed && owner.generation === generation) {
      void chrome.tabs.sendMessage(owner.tabId, { type: 'show-site-access', channel: owner.channel }, { frameId: 0 }).catch(() => {});
    }
    throw error;
  }
  if (owner.closed || owner.generation !== generation) throw new Error('재생 요청이 취소되었습니다.');
  const result = await control('/api/session', 'POST', { upstream_url: resolved.upstreamUrl });
  if (!/^[A-Za-z0-9_-]+$/.test(result.session_id)) throw new Error('잘못된 릴레이 응답입니다.');
  const record = { id: result.session_id, tabId: owner.tabId };
  await chrome.storage.session.set({ [`session:${record.id}`]: record });
  if (owner.closed || owner.generation !== generation) { await removeSession(record); throw new Error('재생 요청이 취소되었습니다.'); }
  owner.session = record;
  // Never trust a server-provided arbitrary URL or expose the control token to a page.
  return { playbackUrl: `${RELAY_ORIGIN}/session/${record.id}/master.m3u8`, title: resolved.title };
}

chrome.runtime.onConnect.addListener(port => {
  if (port.name !== 'player' || port.sender?.id !== chrome.runtime.id ||
      port.sender.url?.split('#')[0] !== chrome.runtime.getURL('player.html') || !port.sender.tab) { port.disconnect(); return; }
  const channel = port.sender.url.split('#')[1];
  if (!/^[a-f0-9]{32}$/.test(channel)) { port.disconnect(); return; }
  const owner = { tabId: port.sender.tab.id, channel, generation: 0, session: null, closed: false };
  const previous = owners.get(owner.tabId);
  if (previous) { previous.closed = true; void stop(previous); }
  owners.set(owner.tabId, owner);
  port.onDisconnect.addListener(() => {
    owner.closed = true;
    if (owners.get(owner.tabId) === owner) owners.delete(owner.tabId);
    void stop(owner);
  });
  port.onMessage.addListener(message => {
    void (async () => {
      await ready;
      if (owner.closed) return;
      try {
        let result;
        if (message.type === 'start') result = await start(owner);
        else if (message.type === 'stop') await stop(owner);
        else if (message.type === 'heartbeat') result = { active: !!owner.session };
        else throw new Error('지원하지 않는 요청입니다.');
        if (!owner.closed) port.postMessage({ requestId: message.requestId, ok: true, result });
      } catch (error) {
        if (!owner.closed) port.postMessage({ requestId: message.requestId, ok: false, error: error.message });
      }
    })();
  });
});

chrome.tabs.onRemoved.addListener(tabId => { const owner = owners.get(tabId); if (owner) { owner.closed = true; owners.delete(tabId); void stop(owner); } });
chrome.tabs.onUpdated.addListener((tabId, change) => {
  const owner = owners.get(tabId);
  if (owner && (change.status === 'loading' || (change.url && channelFromUrl(change.url) !== owner.channel))) void stop(owner);
});
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return;
  if (message.type === 'navigated' && sender.tab && sender.frameId === 0) {
    const owner = owners.get(sender.tab.id);
    if (owner && channelFromUrl(sender.url) !== owner.channel) void stop(owner);
    return;
  }
  if (sender.url !== chrome.runtime.getURL('options.html')) return;
  void (async () => {
    await ready;
    try {
      if (message.type === 'save') {
        if (typeof message.token !== 'string' || message.token.length < 24 || message.token.length > 512 || /\s/.test(message.token)) throw new Error('24자 이상의 공백 없는 토큰을 입력하세요.');
        for (const owner of owners.values()) await stop(owner);
        await chrome.storage.local.set({ apiToken: message.token });
        reply({ ok: true });
      } else if (message.type === 'status') reply({ ok: true, result: await control('/debug/status') });
      else reply({ ok: false, error: '지원하지 않는 요청입니다.' });
    } catch (error) { reply({ ok: false, error: error.message }); }
  })();
  return true;
});
chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());
chrome.alarms.create('cleanup', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(() => { void (async () => {
  await ready;
  const active = new Set([...owners.values()].map(o => o.session?.id));
  const saved = await chrome.storage.session.get(null);
  for (const [key, record] of Object.entries(saved)) if (key.startsWith('session:') && !active.has(record.id)) await removeSession(record).catch(() => {});
})(); });
