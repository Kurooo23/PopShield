(() => {
  'use strict';

  if (window.__popShieldMediaInstalled) return;
  window.__popShieldMediaInstalled = true;

  const host = (window.location.hostname || '').toLowerCase();
  const isYouTube = /(^|\.)youtube\.com$|(^|\.)youtube-nocookie\.com$/i.test(host);
  const isSpotify = host === 'open.spotify.com' || host.endsWith('.spotify.com');

  if (!isYouTube && !isSpotify) return;

  const YT_AD_KEYS = [
    'adPlacements',
    'playerAds',
    'adSlots',
    'adBreakHeartbeatParams',
    'adBreaks',
    'adBreakParams'
  ];

  const YT_AD_RENDERERS = new Set([
    'adSlotRenderer',
    'inFeedAdLayoutRenderer',
    'statementBannerRenderer',
    'bannerPromoRenderer',
    'promotedSparklesWebRenderer',
    'promotedSparklesTextSearchRenderer',
    'promotedVideoRenderer',
    'compactPromotedVideoRenderer',
    'displayAdRenderer',
    'actionCompanionAdRenderer',
    'companionAdRenderer',
    'instreamVideoAdRenderer',
    'brandVideoShelfRenderer',
    'playerLegacyDesktopWatchAdsRenderer'
  ]);

  const YT_SKIP_SELECTORS = [
    '.ytp-skip-ad-button',
    '.ytp-ad-skip-button',
    '.ytp-ad-skip-button-modern',
    '.ytp-skip-ad-button-slot button',
    '.ytp-ad-skip-button-container button',
    '[id^="skip-button"] button',
    'button[id^="skip-button"]',
    '.videoAdUiSkipButton',
    '.ytp-ad-module button[aria-label*="skip" i]',
    '.ytp-ad-module button[aria-label*="lewati" i]'
  ].join(', ');

  const YT_SKIP_TEXT_RE = /^(skip|skip ad|skip ads|lewati|lewati iklan)$/i;

  function getConfig() {
    const raw = document.documentElement?.dataset?.psConfig;
    if (!raw) {
      return { active: true, blockMediaAds: true };
    }
    try {
      const parsed = JSON.parse(raw);
      return {
        active: parsed.active !== false,
        blockMediaAds: parsed.blockMediaAds !== false
      };
    } catch {
      return { active: true, blockMediaAds: true };
    }
  }

  function isEnabled() {
    const cfg = getConfig();
    return Boolean(cfg.active) && Boolean(cfg.blockMediaAds);
  }

  let lastReportTs = 0;
  function emitMediaBlock(detail) {
    const now = Date.now();
    if (now - lastReportTs < 1200) return;
    lastReportTs = now;
    try {
      window.dispatchEvent(new CustomEvent('popShield:blocked', {
        detail: { kind: 'overlay', detail }
      }));
    } catch {
      // Ignore cross-realm dispatch issues
    }
  }

  function hasYtAdRendererKey(obj) {
    if (!obj || typeof obj !== 'object') return false;
    for (const key of YT_AD_RENDERERS) {
      if (key in obj) return true;
    }
    return false;
  }

  function pruneYouTubeObject(root, depth = 0, budget = { left: 2500 }) {
    if (!root || typeof root !== 'object' || depth > 14 || budget.left <= 0) {
      return 0;
    }
    budget.left -= 1;
    let removed = 0;

    if (Array.isArray(root)) {
      for (let i = root.length - 1; i >= 0; i--) {
        const item = root[i];
        if (hasYtAdRendererKey(item)) {
          root.splice(i, 1);
          removed += 1;
        } else if (item && typeof item === 'object') {
          removed += pruneYouTubeObject(item, depth + 1, budget);
        }
      }
      return removed;
    }

    const looksLikePlayer = (
      'videoDetails' in root ||
      'streamingData' in root ||
      'playabilityStatus' in root ||
      'adPlacements' in root ||
      'adSlots' in root ||
      'playerAds' in root ||
      'adBreakHeartbeatParams' in root ||
      'adBreaks' in root ||
      'adBreakParams' in root
    );

    if (looksLikePlayer) {
      for (const key of YT_AD_KEYS) {
        if (key in root) {
          if (Array.isArray(root[key])) {
            if (root[key].length > 0) removed += root[key].length;
            root[key] = [];
          } else if (root[key] != null) {
            delete root[key];
            removed += 1;
          }
        }
      }
    }

    if (depth <= 11) {
      for (const key of [
        'playerResponse', 'response', 'contents', 'twoColumnBrowseResultsRenderer',
        'twoColumnSearchResultsRenderer', 'twoColumnWatchNextResults',
        'richGridRenderer', 'sectionListRenderer', 'itemSectionRenderer',
        'primaryContents', 'secondaryResults', 'results', 'tabs', 'tabRenderer',
        'content', 'secondary', 'engagementPanels', 'playerOverlays',
        'frameworkUpdates', 'entityBatchUpdate', 'mutations', 'payload',
        'auxiliaryUi', 'onResponseReceivedActions', 'onResponseReceivedEndpoints',
        'appendContinuationItemsAction', 'continuationItems'
      ]) {
        if (key in root && root[key] && typeof root[key] === 'object') {
          removed += pruneYouTubeObject(root[key], depth + 1, budget);
        }
      }
    }

    return removed;
  }

  function shouldInspectYtPayload(data) {
    if (!data || typeof data !== 'object') return false;
    if (Array.isArray(data)) {
      if (data.length === 0 || data.length > 25) return false;
      return data.some((item) => shouldInspectYtPayload(item));
    }
    return (
      'adPlacements' in data ||
      'playerAds' in data ||
      'adSlots' in data ||
      'adBreakHeartbeatParams' in data ||
      'adBreaks' in data ||
      'adBreakParams' in data ||
      'videoDetails' in data ||
      'playerResponse' in data ||
      'response' in data ||
      'contents' in data ||
      'onResponseReceivedActions' in data ||
      'onResponseReceivedEndpoints' in data
    );
  }

  function installYouTubeShield() {
    // Signal ad status OK immediately so YouTube doesn't enter fallback/anti-adblock mode
    try {
      window.google_ad_status = 1;
    } catch {}

    // 1. Prune SSR ytInitialPlayerResponse & ytInitialData assignments
    for (const globalKey of ['ytInitialPlayerResponse', 'ytInitialData']) {
      try {
        let currentVal = window[globalKey];
        if (isEnabled() && currentVal && typeof currentVal === 'object') {
          const count = pruneYouTubeObject(currentVal);
          if (count > 0) emitMediaBlock(`YouTube ${globalKey} ad data dibersihkan`);
        }
        Object.defineProperty(window, globalKey, {
          configurable: true,
          enumerable: true,
          get() {
            return currentVal;
          },
          set(nextVal) {
            if (isEnabled() && nextVal && typeof nextVal === 'object') {
              const count = pruneYouTubeObject(nextVal);
              if (count > 0) emitMediaBlock(`YouTube ${globalKey} ad data dibersihkan`);
            }
            currentVal = nextVal;
          }
        });
      } catch {
        // Ignore if global property is non-configurable
      }
    }

    // 2. Prune JSON.parse outputs containing YouTube player ad payloads (objects & arrays)
    const nativeJsonParse = JSON.parse;
    JSON.parse = function popShieldJsonParse(text, reviver) {
      const parsed = nativeJsonParse.call(this, text, reviver);
      if (isEnabled() && shouldInspectYtPayload(parsed)) {
        const count = pruneYouTubeObject(parsed);
        if (count > 0) emitMediaBlock('YouTube player ad response dibersihkan');
      }
      return parsed;
    };

    // 2b. Neutralize /youtubei/v1/player/ad_break fetches cleanly with empty 200 JSON
    if (typeof window.fetch === 'function') {
      const nativeFetch = window.fetch;
      window.fetch = function popShieldFetch(input, init) {
        if (isEnabled()) {
          const url = typeof input === 'string' ? input : (input?.url || '');
          if (/\/youtubei\/v1\/player\/ad_break\b/i.test(url)) {
            emitMediaBlock('YouTube ad_break dinetralkan');
            return Promise.resolve(new Response('{}', {
              status: 200,
              headers: { 'Content-Type': 'application/json' }
            }));
          }
        }
        return nativeFetch.apply(this, arguments);
      };
    }

    // 3. Prune fetch Response.prototype.json() outputs containing YouTube player ads (objects & arrays)
    if (window.Response && typeof window.Response.prototype.json === 'function') {
      const nativeResJson = window.Response.prototype.json;
      window.Response.prototype.json = function popShieldResponseJson() {
        return nativeResJson.call(this).then((data) => {
          if (isEnabled() && shouldInspectYtPayload(data)) {
            const count = pruneYouTubeObject(data);
            if (count > 0) emitMediaBlock('YouTube API ad response dibersihkan');
          }
          return data;
        });
      };
    }

    // 3b. Prune XMLHttpRequest JSON responses for YouTube /youtubei/v1/ endpoints
    if (window.XMLHttpRequest && window.XMLHttpRequest.prototype) {
      const xhrProto = window.XMLHttpRequest.prototype;
      const textDesc = Object.getOwnPropertyDescriptor(xhrProto, 'responseText');
      if (textDesc && typeof textDesc.get === 'function') {
        Object.defineProperty(xhrProto, 'responseText', {
          configurable: true,
          enumerable: textDesc.enumerable,
          get() {
            const raw = textDesc.get.call(this);
            if (!isEnabled() || typeof raw !== 'string') return raw;
            const url = this.responseURL || '';
            if (!/\/youtubei\/v1\/(player|next|browse|search|get_watch|reel)/i.test(url)) return raw;
            if (!/"(adPlacements|playerAds|adSlots|adBreakHeartbeatParams|adBreaks|adSlotRenderer)"/.test(raw)) return raw;
            try {
              const parsed = nativeJsonParse(raw);
              const count = pruneYouTubeObject(parsed);
              if (count > 0) emitMediaBlock('YouTube XHR ad response dibersihkan');
              return JSON.stringify(parsed);
            } catch {
              return raw;
            }
          }
        });
      }
      const resDesc = Object.getOwnPropertyDescriptor(xhrProto, 'response');
      if (resDesc && typeof resDesc.get === 'function') {
        Object.defineProperty(xhrProto, 'response', {
          configurable: true,
          enumerable: resDesc.enumerable,
          get() {
            const val = resDesc.get.call(this);
            if (!isEnabled() || !val) return val;
            const url = this.responseURL || '';
            if (!/\/youtubei\/v1\/(player|next|browse|search|get_watch|reel)/i.test(url)) return val;
            if (typeof val === 'object' && this.responseType === 'json') {
              const count = pruneYouTubeObject(val);
              if (count > 0) emitMediaBlock('YouTube XHR JSON ad response dibersihkan');
            }
            return val;
          }
        });
      }
    }

    // 4. Fallback ad guard: skip, mute, fast-forward, and one-shot recover stubborn ads
    let adActive = false;
    let adStartedAt = 0;
    let adSkipAttempts = 0;
    let savedMuted = false;
    let savedRate = 1;
    let lastMainVideoTime = 0;
    let lastMainVideoId = '';
    const lastRecoveryByVideo = new Map();

    function getCurrentWatchVideoId() {
      try {
        const u = new URL(window.location.href);
        if (u.pathname === '/watch') {
          return u.searchParams.get('v') || '';
        }
      } catch {}
      return '';
    }

    function isVisibleElement(el) {
      if (!el) return false;
      if (typeof el.getBoundingClientRect === 'function') {
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      }
      return el.offsetParent !== null;
    }

    function clickSkipSmart(el, attempt) {
      if (!el) return;
      if (attempt === 0 && typeof el.click === 'function') {
        el.click();
        return;
      }
      const EventCtor = window.PointerEvent || window.MouseEvent;
      for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
        try {
          el.dispatchEvent(new EventCtor(type, { bubbles: true, cancelable: true, view: window }));
        } catch {}
      }
      if (typeof el.click === 'function') el.click();
    }

    function findSkipButton(player) {
      const bySel = document.querySelector(YT_SKIP_SELECTORS);
      if (bySel && isVisibleElement(bySel)) return bySel;
      const scope = player.querySelector('.ytp-ad-module') || player;
      const buttons = scope.querySelectorAll('button');
      for (const btn of buttons) {
        if (!isVisibleElement(btn)) continue;
        const label = (btn.getAttribute('aria-label') || '').trim();
        const text = (btn.textContent || '').trim();
        if (YT_SKIP_TEXT_RE.test(text) || /\b(skip ad|lewati iklan)\b/i.test(label)) {
          return btn;
        }
      }
      return null;
    }

    function tickYouTubePlayer() {
      const player = document.getElementById('movie_player') || document.querySelector('.html5-video-player');
      if (!player) return;

      const video = player.querySelector('video');
      if (!isEnabled()) {
        if (adActive && video) {
          try {
            video.muted = savedMuted;
            video.playbackRate = savedRate;
          } catch {}
          adActive = false;
          adStartedAt = 0;
          adSkipAttempts = 0;
        }
        return;
      }

      // Prune inline ytplayer fallback payloads and live playerResponse in-place
      try {
        const rawResp = window.ytplayer?.config?.args?.raw_player_response;
        if (rawResp && typeof rawResp === 'object') pruneYouTubeObject(rawResp);
        const bootResp = window.ytplayer?.bootstrapPlayerResponse;
        if (bootResp && typeof bootResp === 'object') pruneYouTubeObject(bootResp);
        const livePr = typeof player.getPlayerResponse === 'function' ? player.getPlayerResponse() : null;
        if (livePr && typeof livePr === 'object') pruneYouTubeObject(livePr);
      } catch {}

      const overlayEl = player.querySelector(
        '.ytp-ad-player-overlay-layout, .ytp-ad-survey-player-overlay, .ytp-visit-advertiser-link'
      );
      const hasVisibleAdOverlay = Boolean(overlayEl && isVisibleElement(overlayEl));
      let adStateVal = -1;
      try {
        if (typeof player.getAdState === 'function') adStateVal = player.getAdState();
      } catch {}
      const isAdClassActive =
        player.classList.contains('ad-showing') ||
        player.classList.contains('ad-interrupting') ||
        adStateVal === 1;
      const isAdShowing = isAdClassActive || hasVisibleAdOverlay;

      const watchId = getCurrentWatchVideoId();
      if (!isAdShowing && video && Number.isFinite(video.duration) && video.duration > 0) {
        if (watchId) {
          if (watchId !== lastMainVideoId) {
            lastMainVideoId = watchId;
            lastMainVideoTime = 0;
          }
          if (Number.isFinite(video.currentTime) && video.currentTime >= 0) {
            lastMainVideoTime = video.currentTime;
          }
        }
      }

      // Click visible skip buttons immediately (works on video ads & static/end-card ads)
      const skipBtn = isAdShowing ? findSkipButton(player) : null;
      if (skipBtn && isVisibleElement(skipBtn)) {
        try {
          clickSkipSmart(skipBtn, adSkipAttempts);
          adSkipAttempts += 1;
          emitMediaBlock('Tombol lewati iklan YouTube ditekan');
        } catch {}
      }

      // Close overlay banners inside player
      const closeOverlayBtn = document.querySelector('.ytp-ad-overlay-close-button');
      if (closeOverlayBtn && isVisibleElement(closeOverlayBtn)) {
        try {
          clickSkipSmart(closeOverlayBtn, 0);
        } catch {}
      }

      if (isAdShowing && video) {
        if (!adActive) {
          savedMuted = video.muted;
          savedRate = (Number.isFinite(video.playbackRate) && video.playbackRate > 0 && video.playbackRate <= 4)
            ? video.playbackRate
            : 1;
          adActive = true;
          adStartedAt = Date.now();
          adSkipAttempts = 0;
          emitMediaBlock('Iklan video YouTube dipercepat & dibisukan');
        }
        try {
          if (!video.muted) video.muted = true;
          if (isAdClassActive) {
            video.playbackRate = 16;
            if (Number.isFinite(video.duration) && video.duration > 0 && video.currentTime < video.duration) {
              video.currentTime = video.duration;
              if (video.paused && typeof video.play === 'function') {
                video.play().catch(() => {});
              }
            }
          }
        } catch {}

        // If YouTube blocks synthetic skip clicks (isTrusted gate) and ad card stays stuck >= 1.2s,
        // reload the main video in-place once (max once per 30s per videoId) with clean pruned payload.
        if (
          watchId &&
          Date.now() - adStartedAt >= 1200 &&
          typeof player.loadVideoById === 'function'
        ) {
          const lastRec = lastRecoveryByVideo.get(watchId) || 0;
          if (Date.now() - lastRec >= 30000) {
            lastRecoveryByVideo.set(watchId, Date.now());
            const resumeAt = (watchId === lastMainVideoId) ? Math.max(0, Math.floor(lastMainVideoTime)) : 0;
            try {
              video.muted = savedMuted;
              video.playbackRate = savedRate;
              adActive = false;
              adStartedAt = 0;
              adSkipAttempts = 0;
              player.loadVideoById(watchId, resumeAt);
              emitMediaBlock('Iklan YouTube dilewati lewat pemulihan pemutar');
            } catch {}
          }
        }
      } else if (adActive && video) {
        try {
          video.muted = savedMuted;
          video.playbackRate = savedRate;
        } catch {}
        adActive = false;
        adStartedAt = 0;
        adSkipAttempts = 0;
      }
    }

    const startObserver = () => {
      tickYouTubePlayer();
      const target = document.documentElement || document.body;
      if (target) {
        const obs = new MutationObserver(() => tickYouTubePlayer());
        obs.observe(target, { attributes: true, attributeFilter: ['class'], subtree: true, childList: true });
      }
      window.setInterval(tickYouTubePlayer, 350);
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', startObserver, { once: true });
    } else {
      startObserver();
    }
  }

  function installSpotifyShield() {
    let adActive = false;
    let savedMuted = false;
    const savedMediaState = new WeakMap();

    // Track HTMLMediaElement instances created by Spotify Web Player
    const mediaElements = new Set();
    const nativeCreateElement = document.createElement.bind(document);
    document.createElement = function popShieldCreateElement(tagName, options) {
      const el = nativeCreateElement(tagName, options);
      if (typeof tagName === 'string' && /^(audio|video)$/i.test(tagName)) {
        mediaElements.add(el);
      }
      return el;
    };

    function detectSpotifyAd() {
      if (document.querySelector('[data-testid="context-item-info-ad-subtitle"], [data-testid="ad-slot"] audio')) {
        return true;
      }
      const nowPlaying = document.querySelector('[data-testid="now-playing-widget"]');
      if (nowPlaying) {
        const aria = (nowPlaying.getAttribute('aria-label') || '').trim();
        if (/\b(advertisement|iklan)\b/i.test(aria)) return true;
        const subtitle = nowPlaying.querySelector('[data-testid="context-item-info-subtitles"], [data-testid="context-item-info-ad-subtitle"]');
        if (subtitle && /^(advertisement|iklan|sponsored|bersponsor)$/i.test((subtitle.textContent || '').trim())) {
          return true;
        }
      }
      const title = (document.title || '').trim();
      if (/^(advertisement|spotify\s*[•·\-–]\s*advertisement)$/i.test(title)) {
        return true;
      }
      return false;
    }

    function getActiveMedia() {
      const list = new Set(mediaElements);
      for (const el of document.querySelectorAll('audio, video')) {
        list.add(el);
      }
      return list;
    }

    function tickSpotifyPlayer() {
      const allMedia = getActiveMedia();
      if (!isEnabled()) {
        if (adActive) {
          for (const m of allMedia) {
            const prev = savedMediaState.get(m);
            try {
              m.muted = prev ? prev.muted : savedMuted;
              m.playbackRate = prev ? prev.rate : 1;
            } catch {}
          }
          adActive = false;
        }
        return;
      }

      const isAd = detectSpotifyAd();
      if (isAd) {
        if (!adActive) {
          adActive = true;
          emitMediaBlock('Iklan audio Spotify dibisukan & dipercepat');
          for (const m of allMedia) {
            savedMediaState.set(m, {
              muted: m.muted,
              rate: (Number.isFinite(m.playbackRate) && m.playbackRate > 0 && m.playbackRate <= 4) ? m.playbackRate : 1
            });
            savedMuted = m.muted;
          }
        }
        for (const m of allMedia) {
          try {
            if (!m.muted) m.muted = true;
            m.playbackRate = 16;
            if (Number.isFinite(m.duration) && m.duration > 0 && m.duration <= 65 && m.currentTime < m.duration - 0.25) {
              m.currentTime = Math.max(0, m.duration - 0.1);
            }
          } catch {}
        }
      } else if (adActive) {
        for (const m of allMedia) {
          const prev = savedMediaState.get(m);
          try {
            m.muted = prev ? prev.muted : savedMuted;
            m.playbackRate = prev ? prev.rate : 1;
          } catch {}
        }
        adActive = false;
      }
    }

    const startObserver = () => {
      tickSpotifyPlayer();
      window.setInterval(tickSpotifyPlayer, 400);
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', startObserver, { once: true });
    } else {
      startObserver();
    }
  }

  if (isYouTube) {
    installYouTubeShield();
  } else if (isSpotify) {
    installSpotifyShield();
  }
})();
