(() => {
  'use strict';

  if (window.__popShieldContentInstalled) return;
  window.__popShieldContentInstalled = true;

  const api = globalThis.browser ?? globalThis.chrome;
  const hostname = (window.location.hostname || '').toLowerCase();
  const isTopFrame = window.top === window.self;

  const DEFAULT_SETTINGS = {
    enabled: true,
    blockTabs: true,
    blockOverlays: true,
    blockMediaAds: true,
    singleTabMode: false,
    allowAuthPopups: true,
    whitelist: [],
    customSelectors: {}
  };

  const isYouTubeHost = /(^|\.)(youtube\.com|youtube-nocookie\.com)$/i.test(hostname);
  const isSpotifyHost = hostname === 'open.spotify.com' || hostname.endsWith('.spotify.com');
  const isRedditHost = /(^|\.)reddit\.com$/i.test(hostname);
  const isXHost = /(^|\.)(x\.com|twitter\.com)$/i.test(hostname);
  const isFacebookHost = /(^|\.)facebook\.com$/i.test(hostname);
  const isInstagramHost = /(^|\.)instagram\.com$/i.test(hostname);
  const isLinkedInHost = /(^|\.)linkedin\.com$/i.test(hostname);
  const isMajorAppHost = (
    isYouTubeHost ||
    isSpotifyHost ||
    isRedditHost ||
    isXHost ||
    isFacebookHost ||
    isInstagramHost ||
    isLinkedInHost ||
    /(^|\.)(google\.com|github\.com|microsoft\.com|apple\.com|discord\.com|notion\.so|figma\.com|slack\.com)$/i.test(hostname)
  );
  const SPONSORED_LABEL_RE = /^(ad|ads|promoted|sponsored|iklan|bersponsor|dipromosikan)$/i;

  const GENERIC_COSMETIC_CSS = [
    '[data-ps-sponsored="1"]',
    'ins.adsbygoogle',
    '.adsbygoogle',
    'div[id^="google_ads_iframe"]',
    'div[id^="div-gpt-ad"]',
    'iframe[id^="google_ads_"]',
    'iframe[src*="doubleclick.net"]',
    'iframe[src*="googlesyndication.com"]',
    'amp-ad',
    'amp-embed[type="taboola"]',
    '.taboola-widget',
    '#taboola-below-article-thumbnails',
    '.OUTBRAIN',
    '[data-widget-id^="outbrain"]',
    '[id^="mgid-"]',
    '.mgbox',
    '.mgid-widget',
    '[data-ad-unit]',
    '[data-google-query-id]',
    'a[href*="popads.net"]',
    'a[href*="exoclick.com"]'
  ].join(',\n');

  const YOUTUBE_COSMETIC_CSS = [
    'ytd-ad-slot-renderer',
    'ytd-in-feed-ad-layout-renderer',
    'ytd-banner-promo-renderer',
    'ytd-statement-banner-renderer',
    'ytd-promoted-sparkles-web-renderer',
    'ytd-promoted-sparkles-text-search-renderer',
    'ytd-promoted-video-renderer',
    'ytd-compact-promoted-video-renderer',
    'ytd-display-ad-renderer',
    'ytd-companion-slot-renderer',
    'ytd-action-companion-ad-renderer',
    'ytd-brand-video-shelf-renderer',
    'ytd-player-legacy-desktop-watch-ads-renderer',
    'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-ads"]',
    'ytd-enforcement-message-view-model',
    '#masthead-ad',
    '#player-ads',
    '.ytp-ad-overlay-container',
    '.ytp-ad-message-container',
    'ytm-promoted-sparkles-web-renderer',
    'ytm-promoted-video-renderer',
    'ytm-companion-slot',
    'ytd-rich-item-renderer:has(> #content > ytd-ad-slot-renderer)',
    'ytd-rich-section-renderer:has(> #content > ytd-statement-banner-renderer)'
  ].join(',\n');

  const SPOTIFY_COSMETIC_CSS = [
    '[data-testid="ad-slot"]',
    '[data-testid="leaderboard-ad"]',
    '[data-testid="billboard-ad"]',
    '[data-testid="hpto-parent-container"]',
    '[data-testid="in-stream-ad"]',
    '[aria-label="Advertisement"]',
    '[aria-label="Iklan"]',
    '.ad-slot'
  ].join(',\n');

  const REDDIT_COSMETIC_CSS = [
    'shreddit-ad-post',
    'shreddit-comments-page-ad',
    'shreddit-dynamic-ad-link',
    '.promotedlink',
    '[data-promoted="true"]',
    '[data-before-content="advertisement"]',
    'faceplate-tracker[source="ad"]'
  ].join(',\n');

  let settings = { ...DEFAULT_SETTINGS };
  let lastIntentionalUiTime = 0;
  let zapperActive = false;
  let zapperHighlightEl = null;
  let zapperBannerEl = null;
  let zapperHoverTarget = null;
  let scanScheduled = false;

  const POPUP_SIGNAL_RE = /\b(popup|pop-up|pop_up|modal|overlay|backdrop|interstitial|adblock|anti-adblock|antiadblock|newsletter|subscribe|berlangganan|cookie|consent|gdpr|paywall|lightbox|fancybox|swal2?|mfp-wrap|onesignal|fc-ab-root|tp-modal|promo-modal|exit-intent|push-notification)\b/i;
  const SCROLL_LOCK_CLASS_RE = /^(modal-open|no-scroll|noscroll|overflow-hidden|swal2-shown|tp-modal-open|lock-scroll|disable-scroll|is-locked|body-lock)$/i;

  function isWhitelistedHost(host, list) {
    if (!host || !Array.isArray(list)) return false;
    return list.some((entry) => {
      const clean = String(entry || '').trim().toLowerCase();
      if (!clean) return false;
      return host === clean || host.endsWith(`.${clean}`);
    });
  }

  function isProtectionActive() {
    return Boolean(settings.enabled) && !isWhitelistedHost(hostname, settings.whitelist);
  }

  function isMediaAdsActive() {
    return isProtectionActive() && settings.blockMediaAds !== false;
  }

  function syncConfigToMainWorld() {
    const active = isProtectionActive();
    const payload = {
      active,
      blockTabs: active && Boolean(settings.blockTabs),
      blockMediaAds: active && settings.blockMediaAds !== false,
      singleTabMode: active && Boolean(settings.singleTabMode),
      allowAuthPopups: Boolean(settings.allowAuthPopups)
    };
    if (document.documentElement) {
      document.documentElement.dataset.psConfig = JSON.stringify(payload);
    }
    window.dispatchEvent(new CustomEvent('popShield:config', { detail: payload }));
    syncCosmeticStyles();
  }

  function buildCosmeticCss() {
    const selectors = [GENERIC_COSMETIC_CSS];
    if (isYouTubeHost) selectors.push(YOUTUBE_COSMETIC_CSS);
    if (isSpotifyHost) selectors.push(SPOTIFY_COSMETIC_CSS);
    if (isRedditHost) selectors.push(REDDIT_COSMETIC_CSS);
    return `${selectors.join(',\n')} { display: none !important; visibility: hidden !important; }`;
  }

  function syncCosmeticStyles() {
    const existing = document.getElementById('popshield-cosmetic');
    if (!isMediaAdsActive()) {
      if (existing) existing.remove();
      for (const el of document.querySelectorAll('[data-ps-sponsored="1"]')) {
        el.removeAttribute('data-ps-sponsored');
      }
      return;
    }
    if (!existing && (document.head || document.documentElement)) {
      const style = document.createElement('style');
      style.id = 'popshield-cosmetic';
      style.textContent = buildCosmeticCss();
      (document.head || document.documentElement).appendChild(style);
    }
  }

  function markSponsoredElement(el, reason) {
    if (!el || el.getAttribute('data-ps-sponsored') === '1') return false;
    el.setAttribute('data-ps-sponsored', '1');
    reportBlocked('overlay', reason);
    return true;
  }

  function hasExactSponsoredLeaf(container, excludeSelector) {
    if (!container) return false;
    const nodes = container.querySelectorAll('span, a, div');
    let checked = 0;
    for (const node of nodes) {
      if (checked++ > 60) break;
      if (node.childElementCount > 0) continue;
      if (excludeSelector && node.closest(excludeSelector)) continue;
      const text = (node.textContent || '').trim();
      if (text.length > 0 && text.length <= 16 && SPONSORED_LABEL_RE.test(text)) {
        return true;
      }
    }
    return false;
  }

  function scanSponsoredFeedItems() {
    if (!isMediaAdsActive() || !document.body) return;

    if (isXHost) {
      for (const article of document.querySelectorAll('article[data-testid="tweet"]')) {
        if (hasExactSponsoredLeaf(article, '[data-testid="tweetText"], [data-testid="User-Name"]')) {
          markSponsoredElement(article.closest('[data-testid="cellInnerDiv"]') || article, 'Postingan bersponsor X disembunyikan');
        }
      }
      return;
    }

    if (isFacebookHost) {
      for (const unit of document.querySelectorAll('[data-pagelet^="FeedUnit_"], [role="article"]')) {
        const adLink = unit.querySelector('a[href*="/ads/about"], a[aria-label="Sponsored"], a[aria-label="Bersponsor"]');
        if (adLink) {
          markSponsoredElement(unit, 'Postingan bersponsor Facebook disembunyikan');
          continue;
        }
        const header = unit.querySelector('h2, h3, h4')?.parentElement;
        if (header && hasExactSponsoredLeaf(header, '[data-ad-preview="message"]')) {
          markSponsoredElement(unit, 'Postingan bersponsor Facebook disembunyikan');
        }
      }
      return;
    }

    if (isInstagramHost) {
      for (const article of document.querySelectorAll('article')) {
        const header = article.querySelector('header');
        if (header && hasExactSponsoredLeaf(header, null)) {
          markSponsoredElement(article, 'Postingan bersponsor Instagram disembunyikan');
        }
      }
      return;
    }

    if (isLinkedInHost) {
      for (const card of document.querySelectorAll('.feed-shared-update-v2, [data-urn^="urn:li:activity"]')) {
        const sub = card.querySelector('.update-components-actor__sub-description, .feed-shared-actor__sub-description');
        if (sub && hasExactSponsoredLeaf(sub, null)) {
          markSponsoredElement(card, 'Postingan promosi LinkedIn disembunyikan');
        }
      }
    }
  }

  function injectScriptFile(relPath, guardFlag) {
    if (window[guardFlag]) return;
    try {
      const script = document.createElement('script');
      script.src = api.runtime.getURL(relPath);
      script.async = false;
      script.onload = () => script.remove();
      script.onerror = () => script.remove();
      (document.head || document.documentElement).appendChild(script);
    } catch {
      // Fallback handled by background scripting.executeScript
    }
  }

  function injectMainWorldScript() {
    injectScriptFile('src/inject-main.js', '__popShieldMainInstalled');
    if (isYouTubeHost || isSpotifyHost) {
      injectScriptFile('src/media-shield.js', '__popShieldMediaInstalled');
    }
  }

  function sendMessageSafe(message) {
    try {
      const res = api.runtime.sendMessage(message);
      if (res && typeof res.catch === 'function') {
        res.catch(() => {});
      }
    } catch {
      // Ignore disconnected extension context
    }
  }

  function reportBlocked(kind, detail) {
    sendMessageSafe({
      type: 'RECORD_BLOCK',
      hostname: hostname || 'halaman-lokal',
      kind,
      detail: String(detail || '').slice(0, 180)
    });
  }

  function loadSettings() {
    if (!api?.storage?.local) return;
    try {
      const maybePromise = api.storage.local.get(DEFAULT_SETTINGS, (items) => {
        if (items) {
          settings = { ...DEFAULT_SETTINGS, ...items };
          syncConfigToMainWorld();
          if (document.body) scheduleOverlayScan();
        }
      });
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then((items) => {
          if (items) {
            settings = { ...DEFAULT_SETTINGS, ...items };
            syncConfigToMainWorld();
            if (document.body) scheduleOverlayScan();
          }
        }).catch(() => {});
      }
    } catch {
      // Ignore storage errors on restricted frames
    }
  }

  // Inject MAIN world guard immediately at document_start
  syncConfigToMainWorld();
  injectMainWorldScript();
  loadSettings();

  if (api?.storage?.onChanged) {
    api.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      let changed = false;
      for (const key of Object.keys(DEFAULT_SETTINGS)) {
        if (changes[key]) {
          settings[key] = changes[key].newValue;
          changed = true;
        }
      }
      if (changed) {
        syncConfigToMainWorld();
        if (document.body) scheduleOverlayScan();
      }
    });
  }

  window.addEventListener('popShield:blocked', (event) => {
    const detail = event?.detail;
    if (!detail) return;
    reportBlocked(detail.kind || 'tab', detail.detail || 'Pop-up diblokir');
  });

  window.addEventListener('popShield:intent', (event) => {
    const href = event?.detail?.href;
    if (!href) return;
    sendMessageSafe({ type: 'USER_LINK_INTENT', href });
  });

  // Track intentional clicks on real UI controls (menus, login buttons, search, etc.)
  document.addEventListener('click', (event) => {
    if (!event.isTrusted) return;
    const target = event.target;
    if (!target || target.nodeType !== 1) return;
    if (target.closest && target.closest('#popshield-zapper-banner')) return;

    const control = target.closest ? target.closest('button, [role="button"], tp-yt-paper-button, summary, input[type="submit"], a[href]') : null;
    if (!control) return;

    // Any trusted click on an interactive control protects menus/drawers/dialogs opened by it
    lastIntentionalUiTime = Date.now();
  }, true);

  function isOwnZapperElement(el) {
    if (!el || el.nodeType !== 1) return false;
    return Boolean(
      el.id === 'popshield-zapper-banner' ||
      el.id === 'popshield-zapper-box' ||
      (el.closest && el.closest('#popshield-zapper-banner'))
    );
  }

  function hasProtectedContent(el) {
    if (!el) return false;
    const tag = el.tagName;
    if (tag === 'HTML' || tag === 'BODY' || tag === 'MAIN' || tag === 'HEADER' || tag === 'NAV' || tag === 'ARTICLE') {
      return true;
    }
    if (tag === 'YTD-POPUP-CONTAINER' || tag === 'TP-YT-IRON-OVERLAY-BACKDROP' || tag === 'YTD-REEL-PLAYER-OVERLAY-RENDERER' || tag === 'YTD-ENGAGEMENT-PANEL-SECTION-LIST-RENDERER') {
      return true;
    }
    if (el.id === 'experiment-overlay' || el.id === 'movie_player' || el.id === 'shorts-container') {
      return true;
    }
    if (el.getAttribute && (el.getAttribute('role') === 'menu' || el.getAttribute('role') === 'listbox')) {
      return true;
    }
    if (el.closest && el.closest('ytd-reel-video-renderer, ytd-shorts, #movie_player')) {
      return true;
    }
    if (el.dataset && el.dataset.psKeep === '1') return true;
    if (el.querySelector && el.querySelector('main, article')) return true;
    // Keep fullscreen video players
    const video = el.querySelector ? el.querySelector('video') : null;
    if (video) {
      const vr = video.getBoundingClientRect();
      if (vr.width > 180 && vr.height > 120) return true;
    }
    return false;
  }

  function getElementSignalText(el) {
    const id = el.id || '';
    const cls = typeof el.className === 'string' ? el.className : '';
    const role = el.getAttribute ? (el.getAttribute('role') || '') : '';
    const aria = el.getAttribute ? (el.getAttribute('aria-label') || '') : '';
    return `${id} ${cls} ${role} ${aria}`;
  }

  function removeElementSafely(el, reason) {
    if (!el || !el.parentNode || isOwnZapperElement(el)) return false;
    if (el.dataset && el.dataset.psRemoved === '1') return false;
    el.dataset.psRemoved = '1';
    try {
      el.remove();
    } catch {
      el.style.setProperty('display', 'none', 'important');
      el.style.setProperty('visibility', 'hidden', 'important');
      el.style.setProperty('pointer-events', 'none', 'important');
    }
    reportBlocked('overlay', reason);
    return true;
  }

  function unlockPageScroll(forceRestore) {
    const html = document.documentElement;
    const body = document.body;
    if (!html || !body) return;

    const htmlStyle = window.getComputedStyle(html);
    const bodyStyle = window.getComputedStyle(body);

    const hasLockClass = [html, body].some((node) =>
      Array.from(node.classList || []).some((c) => SCROLL_LOCK_CLASS_RE.test(c))
    );

    const overflowLocked =
      htmlStyle.overflow === 'hidden' ||
      htmlStyle.overflowY === 'hidden' ||
      bodyStyle.overflow === 'hidden' ||
      bodyStyle.overflowY === 'hidden' ||
      bodyStyle.position === 'fixed';

    const pageActuallyScrolls = html.scrollHeight > window.innerHeight + 60 || body.scrollHeight > window.innerHeight + 60;

    if (forceRestore || (hasLockClass && overflowLocked) || (overflowLocked && pageActuallyScrolls)) {
      // Do not unlock if an intentional dialog is currently open
      const openIntentional = (Date.now() - lastIntentionalUiTime < 5000) &&
        Boolean(document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]'));
      if (openIntentional && !forceRestore) return;

      for (const node of [html, body]) {
        for (const cls of Array.from(node.classList || [])) {
          if (SCROLL_LOCK_CLASS_RE.test(cls)) {
            node.classList.remove(cls);
          }
        }
      }

      if (htmlStyle.overflow === 'hidden' || htmlStyle.overflowY === 'hidden') {
        html.style.setProperty('overflow', 'auto', 'important');
        html.style.setProperty('overflow-y', 'auto', 'important');
      }
      if (bodyStyle.overflow === 'hidden' || bodyStyle.overflowY === 'hidden') {
        body.style.setProperty('overflow', 'auto', 'important');
        body.style.setProperty('overflow-y', 'auto', 'important');
      }
      if (bodyStyle.position === 'fixed') {
        body.style.setProperty('position', 'static', 'important');
      }

      // Restore inert / aria-hidden on page siblings if a modal trapped focus
      for (const child of Array.from(body.children)) {
        if (child.hasAttribute('inert')) child.removeAttribute('inert');
        if (child.getAttribute('aria-hidden') === 'true' && child.tagName !== 'SCRIPT' && child.tagName !== 'STYLE') {
          child.removeAttribute('aria-hidden');
        }
      }
    }
  }

  function isOverlayPopupCandidate(el) {
    if (!el || el.nodeType !== 1) return null;
    if (isOwnZapperElement(el) || hasProtectedContent(el)) return null;
    if (el.dataset && el.dataset.psRemoved === '1') return null;

    let style;
    try {
      style = window.getComputedStyle(el);
    } catch {
      return null;
    }

    if (style.display === 'none' || style.visibility === 'hidden') return null;

    const pos = style.position;
    const isDialog = el.tagName === 'DIALOG' && el.hasAttribute('open');
    const isAriaModal = el.getAttribute('role') === 'dialog' || el.getAttribute('aria-modal') === 'true';

    if (pos !== 'fixed' && pos !== 'absolute' && !isDialog && !isAriaModal) {
      return null;
    }

    const rect = el.getBoundingClientRect();
    if (rect.width < 120 || rect.height < 60) return null;

    const vw = window.innerWidth || document.documentElement.clientWidth || 1;
    const vh = window.innerHeight || document.documentElement.clientHeight || 1;
    const zIndex = Number.parseInt(style.zIndex, 10);
    const hasHighZ = Number.isFinite(zIndex) && zIndex >= 100;
    const signalText = getElementSignalText(el);
    const matchesPopupToken = POPUP_SIGNAL_RE.test(signalText);

    // 1. Transparent clickjack shield
    const opacity = Number.parseFloat(style.opacity);
    const bg = style.backgroundColor;
    const isTransparentBg = bg === 'transparent' || bg === 'rgba(0, 0, 0, 0)';
    const textLen = (el.textContent || '').trim().length;
    if (rect.width >= vw * 0.55 && rect.height >= vh * 0.55 && (opacity <= 0.08 || (isTransparentBg && textLen === 0 && hasHighZ))) {
      return 'Clickjack shield transparan';
    }

    // Respect dialogs/drawers opened directly by user clicking a real button/control
    const userJustClickedControl = Date.now() - lastIntentionalUiTime < 4000;
    if (userJustClickedControl && (isDialog || isAriaModal || matchesPopupToken)) {
      el.dataset.psKeep = '1';
      return null;
    }

    // 2. Full-screen backdrop dimmer
    if (pos === 'fixed' && rect.width >= vw * 0.78 && rect.height >= vh * 0.78 && hasHighZ) {
      if (textLen < 1200) {
        return `Backdrop layar penuh (${el.tagName.toLowerCase()})`;
      }
    }

    // 3. Explicit popup / modal / cookie / anti-adblock / newsletter / interstitial
    if (matchesPopupToken && (isDialog || isAriaModal || pos === 'fixed' || hasHighZ)) {
      // Keep small top navigation bars
      if (rect.top <= 4 && rect.height <= 96 && rect.width >= vw * 0.85 && !/cookie|consent|gdpr|promo|iklan|adblock/i.test(signalText)) {
        return null;
      }
      return `Pop-up halaman (${signalText.trim().split(/\s+/).slice(0, 2).join(' ') || el.tagName.toLowerCase()})`;
    }

    // 4. Unsolicited high z-index floating dialog/modal box
    if ((isDialog || isAriaModal || (pos === 'fixed' && Number.isFinite(zIndex) && zIndex >= 999)) &&
      rect.width >= 220 && rect.height >= 130) {
      // Keep compact bottom/top sticky navbars
      if (rect.height <= 90 && rect.width >= vw * 0.85) return null;
      return `Overlay melayang (z-index ${Number.isFinite(zIndex) ? zIndex : 'dialog'})`;
    }

    return null;
  }

  function applyCustomSelectors() {
    const selectors = settings.customSelectors?.[hostname];
    if (!Array.isArray(selectors) || selectors.length === 0) return false;
    let removedAny = false;
    for (const sel of selectors) {
      try {
        const matches = document.querySelectorAll(sel);
        for (const el of matches) {
          if (removeElementSafely(el, `Aturan manual: ${sel}`)) {
            removedAny = true;
          }
        }
      } catch {
        // Ignore invalid custom selector
      }
    }
    return removedAny;
  }

  function scanAndDestroyOverlays() {
    scanScheduled = false;
    syncCosmeticStyles();
    if (!isProtectionActive() || !document.body) return;
    scanSponsoredFeedItems();

    let removedAny = applyCustomSelectors();

    // On major web apps (YouTube, Shorts, Spotify, Reddit, X, FB, IG, etc.), avoid aggressive
    // generic overlay deletion and scroll unlocking so app UI (titles, channel, likes, comments,
    // menus, Share dialogs, and "See more" drawers) never breaks. Only target explicit anti-adblock cards.
    if (isMajorAppHost) {
      if (isYouTubeHost && isMediaAdsActive()) {
        for (const enforcement of document.querySelectorAll('ytd-enforcement-message-view-model')) {
          const dialog = enforcement.closest('tp-yt-paper-dialog') || enforcement;
          if (removeElementSafely(dialog, 'Pop-up anti-adblock YouTube dihapus')) {
            removedAny = true;
          }
        }
        if (removedAny) {
          unlockPageScroll(true);
        }
      }
      return;
    }

    if (!settings.blockOverlays) return;

    const candidates = new Set();
    for (const child of document.body.children) {
      candidates.add(child);
    }
    if (document.documentElement) {
      for (const child of document.documentElement.children) {
        if (child !== document.head && child !== document.body) {
          candidates.add(child);
        }
      }
    }

    const explicitDialogs = document.querySelectorAll(
      'dialog[open], [role="dialog"], [aria-modal="true"], [style*="position: fixed"], [style*="position:fixed"], [id*="popup" i], [id*="modal" i], [class*="popup" i], [class*="fc-ab-root" i]'
    );
    for (const el of explicitDialogs) {
      candidates.add(el);
    }

    for (const el of candidates) {
      const reason = isOverlayPopupCandidate(el);
      if (reason) {
        if (removeElementSafely(el, reason)) {
          removedAny = true;
        }
      }
    }

    if (removedAny) {
      unlockPageScroll(true);
    } else {
      unlockPageScroll(false);
    }
  }

  function scheduleOverlayScan() {
    if (scanScheduled) return;
    scanScheduled = true;
    window.requestAnimationFrame(() => {
      scanAndDestroyOverlays();
    });
  }

  // Observe DOM additions & scroll-lock mutations
  const observer = new MutationObserver((mutations) => {
    if (!isProtectionActive() || (!settings.blockOverlays && !isMediaAdsActive())) return;
    let shouldScan = false;
    for (const m of mutations) {
      if (m.type === 'childList' && m.addedNodes.length > 0) {
        for (const node of m.addedNodes) {
          if (node.nodeType === 1 && !isOwnZapperElement(node)) {
            shouldScan = true;
            break;
          }
        }
      } else if (m.type === 'attributes' && (m.target === document.documentElement || m.target === document.body)) {
        shouldScan = true;
      }
      if (shouldScan) break;
    }
    if (shouldScan) {
      scheduleOverlayScan();
    }
  });

  function startObserver() {
    if (!document.documentElement) return;
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style', 'class', 'open', 'aria-modal']
    });
  }

  startObserver();

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      scheduleOverlayScan();
      setTimeout(scheduleOverlayScan, 450);
      setTimeout(scheduleOverlayScan, 1600);
    }, { once: true });
  } else {
    scheduleOverlayScan();
    setTimeout(scheduleOverlayScan, 450);
  }

  window.addEventListener('load', () => {
    scheduleOverlayScan();
    setTimeout(scheduleOverlayScan, 1200);
  }, { once: true });

  // Interactive Zapper Mode (pick & permanently hide stubborn pop-ups)
  function buildCssSelector(el) {
    if (!el || el.nodeType !== 1) return '';
    if (el.id && /^[a-zA-Z_-][a-zA-Z0-9_-]*$/.test(el.id)) {
      return `#${CSS.escape(el.id)}`;
    }
    const parts = [];
    let current = el;
    let depth = 0;
    while (current && current.nodeType === 1 && current !== document.body && depth < 4) {
      let part = current.tagName.toLowerCase();
      if (current.id && /^[a-zA-Z_-][a-zA-Z0-9_-]*$/.test(current.id)) {
        part = `#${CSS.escape(current.id)}`;
        parts.unshift(part);
        break;
      }
      const clsList = Array.from(current.classList || []).filter((c) => c && !/^(active|open|show|visible|hover|focus)/.test(c)).slice(0, 2);
      if (clsList.length > 0) {
        part += clsList.map((c) => `.${CSS.escape(c)}`).join('');
      } else if (current.parentElement) {
        const siblings = Array.from(current.parentElement.children).filter((s) => s.tagName === current.tagName);
        if (siblings.length > 1) {
          part += `:nth-of-type(${siblings.indexOf(current) + 1})`;
        }
      }
      parts.unshift(part);
      current = current.parentElement;
      depth += 1;
    }
    return parts.join(' > ');
  }

  function updateZapperBox(target) {
    if (!zapperHighlightEl || !target || target.nodeType !== 1) return;
    if (isOwnZapperElement(target) || target === document.documentElement || target === document.body) {
      zapperHighlightEl.style.display = 'none';
      zapperHoverTarget = null;
      return;
    }
    const rect = target.getBoundingClientRect();
    zapperHoverTarget = target;
    zapperHighlightEl.style.display = 'block';
    zapperHighlightEl.style.top = `${Math.max(0, rect.top)}px`;
    zapperHighlightEl.style.left = `${Math.max(0, rect.left)}px`;
    zapperHighlightEl.style.width = `${Math.max(0, rect.width)}px`;
    zapperHighlightEl.style.height = `${Math.max(0, rect.height)}px`;
  }

  function stopZapper() {
    if (!zapperActive) return;
    zapperActive = false;
    zapperHoverTarget = null;
    window.removeEventListener('mousemove', onZapperMove, true);
    window.removeEventListener('click', onZapperClick, true);
    window.removeEventListener('keydown', onZapperKeydown, true);
    if (zapperHighlightEl) {
      zapperHighlightEl.remove();
      zapperHighlightEl = null;
    }
    if (zapperBannerEl) {
      zapperBannerEl.remove();
      zapperBannerEl = null;
    }
  }

  function onZapperMove(event) {
    if (!zapperActive) return;
    const el = document.elementFromPoint(event.clientX, event.clientY);
    updateZapperBox(el);
  }

  function onZapperClick(event) {
    if (!zapperActive) return;
    if (isOwnZapperElement(event.target)) return;

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();

    const target = zapperHoverTarget || event.target;
    if (target && target !== document.documentElement && target !== document.body) {
      const selector = buildCssSelector(target);
      removeElementSafely(target, `Dihapus manual: ${selector || target.tagName.toLowerCase()}`);
      unlockPageScroll(true);
      if (selector && hostname) {
        sendMessageSafe({
          type: 'SAVE_CUSTOM_SELECTOR',
          hostname,
          selector
        });
      }
    }
    stopZapper();
  }

  function onZapperKeydown(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      stopZapper();
    }
  }

  function startZapper() {
    if (!isTopFrame || zapperActive || !document.body) return;
    zapperActive = true;

    zapperHighlightEl = document.createElement('div');
    zapperHighlightEl.id = 'popshield-zapper-box';
    zapperHighlightEl.setAttribute('style', [
      'position: fixed',
      'z-index: 2147483646',
      'pointer-events: none',
      'border: 2px solid #B91C1C',
      'background: rgba(185, 28, 28, 0.16)',
      'box-sizing: border-box',
      'display: none'
    ].join(';'));

    zapperBannerEl = document.createElement('div');
    zapperBannerEl.id = 'popshield-zapper-banner';
    zapperBannerEl.setAttribute('role', 'dialog');
    zapperBannerEl.setAttribute('aria-label', 'Mode Hapus Pop-up Manual');
    zapperBannerEl.setAttribute('style', [
      'position: fixed',
      'top: 12px',
      'left: 50%',
      'transform: translateX(-50%)',
      'z-index: 2147483647',
      'display: flex',
      'align-items: center',
      'gap: 12px',
      'max-width: calc(100vw - 24px)',
      'padding: 10px 14px',
      'background: #18191C',
      'color: #FFFFFF',
      'border: 2px solid #F87171',
      'border-radius: 8px',
      'font-family: system-ui, -apple-system, sans-serif',
      'font-size: 14px',
      'line-height: 1.35',
      'box-shadow: 0 8px 24px rgba(0,0,0,0.35)'
    ].join(';'));

    const textSpan = document.createElement('span');
    textSpan.textContent = 'Ketuk atau klik pop-up yang ingin dihapus.';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.textContent = 'Batal';
    cancelBtn.setAttribute('style', [
      'min-height: 36px',
      'padding: 6px 12px',
      'background: #B91C1C',
      'color: #FFFFFF',
      'border: none',
      'border-radius: 6px',
      'font-size: 13px',
      'font-weight: 600',
      'cursor: pointer',
      'flex-shrink: 0'
    ].join(';'));
    cancelBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      stopZapper();
    });

    zapperBannerEl.appendChild(textSpan);
    zapperBannerEl.appendChild(cancelBtn);

    document.documentElement.appendChild(zapperHighlightEl);
    document.documentElement.appendChild(zapperBannerEl);

    window.addEventListener('mousemove', onZapperMove, true);
    window.addEventListener('click', onZapperClick, true);
    window.addEventListener('keydown', onZapperKeydown, true);
  }

  if (api?.runtime?.onMessage) {
    api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (!msg || typeof msg !== 'object') return false;
      if (msg.type === 'START_ZAPPER') {
        startZapper();
        sendResponse?.({ ok: true });
        return false;
      }
      if (msg.type === 'RUN_CLEANUP_NOW') {
        scanAndDestroyOverlays();
        unlockPageScroll(true);
        sendResponse?.({ ok: true });
        return false;
      }
      if (msg.type === 'ALLOW_ONCE') {
        window.dispatchEvent(new CustomEvent('popShield:allowOnce', { detail: { durationMs: 15000 } }));
        sendResponse?.({ ok: true });
        return false;
      }
      return false;
    });
  }
})();
