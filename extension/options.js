import { RELAY_ORIGIN } from './relay-endpoint.js';

const status = document.querySelector('#status');
document.querySelector('#config').onchange = async event => {
  try {
    const file = event.target.files[0];
    if (!file || file.size > 4096) throw new Error('설정 파일을 확인하세요.');
    const config = JSON.parse(await file.text());
    const result = await chrome.runtime.sendMessage({ type: 'save', token: config.apiToken });
    status.textContent = result.ok ? '설정을 불러왔습니다.' : result.error;
  } catch { status.textContent = '설정 파일을 읽을 수 없습니다.'; }
  event.target.value = '';
};
document.querySelector('form').onsubmit = async event => {
  event.preventDefault();
  const input = document.querySelector('#token');
  const result = await chrome.runtime.sendMessage({ type: 'save', token: input.value.trim() });
  input.value = '';
  status.textContent = result.ok ? '저장했습니다.' : result.error;
};
document.querySelector('#check').onclick = async () => {
  status.textContent = '연결 확인 중…';
  // Check the HTTPS relay from a foreground extension page before asking the worker.
  try { await fetch(`${RELAY_ORIGIN}/`, { cache: 'no-store', signal: AbortSignal.timeout(5000) }); }
  catch { /* The authenticated check below reports the actual connection result. */ }
  const result = await chrome.runtime.sendMessage({ type: 'status' });
  status.textContent = result.ok ? `연결됨 · 활성 세션 ${result.result.active_sessions}개 · 업스트림 요청 ${result.result.active_upstream_requests}개` : result.error;
};
