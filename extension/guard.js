(() => {
  // Runs before page scripts. The extension iframe has a separate JS world and origin.
  const live = () => /^\/live\/[a-f0-9]{32}\/?$/.test(location.pathname);
  const playbackRequest = value => {
    try {
      const u = new URL(value, location.href);
      return u.hostname === 'api.chzzk.naver.com' && /\/channels\/[a-f0-9]{32}\/(live-detail|live-playback-json)$/.test(u.pathname);
    } catch { return false; }
  };
  const strip = value => {
    if (!value?.content) return value;
    const content = { ...value.content };
    for (const key of ['livePlaybackJson', 'playbackJson']) if (key in content) content[key] = null;
    return { ...value, content };
  };
  const originalFetch = window.fetch;
  window.fetch = async function(input, init) {
    const response = await originalFetch.call(this, input, init);
    if (!live() || !playbackRequest(input?.url || String(input))) return response;
    const data = strip(await response.clone().json());
    const headers = new Headers(response.headers);
    headers.delete('content-length'); headers.delete('content-encoding');
    return new Response(JSON.stringify(data), { status: response.status, statusText: response.statusText, headers });
  };
  const proto = XMLHttpRequest.prototype;
  for (const property of ['response', 'responseText']) {
    const descriptor = Object.getOwnPropertyDescriptor(proto, property);
    Object.defineProperty(proto, property, { ...descriptor, get() {
      const value = descriptor.get.call(this);
      if (!live() || !playbackRequest(this.responseURL) || !value) return value;
      try { return typeof value === 'string' ? JSON.stringify(strip(JSON.parse(value))) : strip(value); }
      catch { return value; }
    } });
  }
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function(...args) {
    if (live()) { this.pause(); this.removeAttribute('src'); this.load(); return Promise.reject(new DOMException('Antigrid controls live playback', 'NotAllowedError')); }
    return play.apply(this, args);
  };
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection']) {
    if (window[name]) window[name] = new Proxy(window[name], { construct(target, args) {
      if (live()) throw new DOMException('Antigrid blocks original peer connections', 'NotAllowedError');
      return Reflect.construct(target, args);
    } });
  }
})();
