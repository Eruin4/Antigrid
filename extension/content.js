(() => {
  let frame, channel, showSiteAccess;
  const liveChannel = () => location.pathname.match(/^\/live\/([a-f0-9]{32})\/?$/)?.[1];

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id || !channel || message.channel !== channel || channel !== liveChannel()) return;
    if (message.type === 'show-site-access') {
      showSiteAccess = true;
      frame?.remove();
      return;
    }
    if (message.type !== 'read-signed-in-live-detail') return;
    const requestedChannel = channel;
    void (async () => {
      try {
        const response = await fetch(`https://api.chzzk.naver.com/service/v2/channels/${requestedChannel}/live-detail`, {
          credentials: 'include', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10000)
        });
        const { code, content } = response.ok ? await response.json() : {};
        if (requestedChannel !== liveChannel()) { reply(null); return; }
        reply({ status: response.status, code, content: content && {
          status: content.status, adult: content.adult, userAdultStatus: content.userAdultStatus,
          livePlaybackJson: content.livePlaybackJson, liveTitle: content.liveTitle
        } });
      } catch { reply(null); }
    })();
    return true;
  });

  function update() {
    const next = liveChannel();
    if (next !== channel) {
      frame?.remove(); frame = null; channel = next; showSiteAccess = false;
      chrome.runtime.sendMessage({ type: 'navigated' }).catch(() => {});
    }
    if (showSiteAccess) return;
    if (channel) {
      const message = [...document.querySelectorAll('p')].find(p => p.textContent.includes('이 브라우저는 고화질 라이브를 감상할 수 없습니다.'));
      if (message) {
        let container = message.parentElement;
        for (let i = 0; container && i < 4; i++, container = container.parentElement) {
          const confirm = [...container.querySelectorAll('button')].find(b => b.textContent.trim() === '확인');
          if (confirm) { confirm.click(); break; }
        }
      }
    }
    if (!channel || frame?.isConnected) return;
    // Observed on CHZZK 2026-09-26; use its player component, not the whole page.
    const host = document.querySelector('[class^="_player_"]');
    if (!host) return;
    frame = document.createElement('iframe');
    frame.src = chrome.runtime.getURL(`player.html#${channel}`);
    frame.title = 'Antigrid 라이브 플레이어';
    frame.allow = 'autoplay; fullscreen';
    frame.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:0;z-index:10;background:#0d1117';
    host.style.position = 'relative';
    host.append(frame);
  }
  new MutationObserver(update).observe(document, { subtree: true, childList: true });
  setInterval(update, 1000);
  update();
})();
